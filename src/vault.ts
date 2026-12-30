/**
 * The private register's vault. What the pack keeps private (prices, values,
 * locations, certificates, estate notes) is held here, encrypted at rest:
 *
 *   private/vault.json            the vault key, wrapped once per way in
 *   private/register/<id>.enc     one sealed file per item (and _locations)
 *   private/audit.log             who, when, what kind: never a value
 *
 * One random 256-bit vault key seals everything (AES-256-GCM, the file's own
 * name bound in as associated data, so a file moved or swapped is refused).
 * The key is never stored bare: it is wrapped by a key derived (scrypt) from
 * the owner's passcode, again from a printed recovery code, and once for each
 * other tier that may read values. There is no operator-held key: lose the
 * passcode and the recovery code and the values are gone, by design.
 *
 * Every read fails closed: a wrong passcode, a tampered file, or a file for
 * another item throws, and no partial data comes back.
 */
import { createCipheriv, createHmac, createDecipheriv, createHash, createPrivateKey, createPublicKey, diffieHellman, generateKeyPairSync, hkdfSync, randomBytes, scryptSync, timingSafeEqual, type KeyObject } from "node:crypto";
import { appendFileSync, closeSync, constants as fsc, existsSync, fstatSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync, writeSync } from "node:fs";
import { open as openFile, type FileHandle } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { randomCode } from "./codes.ts";

export class VaultError extends Error {}

/** Tiers that hold a wrapped key. The operator never does. */
export const KEYED_TIERS = ["family", "appraiser"] as const;
export const TIERS = ["owner", "family", "appraiser", "operator"] as const;
export type Tier = (typeof TIERS)[number];

type Sealed = { v: 1; iv: string; tag: string; ct: string };
/**
 * A way in. The passcode (or recovery code) is stretched with scrypt into a
 * private key whose public half is stored beside it; the vault key is sealed
 * to that public key. Opening needs the secret; re-sealing a new vault key to
 * the same way in needs only the public key, which is how the owner rotates
 * the key without knowing anyone else's passcode.
 */
type Wrap = { salt: string; pub: string; box: string };
export type VaultFile = {
  v: 2;
  kdf: { N: number; r: number; p: number };
  owner: Wrap;
  /** Present only while the owner's passcode is being changed: the new wrap, beside the old, until the change is complete. */
  owner_next?: Wrap;
  recovery: Wrap;
  tiers: Partial<Record<(typeof KEYED_TIERS)[number], Wrap>>;
  /** An earlier version's appraiser had a way in under this key: copies made then still open with it. */
  older_way_in?: true;
  /** Photographs are sealed to this public key, so anyone at the desk can add one; only the vault key opens them. */
  media?: { pub: string; priv: Sealed };
};

const b64 = (b: Uint8Array) => Buffer.from(b).toString("base64");
const unb64 = (s: string) => Buffer.from(s, "base64");

/** Test machines set MW_VAULT_FAST=1; a real vault stores the cost it was made with. */
const defaultKdf = () => ({ N: process.env.MW_VAULT_FAST ? 2 ** 10 : 2 ** 15, r: 8, p: 1 });
const derive = (secret: string, salt: string, k: VaultFile["kdf"]) =>
  scryptSync(secret, unb64(salt), 32, { N: k.N, r: k.r, p: k.p, maxmem: 256 * 1024 * 1024 });

export function seal(key: Buffer, aad: string, data: Uint8Array): Sealed {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(data), c.final()]);
  return { v: 1, iv: b64(iv), tag: b64(c.getAuthTag()), ct: b64(ct) };
}

export function open(key: Buffer, aad: string, s: Sealed): Buffer {
  try {
    if (!s || s.v !== 1) throw new Error("format");
    const d = createDecipheriv("aes-256-gcm", key, unb64(s.iv));
    d.setAAD(Buffer.from(aad));
    d.setAuthTag(unb64(s.tag));
    return Buffer.concat([d.update(unb64(s.ct)), d.final()]);
  } catch {
    throw new VaultError("That didn't open: the passcode is wrong, or the file has been changed.");
  }
}

const aadOf = (name: string, k: VaultFile["kdf"]) => `mw-vault-wrap:${name}:${k.N}.${k.r}.${k.p}`;
const PKCS8_X25519 = Buffer.from("302e020100300506032b656e04220420", "hex");
const SPKI_X25519 = Buffer.from("302a300506032b656e032100", "hex");
const pubOf = (raw: Buffer): KeyObject => createPublicKey({ key: Buffer.concat([SPKI_X25519, raw]), format: "der", type: "spki" });
const pairFrom = (secret: string, salt: string, k: VaultFile["kdf"]) => {
  const priv = createPrivateKey({ key: Buffer.concat([PKCS8_X25519, derive(secret, salt, k)]), format: "der", type: "pkcs8" });
  return { priv, pub: Buffer.from(createPublicKey(priv).export({ type: "spki", format: "der" }).subarray(-32)) };
};
const boxKey = (shared: Buffer, epk: Buffer, pub: Buffer) => Buffer.from(hkdfSync("sha256", shared, Buffer.concat([epk, pub]), "mw-wrap", 32));
/** Seal `data` to a public key: needs nothing secret. */
function boxSeal(pub: Buffer, aad: string, data: Uint8Array): string {
  const eph = generateKeyPairSync("x25519");
  const epk = eph.publicKey.export({ type: "spki", format: "der" }).subarray(-32);
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", boxKey(diffieHellman({ privateKey: eph.privateKey, publicKey: pubOf(pub) }), epk, pub), iv);
  c.setAAD(Buffer.from(aad));
  const ct = Buffer.concat([c.update(data), c.final()]);
  return b64(Buffer.concat([epk, iv, c.getAuthTag(), ct]));
}
function boxOpen(priv: KeyObject, pub: Buffer, aad: string, box: string): Buffer {
  try {
    const b = unb64(box);
    const epk = b.subarray(0, 32);
    const d = createDecipheriv("aes-256-gcm", boxKey(diffieHellman({ privateKey: priv, publicKey: pubOf(epk) }), epk, pub), b.subarray(32, 44));
    d.setAAD(Buffer.from(aad));
    d.setAuthTag(b.subarray(44, 60));
    return Buffer.concat([d.update(b.subarray(60)), d.final()]);
  } catch {
    throw new VaultError("That didn't open: the passcode is wrong, or the file has been changed.");
  }
}
const wrap = (name: string, secret: string, k: VaultFile["kdf"], vaultKey: Buffer): Wrap => {
  const salt = b64(randomBytes(16));
  const { pub } = pairFrom(secret, salt, k);
  return { salt, pub: b64(pub), box: boxSeal(pub, aadOf(name, k), vaultKey) };
};
const unwrap = (name: string, secret: string, k: VaultFile["kdf"], w: Wrap | undefined): Buffer => {
  if (!w) throw new VaultError("That way in isn't set up.");
  const { priv, pub } = pairFrom(secret, w.salt, k);
  if (!pub.equals(unb64(w.pub))) throw new VaultError("That didn't open: the passcode is wrong, or the file has been changed.");
  return boxOpen(priv, pub, aadOf(name, k), w.box);
};
/** The same way in, the same public key, a new vault key: no secret needed. */
const rewrap = (name: string, k: VaultFile["kdf"], w: Wrap, vaultKey: Buffer): Wrap => ({ ...w, box: boxSeal(unb64(w.pub), aadOf(name, k), vaultKey) });

const vaultFile = (dir: string) => join(dir, "private/vault.json");
export const vaultExists = (dir: string) => existsSync(vaultFile(dir));
export const readVault = (dir: string): VaultFile => {
  recoverRotation(dir);
  let v: VaultFile;
  try {
    v = JSON.parse(readFileSync(vaultFile(dir), "utf8")) as VaultFile;
  } catch {
    throw new VaultError("The vault file can't be read.");
  }
  if (!v.tiers?.appraiser) return v;
  v = withoutAppraiser(v);
  try { writeVault(dir, v); } catch { /* a folder that can't be written: gone from what is read and backed up, and tried again next time */ }
  return v;
};
/**
 * The appraiser's way in is off, so its wrap of the key goes too: with it, an old passcode opened everything from a copy of this file. That
 * there was one is kept until the key is changed, so the owner can be told that older copies still open, after a restore as well.
 */
function withoutAppraiser(v: VaultFile): VaultFile {
  const { appraiser: _gone, ...tiers } = v.tiers;
  return { ...v, tiers, older_way_in: true };
}
/** The vault file as it goes into a backup. */
const vaultToKeep = (dir: string) => Buffer.from(JSON.stringify(readVault(dir), null, 2) + "\n");
/** The vault file out of a backup, without an appraiser's way in that an earlier version put there. */
function vaultFromBackup(bytes: Buffer): Buffer {
  const v = JSON.parse(bytes.toString()) as VaultFile;
  if (!v.tiers?.appraiser) return bytes;
  return Buffer.from(JSON.stringify(withoutAppraiser(v), null, 2) + "\n");
}
export const writeAtomic = (path: string, data: string | Uint8Array) => {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, data, { mode: 0o600 });
  renameSync(tmp, path);
};
const writeVault = (dir: string, v: VaultFile) => writeAtomic(vaultFile(dir), JSON.stringify(v, null, 2) + "\n");

/** Twenty-four characters, no look-alikes, in six groups: printed once, kept on paper. */
export const normalizeRecovery = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");
function newRecoveryCode() {
  const chars = randomCode(24);
  return [0, 1, 2, 3, 4, 5].map((g) => chars.slice(g * 4, g * 4 + 4)).join("-");
}

/** Is anything here already sealed (an item's details, places, words off photographs, faces, private Both Stand entries, photographs)? Then it has a key. */
export function sealedHere(dir: string): boolean {
  const any = (rel: string, ends: string) => { try { return readdirSync(join(dir, rel)).some((f) => f.endsWith(ends)); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return false; throw e; } };
  /** A photograph may be plain or sealed under the same name: its first bytes say which. */
  const photo = (rel: string) => {
    let names: string[];
    try { names = readdirSync(join(dir, rel), { withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return false; throw e; }
    return names.some((f) => {
      const fd = openSync(join(dir, rel, f), "r"), head = Buffer.alloc(8);
      try { return isSealed(head.subarray(0, readSync(fd, head, 0, 8, 0))); } finally { closeSync(fd); }
    });
  };
  return any("private/register", ".enc") || any("private/both-stand", ".json") || any("private/ocr", ".sealed") || any("private/faces", ".sealed") || photo("private/media") || photo("private/originals");
}

/** Make the vault: the owner's passcode and a fresh recovery code. The code is returned once and never stored. */
export function createVault(dir: string, passcode: string): { key: Buffer; recovery: string } {
  if (vaultExists(dir)) throw new VaultError("There is already a vault here.");
  // A second key would open nothing already sealed, hide that the first is lost, and leave the museum sealed under two.
  if (sealedHere(dir)) throw new VaultError("What this museum keeps private is still here, but its key file (private/vault.json) is gone. Restore that file from a backup. A new key would open none of it.");
  const key = randomBytes(32);
  const kdf = defaultKdf();
  const recovery = newRecoveryCode();
  const media = newMediaKeys(key);
  writeVault(dir, { v: 2, kdf, owner: wrap("owner", passcode, kdf, key), recovery: wrap("recovery", normalizeRecovery(recovery), kdf, key), tiers: {}, media });
  writeAtomic(join(dir, KEY_ID), keyId(media.pub));
  return { key, recovery };
}

export const unlockOwner = (dir: string, passcode: string) => {
  const v = readVault(dir);
  try {
    return unwrap("owner", passcode, v.kdf, v.owner);
  } catch (e) {
    // A passcode change interrupted after the desk took the new one: the new wrap is already beside the old.
    if (v.owner_next) return unwrap("owner", passcode, v.kdf, v.owner_next);
    throw e;
  }
};

/** Step 1 of a passcode change: the new wrap goes in beside the old, so either passcode still opens the vault. */
export function stageOwner(dir: string, key: Buffer, passcode: string) {
  const v = readVault(dir);
  v.owner_next = wrap("owner", passcode, v.kdf, key);
  writeVault(dir, v);
}
/** Step 3: the new wrap becomes the only one. Safe to run again. */
export function promoteOwner(dir: string) {
  const v = readVault(dir);
  if (!v.owner_next) return;
  v.owner = v.owner_next;
  delete v.owner_next;
  writeVault(dir, v);
}
export const unlockRecovery = (dir: string, code: string) => {
  const v = readVault(dir);
  return unwrap("recovery", normalizeRecovery(code), v.kdf, v.recovery);
};
export const unlockTier = (dir: string, tier: (typeof KEYED_TIERS)[number], passcode: string) => {
  const v = readVault(dir);
  return unwrap(`tier:${tier}`, passcode, v.kdf, v.tiers[tier]);
};
/** Copies of this vault made earlier may still open with an old appraiser's passcode. */
export const olderWayIn = (dir: string): boolean => { try { return vaultExists(dir) && !!readVault(dir).older_way_in; } catch { return false; } };
export const tierHasKey = (dir: string, tier: string) => vaultExists(dir) && !!readVault(dir).tiers[tier as (typeof KEYED_TIERS)[number]];

/** The owner, holding the key, lets another tier in with a passcode of its own. */
export function setTier(dir: string, key: Buffer, tier: (typeof KEYED_TIERS)[number], passcode: string) {
  const v = readVault(dir);
  v.tiers[tier] = wrap(`tier:${tier}`, passcode, v.kdf, key);
  writeVault(dir, v);
}

/** A new owner passcode, from the recovery code: the old passcode stops working, the data is untouched. */
export function resetOwner(dir: string, key: Buffer, passcode: string) {
  const v = readVault(dir);
  v.owner = wrap("owner", passcode, v.kdf, key);
  writeVault(dir, v);
}

/* ── the register ────────────────────────────────────────────────── */

export type Register = {
  fields: Record<string, string | number | boolean>;
  provenance: { id: string; date: string; counterparty?: string; price?: number; note?: string }[];
  condition: { date: string; note: string }[];
  values: { date: string; amount: number; basis?: string }[];
  estate_released?: boolean;
};
export const emptyRegister = (): Register => ({ fields: {}, provenance: [], condition: [], values: [] });

const regFile = (dir: string, id: string) => {
  if (!/^[\w-]+$/.test(id)) throw new VaultError("No such register.");
  return join(dir, "private/register", `${id}.enc`);
};
const regAad = (id: string) => `mw-register:${id}`;

export function readRegister(dir: string, key: Buffer, id: string): Register {
  const f = regFile(dir, id);
  if (!existsSync(f)) return emptyRegister();
  return JSON.parse(open(key, regAad(id), JSON.parse(readFileSync(f, "utf8")) as Sealed).toString("utf8")) as Register;
}
export function writeRegister(dir: string, key: Buffer, id: string, r: Register) {
  writeAtomic(regFile(dir, id), JSON.stringify(seal(key, regAad(id), Buffer.from(JSON.stringify(r)))));
}
export const registerIds = (dir: string) => {
  const d = join(dir, "private/register");
  return existsSync(d) ? readdirSync(d).filter((f) => f.endsWith(".enc")).map((f) => f.slice(0, -4)) : [];
};

/** Places an item can be kept: records of the private store, created here, never in the repository. */
export type Location = { id: string; name: string; detail?: string };
export const readLocations = (dir: string, key: Buffer): Location[] => {
  const f = regFile(dir, "_locations");
  return existsSync(f) ? (JSON.parse(open(key, regAad("_locations"), JSON.parse(readFileSync(f, "utf8")) as Sealed).toString("utf8")) as Location[]) : [];
};
export const writeLocations = (dir: string, key: Buffer, l: Location[]) =>
  writeAtomic(regFile(dir, "_locations"), JSON.stringify(seal(key, regAad("_locations"), Buffer.from(JSON.stringify(l)))));

/* ── the audit log ───────────────────────────────────────────────── */

export type AuditEntry = { t: string; who: string; tier: string; action: string; item?: string; field?: string; prev: string; hash: string };
const auditFile = (dir: string) => join(dir, "private/audit.log");
/** The lines that read as entries, and how many didn't: a line cut short by a crash is reported, never a reason to lock anyone out. */
function parsedAudit(dir: string): { entries: AuditEntry[]; torn: number } {
  if (!existsSync(auditFile(dir))) return { entries: [], torn: 0 };
  const entries: AuditEntry[] = [];
  let torn = 0;
  for (const l of readFileSync(auditFile(dir), "utf8").split("\n").filter((x) => x.trim())) {
    try {
      const e = JSON.parse(l) as AuditEntry;
      if (typeof e?.hash === "string" && typeof e?.prev === "string") entries.push(e);
      else torn++;
    } catch {
      torn++;
    }
  }
  return { entries, torn };
}
const lastHash = (dir: string) => parsedAudit(dir).entries.at(-1)?.hash ?? "0".repeat(64);

/** Who, when, what kind of act, on which item and which field: never a value. Each line commits to the one before it. */
export function audit(dir: string, e: { who: string; tier: string; action: string; item?: string; field?: string }) {
  const base = { t: new Date().toISOString(), who: e.who.slice(0, 80), tier: e.tier, action: e.action, ...(e.item ? { item: e.item } : {}), ...(e.field ? { field: e.field } : {}), prev: lastHash(dir) };
  const hash = createHash("sha256").update(JSON.stringify(base)).digest("hex");
  mkdirSync(join(dir, "private"), { recursive: true });
  // A torn last line has no newline: start this one on its own line, so it isn't glued to the wreckage.
  const f = auditFile(dir);
  const glue = existsSync(f) && statSync(f).size > 0 && readFileSync(f).at(-1) !== 0x0a ? "\n" : "";
  appendFileSync(f, glue + JSON.stringify({ ...base, hash }) + "\n", { mode: 0o600 });
}
export function readAudit(dir: string): { entries: AuditEntry[]; intact: boolean; torn: number } {
  const { entries, torn } = parsedAudit(dir);
  let prev = "0".repeat(64);
  let intact = true;
  for (const { hash, ...rest } of entries) {
    if (rest.prev !== prev || createHash("sha256").update(JSON.stringify(rest)).digest("hex") !== hash) intact = false;
    prev = hash;
  }
  return { entries, intact, torn };
}

/**
 * An anchor: where the audit chain stood (how many lines, the last line's hash), to keep somewhere the box can't reach
 * (a printout, a message to yourself). The chain alone proves its lines agree with each other; it can't show that its
 * tail wasn't cut off or the whole thing rewritten from a point. Checking the log against an anchor kept elsewhere can.
 * With the vault key the anchor is also signed, so one that was edited on the way is caught, not trusted.
 */
export type AuditAnchor = { count: number; hash: string; at: string; mac?: string };
const macOf = (key: Buffer, a: { count: number; hash: string; at: string }) => createHmac("sha256", key).update(`mw-audit-anchor|${a.count}|${a.hash}|${a.at}`).digest("hex");
export function auditAnchor(dir: string, key?: Buffer): AuditAnchor {
  const { entries } = readAudit(dir);
  const a = { count: entries.length, hash: entries.at(-1)?.hash ?? "0".repeat(64), at: new Date().toISOString() };
  return key ? { ...a, mac: macOf(key, a) } : a;
}
/** One line to keep: it can be copied, pasted into a message, printed. */
export const encodeAnchor = (a: AuditAnchor) => `MWANCHOR1.${Buffer.from(JSON.stringify(a)).toString("base64url")}`;
export function decodeAnchor(text: string): AuditAnchor {
  const m = /^MWANCHOR1\.([A-Za-z0-9_-]+)$/.exec(text.trim());
  let a: Partial<AuditAnchor> = {};
  try {
    if (m) a = JSON.parse(Buffer.from(m[1], "base64url").toString("utf8"));
  } catch { /* falls to the refusal below */ }
  if (!m || !Number.isInteger(a.count) || (a.count as number) < 0 || !/^[0-9a-f]{64}$/.test(String(a.hash)) || typeof a.at !== "string" || (a.mac !== undefined && !/^[0-9a-f]{64}$/.test(String(a.mac)))) throw new VaultError("That isn't an anchor this program made. It starts with MWANCHOR1. and is one line; copy all of it.");
  return { count: a.count as number, hash: a.hash as string, at: a.at, ...(a.mac ? { mac: a.mac } : {}) };
}
const anchorLog = (dir: string) => join(dir, "private/anchors.log");
/** Taken with every backup, and kept (a local copy; the one that counts is the one the owner keeps elsewhere). */
export function recordAnchor(dir: string, key?: Buffer): string {
  const text = encodeAnchor(auditAnchor(dir, key));
  mkdirSync(join(dir, "private"), { recursive: true });
  appendFileSync(anchorLog(dir), text + "\n", { mode: 0o600 });
  return text;
}
export function recentAnchors(dir: string, n = 5): { anchor: string; at: string; count: number }[] {
  if (!existsSync(anchorLog(dir))) return [];
  return readFileSync(anchorLog(dir), "utf8").split("\n").filter(Boolean).slice(-n).flatMap((l) => { try { const a = decodeAnchor(l); return [{ anchor: l, at: a.at, count: a.count }]; } catch { return []; } }).reverse();
}

export function verifyAnchor(dir: string, anchor: AuditAnchor, key?: Buffer): { ok: boolean; why: string } {
  if (anchor.mac === undefined && key) return { ok: false, why: "This anchor isn't signed, and this vault signs its anchors. An anchor with its signature removed can't be trusted." };
  if (anchor.mac !== undefined) {
    if (!key) return { ok: false, why: "This anchor is signed; it needs the vault unlocked to be checked." };
    const want = Buffer.from(macOf(key, anchor), "hex");
    const got = Buffer.from(String(anchor.mac), "hex");
    if (want.length !== got.length || !timingSafeEqual(want, got)) return { ok: false, why: "This anchor's signature doesn't match: it was changed, or it isn't from this vault." };
  }
  const { entries, intact } = readAudit(dir);
  if (!intact) return { ok: false, why: "The log's own chain is broken." };
  if (entries.length < anchor.count) return { ok: false, why: `The log has ${entries.length} lines; the anchor was taken at ${anchor.count}. The end of the log has been cut off.` };
  const at = anchor.count === 0 ? "0".repeat(64) : entries[anchor.count - 1].hash;
  if (at !== anchor.hash) return { ok: false, why: `Line ${anchor.count} isn't the one the anchor saw: the log was rewritten from before that point.` };
  return { ok: true, why: `The log agrees with the anchor taken at line ${anchor.count}, ${entries.length - anchor.count} line${entries.length - anchor.count === 1 ? "" : "s"} since.` };
}

/* ── the encrypted backup ────────────────────────────────────────── */

const MAGIC = "MWBACKUP1\n"; // one key for every backup (still opened)
const MAGIC2 = "MWBACKUP2\n"; // a fresh key for each backup, wrapped by the vault key
const PARTS = ["private/media", "private/originals", "private/ocr", "private/faces", "private/both-stand", "private/register", "private/audit.log"];

function filesUnder(dir: string, rel: string): string[] {
  const p = join(dir, rel);
  let st;
  try {
    st = lstatSync(p); // not statSync: a link would be followed out of the museum, and its target sealed into the backup
  } catch {
    return [];
  }
  if (st.isSymbolicLink()) throw new VaultError(`${rel} is a link, not a file. A backup takes only what is really inside private/, so nothing was backed up. Remove the link and try again.`);
  if (st.isDirectory()) return readdirSync(p).filter((f) => !/\.(next|tmp)$/.test(f)).sort().flatMap((f) => filesUnder(dir, `${rel}/${f}`));
  // Only plain files: a pipe would hang the read, a device or socket isn't data, and a file with another name for it elsewhere (a hard link) may be someone else's.
  if (!st.isFile()) throw new VaultError(`${rel} isn't a plain file (a pipe, device or socket), so nothing was backed up. Remove it and try again.`);
  if (st.nlink > 1) throw new VaultError(`${rel} has another name elsewhere on this computer (a hard link), so it may not be only the museum's. Nothing was backed up; copy it over a fresh file and try again.`);
  return [rel];
}

/**
 * Everything private, in one sealed file: the photographs, the register, the
 * audit log. The vault's wrapped keys travel in the clear header (they are
 * useless without the passcode or the recovery code), so the file opens on a
 * fresh machine with nothing else. Without either, it reveals nothing but its size.
 *
 * The third format (MW-DEFECT-003). The second format sealed everything as one piece and wrote it as base64 inside JSON, so a museum with
 * 384 MiB or more of private files could not be backed up at all (the engine's longest string). This one seals in 1 MiB pieces written as
 * bytes, so any size the disk holds can be made and opened, a piece at a time, without holding the whole museum in memory:
 *
 *   MWBACKUP3\n | u32 vault length | vault.json | u32 head length | head JSON { id, wrap, chunk } | pieces…
 *   piece: u8 last | u32 length | iv (12) | tag (16) | sealed bytes, AES-256-GCM under the backup's own key,
 *          with "mw-backup3|<id>|<piece number>|<last>" bound in, so a piece can't be moved, dropped, swapped or marked last early.
 *
 * The backup's own key is made for it alone and wrapped by the vault key, as in the second format (a rolling key). The file must end
 * with exactly one piece marked last; anything cut short, added or changed is refused.
 */
export function makeBackup(dir: string, key: Buffer): Buffer {
  const out: Buffer[] = [];
  const s = new BackupSealer(dir, key);
  out.push(s.prefix());
  for (const rel of backupFiles(dir)) {
    const bytes = readFileSync(join(dir, rel));
    out.push(...s.push(frameHead(rel, bytes.length)), ...s.push(bytes));
  }
  out.push(s.end());
  return Buffer.concat(out);
}

/**
 * The same file, written to `outFile` a piece at a time without stopping the box: memory stays at a few pieces whatever the museum's size,
 * and the event loop turns between pieces. It is written beside `outFile` under a temporary name and moved into place only when whole, so a
 * failure (or a kill) never leaves a partial backup under the real name and never touches an earlier backup. `outFile` must not exist.
 */
export async function writeBackup(dir: string, key: Buffer, outFile: string, progress?: (done: number, total: number) => void): Promise<{ files: number; bytes: number }> {
  const rels = backupFiles(dir);
  const sizes = rels.map((r) => lstatSync(join(dir, r)).size);
  const total = sizes.reduce((a, b) => a + b, 0);
  const temp = join(dirname(outFile), `.${basename(outFile)}.partial-${randomBytes(6).toString("hex")}`);
  let out: FileHandle | undefined;
  let written = 0;
  const put = async (bufs: Buffer[]) => { for (const b of bufs) if (b.length) { await out!.write(b); written += b.length; } };
  try {
    if (existsSync(outFile)) throw new VaultError("A backup with that name is already there, so nothing was written over it.");
    out = await openFile(temp, "wx", 0o600);
    const s = new BackupSealer(dir, key);
    await put([s.prefix()]);
    let done = 0;
    progress?.(0, total);
    for (const rel of rels) {
      const f = await openFile(join(dir, rel), fsc.O_RDONLY | (fsc.O_NOFOLLOW ?? 0));
      try {
        const st = await f.stat();
        if (!st.isFile()) throw new VaultError(`${rel} isn't a plain file any more, so nothing was backed up. Try again.`);
        await put(s.push(frameHead(rel, st.size)));
        const piece = Buffer.alloc(CHUNK);
        for (let left = st.size; left > 0; ) {
          const { bytesRead } = await f.read(piece, 0, Math.min(CHUNK, left), null);
          if (bytesRead === 0) throw new VaultError(`${rel} changed while it was being backed up, so nothing was saved. Try again.`);
          await put(s.push(Buffer.from(piece.subarray(0, bytesRead))));
          left -= bytesRead;
          done += bytesRead;
          progress?.(Math.min(done, total), total);
        }
      } finally {
        await f.close();
      }
    }
    await put([s.end()]);
    await out.sync();
    await out.close();
    out = undefined;
    if (existsSync(outFile)) throw new VaultError("A backup with that name appeared while this one was being made, so nothing was written over it.");
    renameSync(temp, outFile);
    return { files: rels.length, bytes: written };
  } catch (e) {
    await out?.close().catch(() => {});
    rmSync(temp, { force: true });
    throw backupFailure(e);
  }
}

/** What the owner is told when a backup fails: plain words, never the engine's own message. The detail goes to the box's log only. */
export function backupFailure(e: unknown): VaultError {
  if (e instanceof VaultError) return e;
  const code = (e as NodeJS.ErrnoException)?.code;
  const why = code === "ENOSPC" ? "The disk is full."
    : code === "EACCES" || code === "EPERM" || code === "EROFS" || code === "ENOTDIR" || code === "EEXIST" ? "The folder for backups can't be written to."
    : code === "ENOENT" ? "A file went missing while it was being backed up."
    : "Something went wrong while sealing it.";
  if (process.env.MW_QUIET !== "1") console.error(`backup failed: ${code ?? ""} ${(e as Error)?.message ?? e}`);
  return new VaultError(`The backup didn't finish. ${why} Nothing was saved, and any earlier backup is untouched. Try again; if it happens again, note the time and tell whoever helps you with the archive.`);
}

const MAGIC3 = "MWBACKUP3\n";
const CHUNK = 1 << 20;
const frameHead = (rel: string, size: number) => {
  const head = Buffer.alloc(12 + Buffer.byteLength(rel));
  head.writeUInt32BE(Buffer.byteLength(rel), 0);
  head.write(rel, 4);
  head.writeBigUInt64BE(BigInt(size), 4 + Buffer.byteLength(rel));
  return head;
};
const pieceAad = (id: string, i: number, last: boolean) => Buffer.from(`mw-backup3|${id}|${i}|${last ? 1 : 0}`);

/** Seals the third format a piece at a time. */
class BackupSealer {
  private id = randomBytes(8).toString("hex");
  private dataKey = randomBytes(32);
  private pend: Buffer[] = [];
  private pendLen = 0;
  private i = 0;
  private dir: string;
  private key: Buffer;
  constructor(dir: string, key: Buffer) {
    this.dir = dir;
    this.key = key;
  }
  prefix(): Buffer {
    const vault = vaultToKeep(this.dir);
    const head = Buffer.from(JSON.stringify({ id: this.id, wrap: seal(this.key, `mw-backup-key|${this.id}`, this.dataKey), chunk: CHUNK }));
    const n = (x: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(x, 0); return b; };
    return Buffer.concat([Buffer.from(MAGIC3), n(vault.length), vault, n(head.length), head]);
  }
  push(b: Buffer): Buffer[] {
    this.pend.push(b);
    this.pendLen += b.length;
    const out: Buffer[] = [];
    while (this.pendLen >= CHUNK) {
      const all = this.pend.length === 1 ? this.pend[0] : Buffer.concat(this.pend);
      out.push(this.piece(all.subarray(0, CHUNK), false));
      const rest = all.subarray(CHUNK);
      this.pend = rest.length ? [rest] : [];
      this.pendLen = rest.length;
    }
    return out;
  }
  end(): Buffer {
    const all = Buffer.concat(this.pend);
    this.pend = [];
    this.pendLen = 0;
    return this.piece(all, true);
  }
  private piece(plain: Buffer, last: boolean): Buffer {
    const iv = randomBytes(12);
    const c = createCipheriv("aes-256-gcm", this.dataKey, iv);
    c.setAAD(pieceAad(this.id, this.i++, last));
    const ct = Buffer.concat([c.update(plain), c.final()]);
    const head = Buffer.alloc(5);
    head.writeUInt8(last ? 1 : 0, 0);
    head.writeUInt32BE(ct.length, 1);
    return Buffer.concat([head, iv, c.getAuthTag(), ct]);
  }
}

/** The second format (one piece, base64 in JSON; fails from 384 MiB of private files). Kept so those files can still be made in tests and opened. */
export function makeBackupV2(dir: string, key: Buffer): Buffer {
  const plain = backupPlain(dir);
  // Rolling key: every backup is sealed under a key made for it alone, and only that key is wrapped by the vault key. The id binds the two,
  // so a wrap from one backup can't be paired with another's contents. One backup's key opens that backup and no other.
  const id = randomBytes(8).toString("hex");
  const dataKey = randomBytes(32);
  const wrap = seal(key, `mw-backup-key|${id}`, dataKey);
  const data = seal(dataKey, `mw-backup|${id}`, plain);
  const vault = vaultToKeep(dir);
  const v = Buffer.alloc(4);
  v.writeUInt32BE(vault.length, 0);
  return Buffer.concat([Buffer.from(MAGIC2), v, vault, Buffer.from(JSON.stringify({ id, wrap, data }))]);
}

/** The first format: every backup under the vault key itself. Kept so the older files can still be made in tests and opened. */
export function makeBackupV1(dir: string, key: Buffer): Buffer {
  const parts = backupPlain(dir);
  const vault = vaultToKeep(dir);
  const sealed = seal(key, "mw-backup", parts);
  const v = Buffer.alloc(4);
  v.writeUInt32BE(vault.length, 0);
  return Buffer.concat([Buffer.from(MAGIC), v, vault, Buffer.from(JSON.stringify(sealed))]);
}

/** The files a backup takes, in order: only what is really inside private/ (no link, pipe, device or hard-linked file). */
function backupFiles(dir: string): string[] {
  try {
    if (lstatSync(join(dir, "private")).isSymbolicLink()) throw new VaultError("private/ is a link, not a folder. A backup takes only what is really inside the museum, so nothing was backed up.");
  } catch (e) {
    if (e instanceof VaultError) throw e;
  }
  return PARTS.flatMap((r) => filesUnder(dir, r));
}

function backupPlain(dir: string): Buffer {
  const parts: Buffer[] = [];
  for (const rel of backupFiles(dir)) {
    const bytes = readFileSync(join(dir, rel));
    parts.push(frameHead(rel, bytes.length), bytes);
  }
  return Buffer.concat(parts);
}

/**
 * Is this path, as the file names it, a plain relative path that stays inside one of the backup's parts?
 * No absolute path, no drive letter, no backslash, no empty or dot segment, no "..", no NUL.
 */
function plainRel(rel: string): boolean {
  if (!rel || rel.includes("\0") || rel.includes("\\") || rel.startsWith("/") || /^[A-Za-z]:/.test(rel)) return false;
  const segs = rel.split("/");
  if (segs.some((x) => !x || x === "." || x === "..")) return false;
  return PARTS.some((p) => rel === p || rel.startsWith(`${p}/`));
}

/**
 * Restore into `dir`, with the owner's passcode or the recovery code. All or nothing:
 * the file must open and every name in it must be plain; the files are written into a staging folder beside
 * the destination (never through a link), and only when all are there is the finished private/ moved into place
 * in one step. If anything fails the staging folder is removed and the destination is as it was, so a retry works.
 * The destination must be a real folder whose private/ is absent or an empty real folder: nothing is merged, and no link is followed.
 *
 * `file` is the backup's bytes, or its path. Given a path, a third-format backup is read a piece at a time, so a backup of any size
 * restores without being held in memory; the first two formats (all under 384 MiB, the most they could hold) are read whole.
 */
export function restoreBackup(file: Buffer | string, dir: string, secret: { passcode?: string; recovery?: string }) {
  const src = typeof file === "string" ? fileSource(file) : bufferSource(file);
  try {
    const magic = src.read(MAGIC.length, "That isn't a Museumwright backup.").toString();
    if (magic === MAGIC3) return restoreV3(src, dir, secret);
    // The first line names the format's version. One this version doesn't know, from a later Museumwright, is said plainly.
    if (/^MWBACKUP\d+\n$/.test(magic) && magic !== MAGIC && magic !== MAGIC2) throw new VaultError("This backup was made by a newer version of Museumwright. Update Museumwright, then restore it again. Nothing was written.");
    if (magic !== MAGIC && magic !== MAGIC2) throw new VaultError("That isn't a Museumwright backup.");
    return restoreWhole(typeof file === "string" ? readFileSync(file) : file, magic, dir, secret);
  } finally {
    src.close();
  }
}

type Source = { read(n: number, short?: string): Buffer; atEnd(): boolean; close(): void };
const CUT = "The backup is cut short.";
function bufferSource(b: Buffer): Source {
  let at = 0;
  return {
    read(n, short = CUT) { if (at + n > b.length) throw new VaultError(short); const out = b.subarray(at, at + n); at += n; return out; },
    atEnd: () => at >= b.length,
    close() {},
  };
}
function fileSource(path: string): Source {
  let fd: number;
  try {
    fd = openSync(path, "r");
    if (!fstatSync(fd).isFile()) { closeSync(fd); throw new Error("not a file"); }
  } catch {
    throw new VaultError("That backup file can't be opened. Check the name and try again.");
  }
  let at = 0;
  return {
    read(n, short = CUT) {
      const out = Buffer.alloc(n);
      for (let got = 0; got < n; ) {
        const r = readSync(fd, out, got, n - got, at);
        if (r === 0) throw new VaultError(short);
        got += r;
        at += r;
      }
      return out;
    },
    atEnd: () => readSync(fd, Buffer.alloc(1), 0, 1, at) === 0,
    close: () => closeSync(fd),
  };
}

/** The destination, checked, and a staging folder beside it that becomes private/ in one step only when `fill` has written everything. */
function intoStaging(dir: string, fill: (put: (rel: string, bytes: Buffer | Iterable<Buffer>) => void) => number): number {
  // Where it goes: a real folder (not a link), with no vault and no private/ that holds anything.
  try {
    const st = lstatSync(dir);
    if (st.isSymbolicLink() || !st.isDirectory()) throw new VaultError("Restore into a real folder, not a link or a file.");
  } catch (e) {
    if (e instanceof VaultError) throw e;
    mkdirSync(dir, { recursive: true });
  }
  const priv = join(dir, "private");
  let privExists = false;
  try {
    const st = lstatSync(priv);
    if (st.isSymbolicLink() || !st.isDirectory()) throw new VaultError("private/ here is a link or a file. Restore into an empty folder.");
    if (readdirSync(priv).length) throw new VaultError("There is already a vault here; restore into an empty folder.");
    privExists = true;
  } catch (e) {
    if (e instanceof VaultError) throw e;
  }
  const staging = join(dir, `.private.restoring-${randomBytes(6).toString("hex")}`);
  try {
    mkdirSync(staging, { mode: 0o700 });
    writeFileSync(join(staging, ".gitignore"), "*\n"); // a restore killed part-way must never be committed with the museum
    const n = fill((rel, bytes) => {
      const to = join(staging, rel.replace(/^private\//, ""));
      mkdirSync(dirname(to), { recursive: true });
      const fd = openSync(to, "wx", 0o600); // wx: never overwrite, never follow a link that is already there
      try {
        for (const b of Buffer.isBuffer(bytes) ? [bytes] : bytes) for (let o = 0; o < b.length; ) o += writeSync(fd, b, o);
      } finally {
        closeSync(fd);
      }
    });
    rmSync(join(staging, ".gitignore"));
    if (privExists) rmdirSync(priv); // empty, checked above (rmdir: a folder, not a file)
    renameSync(staging, priv);
    return n;
  } catch (e) {
    rmSync(staging, { recursive: true, force: true });
    if (e instanceof VaultError) throw e;
    throw new VaultError(`Restoring didn't finish (${(e as NodeJS.ErrnoException).code === "ENOSPC" ? "the disk is full" : (e as Error).message}). Nothing was kept; the folder is as it was, and you can try again.`);
  }
}

const unwrapFor = (v: VaultFile, secret: { passcode?: string; recovery?: string }) =>
  secret.recovery ? unwrap("recovery", normalizeRecovery(secret.recovery), v.kdf, v.recovery) : unwrap("owner", secret.passcode ?? "", v.kdf, v.owner);
const jsonOf = <T>(b: Buffer): T => { try { return JSON.parse(b.toString("utf8")) as T; } catch { throw new VaultError("The backup has been changed or is damaged."); } };

/** What a backup holds was sealed under its own key file, so that one is the museum's. */
const putKeyId = (put: (rel: string, data: Buffer) => void, vaultBytes: Buffer) => { const pub = jsonOf<VaultFile>(vaultBytes).media?.pub; if (pub) put(KEY_ID, Buffer.from(keyId(pub))); };

/** The first two formats: the whole file in memory (each is under 384 MiB: they could hold no more). */
function restoreWhole(file: Buffer, magic: string, dir: string, secret: { passcode?: string; recovery?: string }) {
  const n = file.readUInt32BE(MAGIC.length);
  const vaultBytes = file.subarray(MAGIC.length + 4, MAGIC.length + 4 + n);
  const key = unwrapFor(jsonOf<VaultFile>(vaultBytes), secret);
  const body = jsonOf<any>(file.subarray(MAGIC.length + 4 + n));
  const plain = magic === MAGIC2
    ? open(open(key, `mw-backup-key|${String(body.id)}`, body.wrap as Sealed), `mw-backup|${String(body.id)}`, body.data as Sealed)
    : open(key, "mw-backup", body as Sealed);
  const out: { rel: string; bytes: Buffer }[] = [];
  const seen = new Set<string>();
  for (let at = 0; at < plain.length; ) {
    if (at + 4 > plain.length) throw new VaultError("The backup is cut short.");
    const len = plain.readUInt32BE(at);
    if (at + 12 + len > plain.length) throw new VaultError("The backup is cut short.");
    const rel = plain.subarray(at + 4, at + 4 + len).toString();
    const size = Number(plain.readBigUInt64BE(at + 4 + len));
    if (!plainRel(rel) || seen.has(rel)) throw new VaultError("The backup names a file it should not.");
    if (at + 12 + len + size > plain.length) throw new VaultError("The backup is cut short.");
    seen.add(rel);
    out.push({ rel, bytes: plain.subarray(at + 12 + len, at + 12 + len + size) });
    at += 12 + len + size;
  }
  const files = intoStaging(dir, (put) => {
    put("private/vault.json", vaultFromBackup(vaultBytes));
    putKeyId(put, vaultBytes);
    for (const f of out) put(f.rel, f.bytes);
    return out.length;
  });
  return { files, key };
}

/** The third format, a piece at a time: each piece is opened (and so checked) before a byte of it is written to the staging folder. */
function restoreV3(src: Source, dir: string, secret: { passcode?: string; recovery?: string }) {
  const n = src.read(4).readUInt32BE(0);
  if (n > 16 << 20) throw new VaultError("The backup has been changed or is damaged.");
  const vaultBytes = src.read(n);
  const key = unwrapFor(jsonOf<VaultFile>(vaultBytes), secret);
  const hn = src.read(4).readUInt32BE(0);
  if (hn > 1 << 20) throw new VaultError("The backup has been changed or is damaged.");
  const head = jsonOf<{ id: string; wrap: Sealed }>(src.read(hn));
  const id = String(head.id);
  const dataKey = open(key, `mw-backup-key|${id}`, head.wrap);
  let buf: Buffer = Buffer.alloc(0);
  let pos = 0;
  let i = 0;
  let ended = false;
  /** The next piece, opened. False once the last piece has been read. */
  const more = (): boolean => {
    if (ended) return false;
    const flag = src.read(1)[0];
    const len = src.read(4).readUInt32BE(0);
    if (flag > 1 || len > 16 << 20) throw new VaultError("The backup has been changed or is damaged.");
    const iv = src.read(12);
    const tag = src.read(16);
    const ct = src.read(len);
    let plain: Buffer;
    try {
      const d = createDecipheriv("aes-256-gcm", dataKey, iv);
      d.setAAD(pieceAad(id, i++, flag === 1));
      d.setAuthTag(tag);
      plain = Buffer.concat([d.update(ct), d.final()]);
    } catch {
      throw new VaultError("That didn't open: the passcode is wrong, or the file has been changed.");
    }
    if (flag === 1) {
      ended = true;
      if (!src.atEnd()) throw new VaultError("The backup has something added after its end: it has been changed.");
    }
    buf = pos < buf.length ? Buffer.concat([buf.subarray(pos), plain]) : plain;
    pos = 0;
    return true;
  };
  const take = (k: number): Buffer => {
    while (buf.length - pos < k) if (!more()) throw new VaultError(CUT);
    const out = buf.subarray(pos, pos + k);
    pos += k;
    return out;
  };
  const done = (): boolean => { while (pos >= buf.length) if (!more()) return true; return false; };
  const files = intoStaging(dir, (put) => {
    put("private/vault.json", vaultFromBackup(vaultBytes));
    putKeyId(put, vaultBytes);
    const seen = new Set<string>();
    let count = 0;
    while (!done()) {
      const len = take(4).readUInt32BE(0);
      if (len > 4096) throw new VaultError("The backup names a file it should not.");
      const rel = take(len).toString();
      const size = Number(take(8).readBigUInt64BE(0));
      if (!plainRel(rel) || seen.has(rel)) throw new VaultError("The backup names a file it should not.");
      seen.add(rel);
      put(rel, (function* () { for (let left = size; left > 0; ) { const b = take(Math.min(left, CHUNK)); left -= b.length; yield b; } })());
      count++;
    }
    return count;
  });
  return { files, key };
}

/* ── sealed photographs ──────────────────────────────────────────── */

/**
 * A photograph in private/media is a sealed box: an ephemeral X25519 key
 * agrees a one-use AES-256-GCM key with the vault's media public key. Sealing
 * needs only the public key, so adding a photograph never needs the vault
 * unlocked; opening one needs the vault key (which opens the media private
 * key). The file keeps its name, so records and the check don't change; a
 * magic header tells a sealed file from a plaintext one left by an older
 * version, which unlocking migrates in place.
 */
const MEDIA_MAGIC = Buffer.from("MWSEAL1\n");
export const isSealed = (b: Uint8Array) => Buffer.from(b.subarray(0, MEDIA_MAGIC.length)).equals(MEDIA_MAGIC);

function newMediaKeys(vaultKey: Buffer): NonNullable<VaultFile["media"]> {
  const { publicKey, privateKey } = generateKeyPairSync("x25519");
  return {
    pub: b64(publicKey.export({ type: "spki", format: "der" }).subarray(-32)),
    priv: seal(vaultKey, "mw-media-priv", privateKey.export({ type: "pkcs8", format: "der" })),
  };
}
/** A vault made before photographs were sealed gets its media keys the first time it is opened. */
export function ensureMediaKeys(dir: string, vaultKey: Buffer) {
  if (keyInPlace(dir) === "other") return;
  if (!existsSync(join(dir, KEY_ID)) && !opensMost(dir, vaultKey)) return;
  const v = readVault(dir);
  if (!v.media) {
    v.media = newMediaKeys(vaultKey);
    writeVault(dir, v);
  }
  if (!existsSync(join(dir, KEY_ID))) writeAtomic(join(dir, KEY_ID), keyId(v.media.pub));
}

/**
 * Which key file is this museum's (Duet's V2 of #137)? Sealing needs only what the key file says openly, so with another museum's in place a
 * photograph was sealed to a key nobody here has, and lost once the right file was back. The fingerprint of the museum's own is kept beside it,
 * and nothing is sealed under any other. A museum from before this gets its fingerprint when a sign-in has opened what is sealed here.
 */
const KEY_ID = "private/key-id";
const keyId = (pub: string) => createHash("sha256").update(`mw-key-id|${pub}`).digest("hex") + "\n";
export function keyInPlace(dir: string): "ours" | "other" | "unknown" {
  if (!existsSync(join(dir, KEY_ID))) return "unknown";
  const pub = readVault(dir).media?.pub;
  return pub && readFileSync(join(dir, KEY_ID), "utf8") === keyId(pub) ? "ours" : "other";
}
export const OTHER_KEY = "The key file here (private/vault.json) isn't this museum's, so nothing private can be opened or added. Put this museum's own key file back, or restore from a backup.";
/** Does this key open most of what is sealed here, going by a few of each kind? One damaged file doesn't settle it, nor one sealed by mistake. */
function opensMost(dir: string, key: Buffer): boolean {
  let yes = 0, no = 0;
  const v = readVault(dir);
  const each = (d: string, opens: (name: string) => boolean | undefined) => {
    let n = 0;
    for (const f of existsSync(join(dir, d)) ? readdirSync(join(dir, d)).sort() : []) {
      if (n >= 8) return;
      let ok: boolean | undefined;
      try { ok = opens(f); } catch { ok = false; }
      if (ok !== undefined) n++, ok ? yes++ : no++;
    }
  };
  each("private/register", (f) => (f.endsWith(".enc") ? (open(key, regAad(f.slice(0, -4)), JSON.parse(readFileSync(join(dir, "private/register", f), "utf8")) as Sealed), true) : undefined));
  for (const d of BOXES) each(d, (f) => { if (/\.(?:next|tmp)$/.test(f)) return undefined; const b = readFileSync(join(dir, d, f)); return isSealed(b) ? (openMediaV(v, key, b), true) : undefined; });
  return yes > no || yes + no === 0;
}
/** Why nothing can be sealed here now, if it can't. */
export function cannotSeal(dir: string): string | undefined {
  if (!vaultExists(dir) || !readVault(dir).media) return "Photographs are sealed before they are kept, and this museum has no sealed storage yet: the owner signs in once to turn it on.";
  const is = keyInPlace(dir);
  return is === "other" ? OTHER_KEY : is === "unknown" ? "Before anything more is sealed, the owner signs in once, so the key file here can be checked against what it has to open." : undefined;
}
export const canSealMedia = (dir: string) => cannotSeal(dir) === undefined;

const mediaKey = (shared: Buffer, epk: Buffer, pub: Buffer) => Buffer.from(hkdfSync("sha256", shared, Buffer.concat([epk, pub]), "mw-media", 32));

export function sealMedia(dir: string, bytes: Uint8Array): Buffer {
  const why = cannotSeal(dir);
  if (why) throw new VaultError(why);
  return sealTo(unb64(readVault(dir).media!.pub), bytes);
}
function sealTo(pub: Buffer, bytes: Uint8Array): Buffer {
  const eph = generateKeyPairSync("x25519");
  const epk = eph.publicKey.export({ type: "spki", format: "der" }).subarray(-32);
  const key = mediaKey(diffieHellman({ privateKey: eph.privateKey, publicKey: pubOf(pub) }), epk, pub);
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, iv);
  c.setAAD(MEDIA_MAGIC);
  const ct = Buffer.concat([c.update(bytes), c.final()]);
  return Buffer.concat([MEDIA_MAGIC, epk, iv, c.getAuthTag(), ct]);
}

export const openMedia = (dir: string, vaultKey: Buffer, sealed: Uint8Array): Buffer => openMediaV(readVault(dir), vaultKey, sealed);
function openMediaV(v: VaultFile, vaultKey: Buffer, sealed: Uint8Array): Buffer {
  if (!v.media || !isSealed(sealed)) throw new VaultError("That photograph isn't sealed with this vault.");
  const b = Buffer.from(sealed);
  const o = MEDIA_MAGIC.length;
  const epk = b.subarray(o, o + 32);
  const iv = b.subarray(o + 32, o + 44);
  const tag = b.subarray(o + 44, o + 60);
  const priv = createPrivateKey({ key: open(vaultKey, "mw-media-priv", v.media.priv), format: "der", type: "pkcs8" });
  const key = mediaKey(diffieHellman({ privateKey: priv, publicKey: pubOf(epk) }), epk, unb64(v.media.pub));
  try {
    const d = createDecipheriv("aes-256-gcm", key, iv);
    d.setAAD(MEDIA_MAGIC);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(b.subarray(o + 60)), d.final()]);
  } catch {
    throw new VaultError("That photograph didn't open: it has been changed.");
  }
}

/** A photograph kept under private/, sealed, written whole or not at all. */
export function writeMedia(dir: string, rel: string, bytes: Uint8Array) {
  writeAtomic(join(dir, rel), sealMedia(dir, bytes));
}
export function readMedia(dir: string, vaultKey: Buffer, rel: string): Buffer {
  return openMedia(dir, vaultKey, readFileSync(join(dir, rel)));
}

/**
 * Seal every plaintext photograph under private/media, in place. Each file is
 * replaced by rename, so at every instant it is whole: the old plaintext or
 * the new sealed one, never half. A file already sealed is left alone, so it
 * can run again after an interruption, and on every unlock.
 */
export function migrateMedia(dir: string, vaultKey: Buffer, opts: { stopAfter?: number } = {}): number {
  const folder = join(dir, "private/media");
  if (!existsSync(folder)) return 0;
  ensureMediaKeys(dir, vaultKey);
  if (!canSealMedia(dir)) return 0;
  let done = 0;
  for (const f of readdirSync(folder)) {
    const path = join(folder, f);
    if (f.endsWith(".tmp")) {
      rmSync(path, { force: true });
      continue;
    }
    if (f.endsWith(".next")) continue;
    const bytes = readFileSync(path);
    if (isSealed(bytes)) continue;
    writeAtomic(path, sealMedia(dir, bytes));
    done++;
    if (opts.stopAfter !== undefined && done >= opts.stopAfter) throw new VaultError("interrupted (test)");
  }
  return done;
}

/* ── rotating the vault key ──────────────────────────────────────── */

/**
 * A new vault key, with everything it protects re-sealed: the register, the
 * photographs, the media keys, and every way in (re-sealed to its stored public
 * key, so no one else's passcode is needed). Any copy of the old key, such as
 * one a lost phone holds, opens nothing afterwards.
 *
 * Crash-safe without a journal of secrets: every new file is written beside
 * the old as `<name>.next`; only when all are complete is the marker
 * private/rotation.pending written, and from then on the renames are rolled
 * forward by whoever reads the vault next. A crash before the marker leaves
 * the old state whole and the strays are deleted.
 */
const MARKER = "private/rotation.pending";
/** Every folder of sealed boxes. One left out of a change of key could never be opened again. */
const BOXES = ["private/media", "private/ocr", "private/faces", "private/both-stand", "private/originals"];
const NEXT_DIRS = ["private/register", ...BOXES];
const nextFiles = (dir: string) => [...NEXT_DIRS.flatMap((d) => (existsSync(join(dir, d)) ? readdirSync(join(dir, d)).filter((f) => f.endsWith(".next")).map((f) => `${d}/${f}`) : [])), ...(existsSync(join(dir, `${KEY_ID}.next`)) ? [`${KEY_ID}.next`] : []), ...(existsSync(`${vaultFile(dir)}.next`) ? ["private/vault.json.next"] : [])];

export function recoverRotation(dir: string) {
  const files = nextFiles(dir);
  if (existsSync(join(dir, MARKER))) {
    for (const f of files.sort((a, b) => Number(a.endsWith("vault.json.next")) - Number(b.endsWith("vault.json.next")))) renameSync(join(dir, f), join(dir, f.slice(0, -5)));
    rmSync(join(dir, MARKER), { force: true });
  } else for (const f of files) rmSync(join(dir, f), { force: true });
}

export function rotateVault(dir: string, oldKey: Buffer, opts: { stopAfter?: "staged" | number } = {}): Buffer {
  recoverRotation(dir);
  const v = readVault(dir);
  if (!v.media) throw new VaultError("Turn the register on and sign in once before rotating.");
  if (keyInPlace(dir) === "other") throw new VaultError(OTHER_KEY);
  open(oldKey, "mw-media-priv", v.media.priv); // fails closed unless this really is the vault key
  const key = randomBytes(32);
  const media = newMediaKeys(key);
  const put = (rel: string, data: string | Uint8Array) => writeFileSync(join(dir, `${rel}.next`), data, { mode: 0o600 });
  for (const id of registerIds(dir)) {
    const raw = JSON.parse(readFileSync(regFile(dir, id), "utf8")) as Sealed;
    put(`private/register/${id}.enc`, JSON.stringify(seal(key, regAad(id), open(oldKey, regAad(id), raw))));
  }
  // Photographs and the words read from them are sealed boxes: each is opened with the old key and sealed to the new media key.
  for (const d of BOXES) {
    const mdir = join(dir, d);
    for (const f of existsSync(mdir) ? readdirSync(mdir) : []) {
      if (f.endsWith(".next") || f.endsWith(".tmp")) continue;
      const bytes = readFileSync(join(mdir, f));
      if (!isSealed(bytes) && (d === "private/originals" || d === "private/both-stand")) continue; // kept as it is: nothing there was under the old key
      put(`${d}/${f}`, sealTo(unb64(media.pub), isSealed(bytes) ? openMediaV(v, oldKey, bytes) : bytes));
    }
  }
  const nv: VaultFile = {
    ...v,
    owner: rewrap("owner", v.kdf, v.owner, key),
    recovery: rewrap("recovery", v.kdf, v.recovery, key),
    tiers: Object.fromEntries(Object.entries(v.tiers).map(([t, w]) => [t, rewrap(`tier:${t}`, v.kdf, w!, key)])),
    media,
  };
  delete nv.older_way_in;
  if (v.owner_next) nv.owner_next = rewrap("owner", v.kdf, v.owner_next, key);
  put(KEY_ID, keyId(media.pub));
  put("private/vault.json", JSON.stringify(nv, null, 2) + "\n");
  if (opts.stopAfter === "staged") throw new VaultError("interrupted (test)");
  writeFileSync(join(dir, MARKER), new Date().toISOString(), { mode: 0o600 });
  const todo = nextFiles(dir).sort((a, b) => Number(a.endsWith("vault.json.next")) - Number(b.endsWith("vault.json.next")));
  let n = 0;
  for (const f of todo) {
    renameSync(join(dir, f), join(dir, f.slice(0, -5)));
    if (typeof opts.stopAfter === "number" && ++n >= opts.stopAfter) throw new VaultError("interrupted (test)");
  }
  rmSync(join(dir, MARKER), { force: true });
  return key;
}

/** Does this key open the vault? How a stale copy of the key is refused. */
export function keyOpensVault(dir: string, key: Buffer): boolean {
  try {
    const v = readVault(dir);
    if (!v.media) return false;
    open(key, "mw-media-priv", v.media.priv);
    return true;
  } catch {
    return false;
  }
}
