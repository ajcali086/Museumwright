/** A software passkey, for the box's tests: what a phone's authenticator would send. */
import { createHash, createSign, generateKeyPairSync, randomBytes, type KeyObject } from "node:crypto";

const sha = (b: Buffer | string) => createHash("sha256").update(b).digest();
const head = (major: number, n: number) => (n < 24 ? Buffer.from([(major << 5) | n]) : n < 256 ? Buffer.from([(major << 5) | 24, n]) : Buffer.from([(major << 5) | 25, n >> 8, n & 255]));
const cbor = (v: unknown): Buffer => {
  if (typeof v === "number") return v >= 0 ? head(0, v) : head(1, -1 - v);
  if (typeof v === "string") return Buffer.concat([head(3, Buffer.byteLength(v)), Buffer.from(v)]);
  if (Buffer.isBuffer(v)) return Buffer.concat([head(2, v.length), v]);
  if (v instanceof Map) return Buffer.concat([head(5, v.size), ...[...v].flatMap(([k, x]) => [cbor(k), cbor(x)])]);
  throw new Error("cbor");
};

export type Passkey = ReturnType<typeof passkey>;

export function passkey(opts: { uv?: boolean; counter?: boolean } = {}) {
  const state = { counter: 0 };
  const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const id = randomBytes(16);
  const jwk = publicKey.export({ format: "jwk" }) as { x: string; y: string };
  const flags = (extra = 0) => 0x01 | (opts.uv === false ? 0 : 0x04) | extra;
  const cd = (type: string, challenge: string, origin: string) => Buffer.from(JSON.stringify({ type, challenge, origin }));
  const c = (n: number) => {
    const b = Buffer.alloc(4);
    b.writeUInt32BE(n);
    return b;
  };
  const sign = (key: KeyObject, data: Buffer) => createSign("SHA256").update(data).sign(key);
  return {
    id: id.toString("base64url"),
    opts,
    state,
    /** What navigator.credentials.create() would hand back. */
    create(o: { challenge: string; origin: string; rpId: string }) {
      const cose = new Map<number, unknown>([[1, 2], [3, -7], [-1, 1], [-2, Buffer.from(jwk.x, "base64url")], [-3, Buffer.from(jwk.y, "base64url")]]);
      const idLen = Buffer.alloc(2);
      idLen.writeUInt16BE(id.length);
      const authData = Buffer.concat([sha(o.rpId), Buffer.from([flags(0x40)]), c(0), Buffer.alloc(16), idLen, id, cbor(cose)]);
      return { clientDataJSON: cd("webauthn.create", o.challenge, o.origin).toString("base64url"), attestationObject: cbor(new Map<string, unknown>([["fmt", "none"], ["attStmt", new Map()], ["authData", authData]])).toString("base64url") };
    },
    /** What navigator.credentials.get() would hand back. */
    get(o: { challenge: string; origin: string; rpId: string; rpIdOverride?: string; signWith?: KeyObject }) {
      const authData = Buffer.concat([sha(o.rpIdOverride ?? o.rpId), Buffer.from([flags()]), c(opts.counter ? ++state.counter : 0)]);
      const clientDataJSON = cd("webauthn.get", o.challenge, o.origin);
      return { clientDataJSON: clientDataJSON.toString("base64url"), authenticatorData: authData.toString("base64url"), signature: sign(o.signWith ?? privateKey, Buffer.concat([authData, sha(clientDataJSON)])).toString("base64url") };
    },
  };
}

/** The phone's side of pairing: claim the code, make a passkey, register it. `base` must be a named address (localhost), as a real phone's is. */
export async function pairPhone(phone: { req: (p: string, b?: unknown) => Promise<{ status: number; body: any }> }, base: string, code: string, name: string, key: Passkey = passkey()) {
  const origin = new URL(base).origin;
  const claim = await phone.req("pair-claim", { code, name });
  if (claim.status !== 200) return { status: claim.status, body: claim.body, key, claim: claim.body, vaultKey: undefined as string | undefined };
  const credential = key.create({ challenge: claim.body.challenge, origin, rpId: claim.body.rp.id });
  const r = await phone.req("pair-register", { ticket: claim.body.ticket, credential });
  return { ...r, key, claim: claim.body, vaultKey: r.body.key as string | undefined };
}

/** The phone's sign-in with its passkey. */
export async function passkeySignIn(phone: { req: (p: string, b?: unknown) => Promise<{ status: number; body: any }> }, base: string, key: Passkey, tamper: (a: ReturnType<Passkey["get"]>) => ReturnType<Passkey["get"]> = (a) => a) {
  const origin = new URL(base).origin;
  const begin = (await phone.req("passkey-begin", {})).body;
  const assertion = tamper(key.get({ challenge: begin.challenge, origin, rpId: begin.rpId }));
  return phone.req("passkey-finish", { id: key.id, assertion });
}
