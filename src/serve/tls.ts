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
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

function certificate(o: { cn: string; issuer: string; pub: KeyObject; signer: KeyObject; days: number; ca: boolean; san?: { dns: string[]; ip: string[] }; serial?: Buffer }): Buffer {
  const now = Date.now();
  const exts = [
    ext("2.5.29.19", true, seq(...(o.ca ? [bool(true)] : []))),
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
function ipBytes(ip: string): Buffer {
  if (ip.includes(":")) throw new Error("IPv6 names are not supported");
  return Buffer.from(ip.split(".").map(Number));
}
const pem = (der: Buffer, label: string) => `-----BEGIN ${label}-----\n${der.toString("base64").replace(/(.{64})/g, "$1\n")}\n-----END ${label}-----\n`;

export type Tls = { cert: string; key: string; ca: string; names: string[] };

/** The CA (made once, kept) and a server certificate for exactly these names. */
export function localTls(stateDir: string, hostnames: string[], ips: string[] = []): Tls {
  const dir = join(stateDir, "tls");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const f = (n: string) => join(dir, n);
  if (!existsSync(f("ca.key")) || !existsSync(f("ca.crt"))) {
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const cn = `Museumwright local CA ${randomBytes(3).toString("hex")}`;
    writeFileSync(f("ca.key"), privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    writeFileSync(f("ca.crt"), pem(certificate({ cn, issuer: cn, pub: publicKey, signer: privateKey, days: 3650, ca: true }), "CERTIFICATE"));
  }
  const ca = readFileSync(f("ca.crt"), "utf8");
  const dns = [...new Set(["localhost", ...hostnames.filter(Boolean)])].sort();
  const addrs = [...new Set(["127.0.0.1", ...ips])].sort();
  const names = [...dns, ...addrs];
  const stamp = createHash("sha256").update(JSON.stringify(names)).digest("hex").slice(0, 12);
  if (!existsSync(f("server.crt")) || readFileSync(f("server.names"), "utf8") !== stamp) {
    const caKey = createPrivateKey(readFileSync(f("ca.key")));
    const issuer = new X509Certificate(ca).subject.replace(/^CN=/, "");
    const { publicKey, privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    writeFileSync(f("server.key"), privateKey.export({ type: "pkcs8", format: "pem" }), { mode: 0o600 });
    writeFileSync(f("server.crt"), pem(certificate({ cn: dns.find((d) => d !== "localhost") ?? "localhost", issuer, pub: publicKey, signer: caKey, days: 365, ca: false, san: { dns, ip: addrs } }), "CERTIFICATE"));
    writeFileSync(f("server.names"), stamp);
  }
  return { cert: readFileSync(f("server.crt"), "utf8"), key: readFileSync(f("server.key"), "utf8"), ca, names };
}
