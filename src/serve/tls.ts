/**
 * A local certificate authority, so the desk can be served over HTTPS on the
 * box's own network without any outside service. Browsers only allow
 * passkeys (and the camera) on a secure origin, and a phone only calls an
 * address secure if it trusts the certificate: the owner installs this CA on
 * the phone once.
 *
 * The CA key never leaves the state directory (mode 0600). The CA certificate
 * is public (/desk/ca.crt). The server's own certificate is reissued from the
 * CA whenever the names it must answer to change. No outside tool: the X.509
 * structures are written here, signed with ECDSA P-256.
 */
import { createHash, createPrivateKey, createSign, generateKeyPairSync, randomBytes, X509Certificate, type KeyObject } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/* ── a very small DER writer ─────────────────────────────────────── */
const len = (n: number) => (n < 128 ? Buffer.from([n]) : n < 256 ? Buffer.from([0x81, n]) : Buffer.from([0x82, n >> 8, n & 255]));
const tlv = (tag: number, ...parts: Buffer[]) => {
  const body = Buffer.concat(parts);
  return Buffer.concat([Buffer.from([tag]), len(body.length), body]);
};
const seq = (...p: Buffer[]) => tlv(0x30, ...p);
const set = (...p: Buffer[]) => tlv(0x31, ...p);
const oid = (s: string) => {
  const n = s.split(".").map(Number);
  const out = [n[0] * 40 + n[1]];
  for (const x of n.slice(2)) {
    const parts = [x & 127];
    for (let v = x >> 7; v > 0; v >>= 7) parts.unshift((v & 127) | 128);
    out.push(...parts);
  }
  return tlv(0x06, Buffer.from(out));
};
const int = (b: Buffer) => tlv(0x02, b[0] & 0x80 ? Buffer.concat([Buffer.from([0]), b]) : b);
const utf8 = (s: string) => tlv(0x0c, Buffer.from(s));
const octet = (...p: Buffer[]) => tlv(0x04, ...p);
const bits = (b: Buffer) => tlv(0x03, Buffer.from([0]), b);
const ctx = (n: number, ...p: Buffer[]) => tlv(0xa0 + n, ...p);
const bool = (v: boolean) => tlv(0x01, Buffer.from([v ? 255 : 0]));
const time = (d: Date) => tlv(0x17, Buffer.from(d.toISOString().replace(/[-:T]/g, "").slice(2, 14) + "Z"));

const ECDSA_SHA256 = seq(oid("1.2.840.10045.4.3.2"));
const name = (cn: string) => seq(set(seq(oid("2.5.4.3"), utf8(cn))));
const ext = (id: string, critical: boolean, value: Buffer) => seq(oid(id), ...(critical ? [bool(true)] : []), octet(value));

function certificate(o: { cn: string; issuer: string; pub: KeyObject; signer: KeyObject; days: number; ca: boolean; san?: { dns: string[]; ip: string[] }; permit?: { dns: string[]; nets: [string, number][] }; serial?: Buffer }): Buffer {
  const now = Date.now();
  const exts = [
    ext("2.5.29.19", true, seq(...(o.ca ? [bool(true)] : []))),
    // The CA may vouch only for the box's own names and private addresses: a copy of its key can't impersonate any other site.
    ...(o.ca && o.permit
      ? [ext("2.5.29.30", true, seq(ctx(0, ...o.permit.dns.map((d) => seq(tlv(0x82, Buffer.from(d)))), ...o.permit.nets.map(([a, bitsN]) => seq(tlv(0x87, Buffer.concat([ipBytes(a), mask(bitsN)])))))))]
      : []),
    ext("2.5.29.15", true, tlv(0x03, Buffer.from(o.ca ? [1, 0x06] : [7, 0x80]))), // keyCertSign+cRLSign | digitalSignature
    ...(o.ca
      ? []
      : [
          ext("2.5.29.37", false, seq(oid("1.3.6.1.5.5.7.3.1"))), // serverAuth
          ext("2.5.29.17", false, seq(...o.san!.dns.map((d) => tlv(0x82, Buffer.from(d))), ...o.san!.ip.map((ip) => tlv(0x87, ipBytes(ip))))),
        ]),
  ];
  const tbs = seq(
    ctx(0, int(Buffer.from([2]))),
    int(o.serial ?? Buffer.concat([Buffer.from([1]), randomBytes(15)])),
    ECDSA_SHA256,
    name(o.issuer),
    seq(time(new Date(now - 3600_000)), time(new Date(now + o.days * 86400_000))),
    name(o.cn),
    Buffer.from(o.pub.export({ type: "spki", format: "der" })),
    ctx(3, seq(...exts)),
  );
  const sig = createSign("SHA256").update(tbs).sign(o.signer);
  return seq(tbs, ECDSA_SHA256, bits(sig));
}
const mask = (n: number) => Buffer.from([0, 1, 2, 3].map((i) => 256 - 2 ** (8 - Math.min(8, Math.max(0, n - i * 8))) & 255));
/** The addresses a local CA may name: loopback and the private ranges. */
export const PRIVATE_NETS: [string, number][] = [["127.0.0.0", 8], ["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16]];
const inNet = (ip: string, [base, bitsN]: [string, number]) => {
  const a = ipBytes(ip).readUInt32BE(0);
  const b = ipBytes(base).readUInt32BE(0);
  const m = bitsN === 0 ? 0 : (0xffffffff << (32 - bitsN)) >>> 0;
  return ((a & m) >>> 0) === ((b & m) >>> 0);
};
export const isPrivateIp = (ip: string) => !ip.includes(":") && PRIVATE_NETS.some((n) => inNet(ip, n));
const covers = (permitted: string[], d: string) => permitted.some((p) => d === p || d.endsWith("." + p));
function ipBytes(ip: string): Buffer {
  if (ip.includes(":")) throw new Error("IPv6 names are not supported");
  return Buffer.from(ip.split(".").map(Number));
}
export const pem = (der: Buffer, label: string) => `-----BEGIN ${label}-----\n${(der.toString("base64").match(/.{1,64}/g) ?? []).join("\n")}\n-----END ${label}-----\n`;

export type Tls = { cert: string; key: string; ca: string; names: string[]; /** true when the CA was made afresh, so phones must trust it again */ renewed: boolean };

const readNames = (path: string): string[] | undefined => {
  try {
    const v = JSON.parse(readFileSync(path, "utf8"));
    return Array.isArray(v) && v.every((x) => typeof x === "string") ? v : undefined;
  } catch {
    return undefined;
  }
};

/**
 * The CA (made once, kept) and a server certificate for exactly these names.
 * The CA is name-constrained to the box's names and the private address
 * ranges. A CA made before that, or one that doesn't cover a name asked for
 * now, is replaced, and `renewed` says so: phones trust the new one afresh.
 */
export function localTls(stateDir: string, hostnames: string[], ips: string[] = []): Tls {
  const dir = join(stateDir, "tls");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const f = (n: string) => join(dir, n);
  const dns = [...new Set(["localhost", ...hostnames.filter(Boolean)])].sort();
  const addrs = [...new Set(["127.0.0.1", ...ips.filter(isPrivateIp)])].sort();
  const names = [...dns, ...addrs];
  const permitted = readNames(f("ca.names"));
  let renewed = false;
  if (!existsSync(f("ca.key")) || !existsSync(f("ca.crt")) || !permitted || !dns.every((d) => covers(permitted, d))) {
    renewed = existsSync(f("ca.crt"));
    // Keep what an earlier CA was allowed to name, so a box that moves between names doesn't churn its CA each time.
    const allow = [...new Set([...(permitted ?? []), ...dns])].sort();
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const cn = `Museumwright local CA ${randomBytes(3).toString("hex")}`;
    writeFileSync(f("ca.key"), privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    writeFileSync(f("ca.crt"), pem(certificate({ cn, issuer: cn, pub: publicKey, signer: privateKey, days: 3650, ca: true, permit: { dns: allow, nets: PRIVATE_NETS } }), "CERTIFICATE"));
    writeFileSync(f("ca.names"), JSON.stringify(allow));
    rmSync(f("server.names"), { force: true }); // the old server certificate is no longer this CA's
  }
  const ca = readFileSync(f("ca.crt"), "utf8");
  const stamp = createHash("sha256").update(JSON.stringify(names)).digest("hex").slice(0, 12);
  const stamped = existsSync(f("server.names")) ? readFileSync(f("server.names"), "utf8") : undefined;
  if (!existsSync(f("server.crt")) || !existsSync(f("server.key")) || stamped !== stamp) {
    const caKey = createPrivateKey(readFileSync(f("ca.key")));
    const issuer = new X509Certificate(ca).subject.replace(/^CN=/, "");
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    writeFileSync(f("server.key"), privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    writeFileSync(f("server.crt"), pem(certificate({ cn: dns.find((d) => d !== "localhost") ?? "localhost", issuer, pub: publicKey, signer: caKey, days: 365, ca: false, san: { dns, ip: addrs } }), "CERTIFICATE"));
    writeFileSync(f("server.names"), stamp);
  }
  return { cert: readFileSync(f("server.crt"), "utf8"), key: readFileSync(f("server.key"), "utf8"), ca, names, renewed };
}

/** A certificate for any names, signed by this state's CA. For tests: it shows what the CA's constraints refuse. */
export function issueLeafForTest(stateDir: string, dns: string[], ips: string[] = []): { cert: string } {
  const f = (n: string) => join(stateDir, "tls", n);
  const caKey = createPrivateKey(readFileSync(f("ca.key")));
  const issuer = new X509Certificate(readFileSync(f("ca.crt"), "utf8")).subject.replace(/^CN=/, "");
  const { publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  return { cert: pem(certificate({ cn: dns[0] ?? "x", issuer, pub: publicKey, signer: caKey, days: 30, ca: false, san: { dns, ip: ips } }), "CERTIFICATE") };
}
