/**
 * Local HTTPS and phone pairing: a certificate authority this box makes, a
 * five-minute single-use pairing window, a list of paired phones, and a
 * revocation that also changes the key. MW_SHOTS=<folder> keeps screenshots.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { request } from "node:https";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { pairPhone } from "./admin/authenticator.ts";
import { Pairing } from "../src/serve/devices.ts";
import { createMuseumServer } from "../src/serve/server.ts";
import { localTls } from "../src/serve/tls.ts";
import { keyOpensVault, readAudit, unlockOwner, unlockRecovery } from "../src/vault.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";

describe("the local certificate authority", () => {
  it("(1) issues a certificate that openssl and a TLS client both accept, for the names asked", async () => {
    const state = tmp("tls-state");
    const t = localTls(state, ["box.local"], ["192.168.1.5"]);
    const files = tmp("tls-files");
    writeFileSync(join(files, "ca.pem"), t.ca);
    writeFileSync(join(files, "s.pem"), t.cert);
    execFileSync("openssl", ["verify", "-CAfile", join(files, "ca.pem"), "-verify_hostname", "box.local", join(files, "s.pem")]);
    execFileSync("openssl", ["verify", "-CAfile", join(files, "ca.pem"), "-verify_ip", "192.168.1.5", join(files, "s.pem")]);
    assert.throws(() => execFileSync("openssl", ["verify", "-CAfile", join(files, "ca.pem"), "-verify_hostname", "evil.example", join(files, "s.pem")], { stdio: "pipe" }));
    // the CA is kept, the leaf reissued only when the names change
    assert.equal(localTls(state, ["box.local"], ["192.168.1.5"]).cert, t.cert);
    const moved = localTls(state, ["box.local"], ["192.168.1.5", "10.0.0.9"]); // a new private address: same CA, new leaf
    assert.notEqual(moved.cert, t.cert);
    assert.equal(moved.ca, t.ca);
    assert.equal(moved.renewed, false);
    const other = localTls(state, ["box.local", "mill.local"], ["192.168.1.5"]); // a name the CA was never allowed: a new CA, said plainly
    assert.notEqual(other.cert, t.cert);
    assert.notEqual(other.ca, t.ca);
    assert.equal(other.renewed, true);
    assert.equal((await import("node:fs")).statSync(join(state, "tls/ca.key")).mode & 0o077, 0, "the CA key is private to its owner");

    const { server } = createMuseumServer({ museum: freshMuseum("tls-box"), state, quiet: true, tls: t });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const port = (server.address() as { port: number }).port;
    const get = (path: string, ca?: string) =>
      new Promise<{ status: number; body: string }>((ok, fail) => {
        const r = request({ host: "127.0.0.1", servername: "localhost", port, path, ca }, (res) => {
          let body = "";
          res.on("data", (d) => (body += d));
          res.on("end", () => ok({ status: res.statusCode!, body }));
        });
        r.on("error", fail);
        r.end();
      });
    try {
      const got = await get("/desk/ca.crt", t.ca);
      assert.equal(got.status, 200);
      assert.equal(got.body, t.ca, "the CA certificate is public, the key is not");
      await assert.rejects(get("/desk/ca.crt"), /self.signed|unable to verify|certificate/i, "without the CA, a client refuses");
      assert.doesNotMatch((await get("/desk/ca.crt", t.ca)).body, /PRIVATE KEY/);
    } finally {
      server.close();
    }
  });
});

describe("the pairing window", () => {
  it("(2) works once, in time, and three wrong codes close it", () => {
    let now = 1_000_000;
    const p = new Pairing(() => now);
    const w = p.start("Owner", "tok");
    assert.equal(p.claim("AAAA-AAAA"), undefined);
    assert.equal(p.claim(w.code.toLowerCase())?.opener, "Owner");
    assert.equal(p.claim(w.code), undefined, "single use");
    const w2 = p.start("Owner", "tok");
    now += 5 * 60_000 + 1;
    assert.equal(p.claim(w2.code), undefined, "five minutes, then closed");
    const w3 = p.start("Owner", "tok");
    p.claim("WRONG-1");
    p.claim("WRONG-2");
    p.claim("WRONG-3");
    assert.equal(p.claim(w3.code), undefined, "three wrong tries close the window");
    assert.equal(p.isOpen, false);
  });
});

describe("pairing, the device list and revocation, on the box", () => {
  let dir: string;
  let b: Box;
  let owner: ReturnType<typeof client>;
  let recovery = "";
  let named = "";
  before(async () => {
    dir = freshMuseum("pair");
    b = await box(dir, tmp("pair-state"));
    named = b.url.replace("127.0.0.1", "localhost");
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: "owner passcode ok", name: "Owner" });
    recovery = (await owner.req("vault-init", { passcode: "owner passcode ok" })).body.recovery;
  });
  after(() => b.server.close());

  it("(3) the owner opens a window; a phone with no sign-in claims it once; the device is listed; the audit holds no code", async () => {
    const w = (await owner.req("pair-open", {})).body;
    assert.match(w.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const phone = client(named);
    assert.equal((await phone.req("pair-claim", { code: "ZZZZ-ZZZZ", name: "Pixel" })).status, 403);
    const ok = await pairPhone(phone, named, w.code, "Pixel");
    assert.equal(ok.status, 200);
    assert.equal((await phone.req("pair-claim", { code: w.code, name: "Again" })).status, 403, "the code is spent");
    const list = (await owner.req("devices")).body;
    assert.deepEqual(list.devices.map((d: { name: string }) => d.name), ["Pixel"]);
    const log = readFileSync(join(dir, "private/audit.log"), "utf8");
    assert.match(log, /device-paired/);
    assert.ok(!log.includes(w.code) && !readFileSync(join(b.state, "desk.json"), "utf8").includes(w.code), "the code is kept nowhere");
    assert.equal(readAudit(dir).intact, true);
  });

  it("(4) only the owner pairs or lists phones", async () => {
    await owner.req("tier-set", { tier: "family", passcode: "family passcode ok" });
    await owner.req("tier-set", { tier: "operator", passcode: "operator passcode ok" });
    for (const [tierName, pass] of [["family", "family passcode ok"], ["operator", "operator passcode ok"]]) {
      const c = client(b.url);
      assert.equal((await c.req("login", { passcode: pass, name: tierName })).status, 200);
      assert.equal((await c.req("pair-open", {})).status, 403, `${tierName} pair-open`);
      assert.equal((await c.req("devices")).status, 403, `${tierName} devices`);
      assert.equal((await c.req("device-revoke", { id: "x", passcode: pass })).status, 403, `${tierName} revoke`);
    }
  });

  it("(5) revoking removes the phone and changes the key: the old key opens nothing, passcode and recovery still sign in, the audit says so", async () => {
    const id = (await owner.req("devices")).body.devices[0].id;
    const oldKey = unlockOwner(dir, "owner passcode ok");
    assert.equal(keyOpensVault(dir, oldKey), true);
    assert.equal((await owner.req("device-revoke", { id, passcode: "wrong" })).status, 403);
    assert.equal((await owner.req("devices")).body.devices.length, 1, "a wrong passcode revokes nothing");
    assert.equal((await owner.req("device-revoke", { id, passcode: "owner passcode ok" })).status, 200);
    assert.deepEqual((await owner.req("devices")).body.devices, []);
    assert.equal(keyOpensVault(dir, oldKey), false, "a key the phone might hold is now stale");
    const fresh = client(b.url);
    assert.equal((await fresh.req("login", { passcode: "owner passcode ok", name: "Owner" })).status, 200);
    assert.equal(keyOpensVault(dir, unlockRecovery(dir, recovery)), true);
    const log = readFileSync(join(dir, "private/audit.log"), "utf8");
    assert.match(log, /device-revoked/);
    assert.match(log, /key-rotated|device-revoked/);
    assert.doesNotMatch(log, /Pixel|passcode ok/);
    assert.equal((await owner.req("device-revoke", { id, passcode: "owner passcode ok" })).status, 404);
  });
});
