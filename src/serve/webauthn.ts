/**
 * WebAuthn, checked by hand: registration (attestation "none") and sign-in
 * assertions for ES256 passkeys. The box stores only the credential's public
 * key and counter. Every check a relying party must make is here: the
 * challenge (single use, short-lived), the origin, the RP id hash, user
 * presence and user verification (the fingerprint or face), the signature,
 * and the counter.
 */
import { createHash, createPublicKey, createVerify, randomBytes, timingSafeEqual } from "node:crypto";

export class WebAuthnError extends Error {}

/** CBOR, only as much as WebAuthn uses: ints, byte and text strings, arrays, maps. */
export function cbor(buf: Buffer, at = { i: 0 }): unknown {
  const b = buf[at.i++];
  if (b === undefined) throw new WebAuthnError("truncated");
  const major = b >> 5;
  const info = b & 31;
  const arg = (): number => {
    if (info < 24) return info;
    const n = info === 24 ? 1 : info === 25 ? 2 : info === 26 ? 4 : 0;
    if (!n) throw new WebAuthnError("unsupported CBOR length");
    let v = 0;
    for (let k = 0; k < n; k++) v = v * 256 + buf[at.i++];
    return v;
  };
  const n = arg();
  switch (major) {
    case 0:
      return n;
    case 1:
      return -1 - n;
    case 2:
    case 3: {
      const s = buf.subarray(at.i, at.i + n);
      if (s.length !== n) throw new WebAuthnError("truncated");
      at.i += n;
      return major === 2 ? Buffer.from(s) : s.toString("utf8");
    }
    case 4:
      return Array.from({ length: n }, () => cbor(buf, at));
    case 5: {
      const m = new Map<unknown, unknown>();
      for (let k = 0; k < n; k++) m.set(cbor(buf, at), cbor(buf, at));
      return m;
    }
    default:
      throw new WebAuthnError("unsupported CBOR");
  }
}

const b64u = (b: Buffer) => b.toString("base64url");
const sha = (b: Buffer | string) => createHash("sha256").update(b).digest();
const eq = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);

/** Challenges: random, bound to nothing but time, spent on first use. */
export class Challenges {
  private open = new Map<string, number>();
  private ttl: number;
  private now: () => number;
  constructor(ttl = 2 * 60_000, now: () => number = Date.now) {
    this.ttl = ttl;
    this.now = now;
  }
  /** Never more than this many unspent: the oldest go first, so asking for challenges can't grow memory. */
  static CAP = 200;
  get size() {
    return this.open.size;
  }
  make(): string {
    for (const [k, t] of this.open) if (t < this.now()) this.open.delete(k);
    while (this.open.size >= Challenges.CAP) this.open.delete(this.open.keys().next().value!);
    const c = b64u(randomBytes(32));
    this.open.set(c, this.now() + this.ttl);
    return c;
  }
  spend(c: string): boolean {
    const t = this.open.get(c);
    this.open.delete(c);
    return t !== undefined && t >= this.now();
  }
}

type Where = { rpId: string; origin: string };
const FLAG_UP = 0x01;
const FLAG_UV = 0x04;
const FLAG_AT = 0x40;

function clientData(json: Buffer, type: string, w: Where, challenges: Challenges) {
  let c: { type?: string; challenge?: string; origin?: string };
  try {
    c = JSON.parse(json.toString("utf8"));
  } catch {
    throw new WebAuthnError("The phone's answer couldn't be read.");
  }
  if (c.type !== type) throw new WebAuthnError("That answer was for something else.");
  if (c.origin !== w.origin) throw new WebAuthnError("That answer came from a different address than this desk.");
  if (!c.challenge || !challenges.spend(c.challenge)) throw new WebAuthnError("That answer is too old or was already used. Try again.");
}

function authData(ad: Buffer, w: Where) {
  if (ad.length < 37) throw new WebAuthnError("The phone's answer is too short.");
  if (!eq(ad.subarray(0, 32), sha(w.rpId))) throw new WebAuthnError("That answer is for a different site name.");
  const flags = ad[32];
  if (!(flags & FLAG_UP)) throw new WebAuthnError("The phone didn't confirm a person was there.");
  if (!(flags & FLAG_UV)) throw new WebAuthnError("The phone didn't check your fingerprint, face or screen lock.");
  return { flags, counter: ad.readUInt32BE(33) };
}

export type Credential = { id: string; pub: string; counter: number };

/** The phone's registration: returns the credential to keep. Attestation is "none": what is kept is the public key. */
export function verifyRegistration(r: { clientDataJSON: string; attestationObject: string }, w: Where, challenges: Challenges): Credential {
  clientData(Buffer.from(r.clientDataJSON, "base64url"), "webauthn.create", w, challenges);
  const att = cbor(Buffer.from(r.attestationObject, "base64url")) as Map<string, unknown>;
  const ad = att.get("authData") as Buffer;
  if (!Buffer.isBuffer(ad)) throw new WebAuthnError("No credential came with that answer.");
  const { flags, counter } = authData(ad, w);
  if (!(flags & FLAG_AT)) throw new WebAuthnError("No credential came with that answer.");
  const idLen = ad.readUInt16BE(53);
  const id = ad.subarray(55, 55 + idLen);
  const at = { i: 55 + idLen };
  const key = cbor(ad, at) as Map<number, unknown>;
  if (key.get(1) !== 2 || key.get(3) !== -7 || key.get(-1) !== 1) throw new WebAuthnError("This phone's passkey type isn't supported (it must be ES256).");
  const x = key.get(-2) as Buffer;
  const y = key.get(-3) as Buffer;
  if (!Buffer.isBuffer(x) || !Buffer.isBuffer(y) || x.length !== 32 || y.length !== 32) throw new WebAuthnError("That passkey's key is malformed.");
  const pub = createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64u(x), y: b64u(y) }, format: "jwk" }).export({ type: "spki", format: "der" });
  return { id: b64u(id), pub: Buffer.from(pub).toString("base64"), counter };
}

/** A sign-in: the signature, the counter, everything a replayed or forged answer would fail. Returns the new counter. */
export function verifyAssertion(cred: Credential, a: { clientDataJSON: string; authenticatorData: string; signature: string }, w: Where, challenges: Challenges): number {
  const cd = Buffer.from(a.clientDataJSON, "base64url");
  clientData(cd, "webauthn.get", w, challenges);
  const ad = Buffer.from(a.authenticatorData, "base64url");
  const { counter } = authData(ad, w);
  const ok = createVerify("SHA256")
    .update(Buffer.concat([ad, sha(cd)]))
    .verify(createPublicKey({ key: Buffer.from(cred.pub, "base64"), format: "der", type: "spki" }), Buffer.from(a.signature, "base64url"));
  if (!ok) throw new WebAuthnError("That sign-in didn't check out.");
  // Many passkeys always report 0; where a counter is used it must only go up.
  if ((counter !== 0 || cred.counter !== 0) && counter <= cred.counter) throw new WebAuthnError("That sign-in looks like a copy of an earlier one.");
  return counter;
}
