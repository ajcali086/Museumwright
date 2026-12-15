/** Oversight notes, each pinned by a test: the CA's name constraints, the TLS folder's missing files, and codes free of modulo bias. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { CODE_ALPHABET, randomCode } from "../src/codes.ts";
import { issueLeafForTest, isPrivateIp, localTls, pem } from "../src/serve/tls.ts";
import { box, client } from "./admin/box.ts";
import { Ration } from "../src/serve/devices.ts";
import { freshMuseum, tmp } from "./helpers.ts";

describe("the local CA only vouches for this box's own names", () => {
  const verify = (ca: string, cert: string, ...more: string[]) => {
    const d = tmp("ca-verify");
    writeFileSync(join(d, "ca.pem"), ca);
    writeFileSync(join(d, "c.pem"), cert);
    return spawnSync("openssl", ["verify", "-CAfile", join(d, "ca.pem"), ...more, join(d, "c.pem")], { encoding: "utf8" });
  };
  it("a certificate it signs for the box's name and private address verifies; one for another name or a public address is refused", () => {
    const state = tmp("ca-state");
    const t = localTls(state, ["box.local"], ["192.168.1.5"]);
    assert.equal(verify(t.ca, t.cert).status, 0);
    assert.equal(verify(t.ca, issueLeafForTest(state, ["box.local"], ["192.168.1.5"]).cert).status, 0, "its own names, however issued");
    assert.equal(verify(t.ca, issueLeafForTest(state, ["evil.example"]).cert).status !== 0, true, "another name");
    assert.equal(verify(t.ca, issueLeafForTest(state, ["bank.com", "box.local"]).cert).status !== 0, true, "another name beside its own");
    assert.equal(verify(t.ca, issueLeafForTest(state, ["box.local"], ["8.8.8.8"]).cert).status !== 0, true, "a public address");
    assert.equal(verify(t.ca, issueLeafForTest(state, ["sub.box.local"]).cert).status, 0, "a name under the box's own");
    assert.match(execFileSync("openssl", ["x509", "-noout", "-text"], { input: t.ca, encoding: "utf8" }), /Name Constraints: critical/);
  });
  it("public addresses are never named in the box's own certificate", () => {
    assert.deepEqual([isPrivateIp("192.168.1.5"), isPrivateIp("10.2.3.4"), isPrivateIp("172.16.9.9"), isPrivateIp("172.32.0.1"), isPrivateIp("8.8.8.8"), isPrivateIp("127.0.0.1")], [true, true, true, false, false, true]);
    const t = localTls(tmp("ca-pub"), ["box.local"], ["8.8.8.8", "192.168.1.5"]);
    assert.ok(!t.names.includes("8.8.8.8") && t.names.includes("192.168.1.5"));
  });
  it("a CA made before the constraints existed is replaced, and the box says so", () => {
    const state = tmp("ca-old");
    const first = localTls(state, ["box.local"]);
    rmSync(join(state, "tls/ca.names")); // what an earlier version left: no record of what the CA may name
    const next = localTls(state, ["box.local"]);
    assert.equal(next.renewed, true);
    assert.notEqual(next.ca, first.ca);
    assert.equal(verify(next.ca, next.cert).status, 0);
    assert.equal(localTls(state, ["box.local"]).renewed, false, "and only once");
  });
});

describe("the TLS folder", () => {
  it("regenerates when server.names or server.key is missing, and never throws", () => {
    const state = tmp("tls-missing");
    const a = localTls(state, ["box.local"]);
    rmSync(join(state, "tls/server.names"));
    const b = localTls(state, ["box.local"]);
    assert.equal(b.ca, a.ca, "the CA is kept");
    assert.ok(b.cert && b.key);
    rmSync(join(state, "tls/server.key"));
    const c = localTls(state, ["box.local"]);
    assert.notEqual(c.key, b.key, "a missing key is made again, with its certificate");
    rmSync(join(state, "tls/server.names"));
    rmSync(join(state, "tls/server.key"));
    rmSync(join(state, "tls/server.crt"));
    assert.ok(localTls(state, ["box.local"]).cert);
  });
});

describe("codes are drawn without modulo bias", () => {
  it("every byte below 248 maps evenly: 0..255 once each gives each of the 31 characters exactly 8 times, and 248..255 are discarded", () => {
    const all = Uint8Array.from({ length: 256 }, (_, i) => i);
    const out = randomCode(31 * 8, CODE_ALPHABET, () => all);
    assert.equal(out.length, 248);
    const counts = new Map<string, number>();
    for (const ch of out) counts.set(ch, (counts.get(ch) ?? 0) + 1);
    assert.equal(counts.size, 31);
    assert.ok([...counts.values()].every((n) => n === 8));
  });
  it("a stream that is all rejected bytes asks for more, and the code is still the right length", () => {
    let calls = 0;
    const out = randomCode(8, CODE_ALPHABET, (k) => (++calls < 3 ? new Uint8Array(k).fill(255) : new Uint8Array(k).fill(0)));
    assert.equal(out, "AAAAAAAA");
    assert.ok(calls >= 3);
  });
  it("the real source gives the right length, from the alphabet only", () => {
    for (const n of [8, 16, 24]) assert.match(randomCode(n), new RegExp(`^[${CODE_ALPHABET}]{${n}}$`));
  });
});

describe("PEM text", () => {
  it("has no blank line when the base64 is an exact multiple of 64 characters (a 48-, 96- or 478-byte certificate)", () => {
    for (const n of [48, 96, 144, 478]) {
      const text = pem(Buffer.alloc(n, 7), "CERTIFICATE");
      assert.ok(!text.includes("\n\n"), `${n} bytes`);
      assert.ok(text.endsWith("-----END CERTIFICATE-----\n"));
    }
  });
});

describe("sign-in challenges are rationed per client, with a box-wide ceiling", () => {
  it("one client using up its share does not block another; the box-wide ceiling still caps the total", () => {
    let t = 0;
    const r = new Ration(20, 100, 60_000, () => t);
    for (let i = 0; i < 20; i++) assert.equal(r.take("a"), true);
    assert.equal(r.take("a"), false, "a is out of its twenty");
    assert.equal(r.take("b"), true, "b is untouched");
    for (let c = 0; c < 4; c++) for (let i = 0; i < 20; i++) r.take(`c${c}`); // 20 + 1 + 80 = 101 asked
    assert.equal(r.take("late"), false, "a hundred in the minute, whoever asks");
    t += 61_000;
    assert.equal(r.take("a"), true, "the window passes");
  });
  it("at the desk: the sixth client is served while the first is refused, and many clients together hit the ceiling", async () => {
    const b = await box(freshMuseum("ration"), tmp("ration-state"), { publicUrl: "http://mill.example:8443", clientOf: (req) => String(req.headers["x-test-client"] ?? "x") });
    try {
      const c = client(b.url);
      const ask = (who: string) => c.req("passkey-begin", {}, { "x-test-client": who }).then((r) => r.status);
      for (let i = 0; i < 20; i++) assert.equal(await ask("one"), 200);
      assert.equal(await ask("one"), 429);
      assert.equal(await ask("two"), 200, "another client is not blocked");
      let ok = 0;
      for (let k = 0; k < 10; k++) for (let i = 0; i < 20; i++) if ((await ask(`client-${k}`)) === 200) ok++;
      assert.ok(ok <= 100 - 21, `the box-wide ceiling caps total challenges (${ok} more were made)`);
      assert.equal(await ask("fresh"), 429, "and a new client meets the ceiling");
    } finally {
      b.server.close();
    }
  });
});
