/**
 * Regression tests for the pairing window and passkey endpoints: the window
 * belongs to the session that opened it, the vault key is released only after
 * a passkey is registered, the site name comes from the box's public address,
 * and sign-in challenges are capped and rationed.
 */
import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { pairPhone, passkey } from "./admin/authenticator.ts";
import { createMuseumServer } from "../src/serve/server.ts";
import { Challenges } from "../src/serve/webauthn.ts";
import { keyOpensVault, unlockOwner } from "../src/vault.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";

async function desk(idleMs?: number) {
  const dir = freshMuseum("hard");
  const b = await box(dir, tmp("hard-state"), { idleMs });
  const owner = client(b.url);
  await owner.req("setup", { code: b.setupCode, passcode: "owner passcode ok", name: "Owner" });
  await owner.req("vault-init", { passcode: "owner passcode ok" });
  return { dir, b, owner, named: b.url.replace("127.0.0.1", "localhost") };
}
const devices = (dir: string, state: string) => (existsSync(join(state, "desk.json")) ? (JSON.parse(readFileSync(join(state, "desk.json"), "utf8")).devices ?? []) : []);

describe("the pairing window belongs to the session that opened it", () => {
  let d: Awaited<ReturnType<typeof desk>>;
  before(async () => (d = await desk()));
  after(() => d.b.server.close());

  const spent = async (end: (o: ReturnType<typeof client>) => Promise<unknown>) => {
    const o = client(d.b.url);
    await o.req("login", { passcode: "owner passcode ok", name: "Owner" });
    const w = (await o.req("pair-open", {})).body;
    await end(o);
    const phone = client(d.named);
    return phone.req("pair-claim", { code: w.code, name: "Late" });
  };

  it("(1) lock, sign-out: the code no longer claims anything, and no key comes back", async () => {
    for (const end of [(o: ReturnType<typeof client>) => o.req("lock", {}), (o: ReturnType<typeof client>) => o.req("logout", {})]) {
      const r = await spent(end);
      assert.equal(r.status, 403);
      assert.equal(r.body.key, undefined);
    }
    assert.deepEqual(devices(d.dir, d.b.state), []);
  });

  it("(2) a claim never carries the vault key; registration does, and only then", async () => {
    const w = (await d.owner.req("pair-open", {})).body;
    const phone = client(d.named);
    const claim = await phone.req("pair-claim", { code: w.code, name: "Pixel" });
    assert.equal(claim.status, 200);
    assert.equal(claim.body.key, undefined, "no key before a passkey exists");
    assert.deepEqual(devices(d.dir, d.b.state), []);
    const bad = await phone.req("pair-register", { ticket: claim.body.ticket, credential: { clientDataJSON: "x", attestationObject: "y" } });
    assert.ok(bad.status >= 400 && bad.body.key === undefined, "a bad registration gets nothing");
    const w2 = (await d.owner.req("pair-open", {})).body;
    const ok = await pairPhone(client(d.named), d.named, w2.code, "Pixel");
    assert.equal(keyOpensVault(d.dir, Buffer.from(ok.vaultKey!, "base64")), true);
  });

  it("(3) locked between claim and registration: no device, no key", async () => {
    const o = client(d.b.url);
    await o.req("login", { passcode: "owner passcode ok", name: "Owner" });
    const w = (await o.req("pair-open", {})).body;
    const phone = client(d.named);
    const claim = (await phone.req("pair-claim", { code: w.code, name: "Slow" })).body;
    await o.req("lock", {});
    const before = devices(d.dir, d.b.state).length;
    const k = passkey();
    const r = await phone.req("pair-register", { ticket: claim.ticket, credential: k.create({ challenge: claim.challenge, origin: new URL(d.named).origin, rpId: claim.rp.id }) });
    assert.equal(r.status, 403);
    assert.equal(r.body.key, undefined);
    assert.equal(devices(d.dir, d.b.state).length, before);
  });

  it("(4) key rotation and revoking close the window", async () => {
    const w = (await d.owner.req("pair-open", {})).body;
    assert.equal((await d.owner.req("vault-rotate", { passcode: "owner passcode ok" })).status, 200);
    assert.equal((await client(d.named).req("pair-claim", { code: w.code, name: "Old" })).status, 403);
    const w2 = (await d.owner.req("pair-open", {})).body;
    const id = devices(d.dir, d.b.state)[0].id;
    assert.equal((await d.owner.req("device-revoke", { id, passcode: "owner passcode ok" })).status, 200);
    assert.equal((await client(d.named).req("pair-claim", { code: w2.code, name: "Old" })).status, 403);
    assert.equal(keyOpensVault(d.dir, unlockOwner(d.dir, "owner passcode ok")), true);
  });
});

describe("idle lock", () => {
  it("(5) a window left open when the desk idles shut is dead", async () => {
    const d = await desk(150);
    try {
      const w = (await d.owner.req("pair-open", {})).body;
      await new Promise((r) => setTimeout(r, 300));
      const r = await client(d.named).req("pair-claim", { code: w.code, name: "Late" });
      assert.equal(r.status, 403);
      assert.equal(r.body.key, undefined);
    } finally {
      d.b.server.close();
    }
  });
});

describe("site name, challenges", () => {
  it("(6) with a public address, the site name and origin come from it, not from Host", async () => {
    const dir = freshMuseum("hard-pub");
    const state = tmp("hard-pub-state");
    const { server, desk: dk } = createMuseumServer({ museum: dir, state, quiet: true, publicUrl: "http://mill.example:8443" });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const url = `http://localhost:${(server.address() as { port: number }).port}`;
    try {
      const o = client(url);
      await o.req("setup", { code: dk.setupCode, passcode: "owner passcode ok", name: "Owner" });
      await o.req("vault-init", { passcode: "owner passcode ok" });
      const w = (await o.req("pair-open", {})).body;
      const phone = client(url);
      const claim = (await phone.req("pair-claim", { code: w.code, name: "Pixel" })).body;
      assert.equal(claim.rp.id, "mill.example", "the name a passkey is tied to is the public one");
      const k = passkey();
      // what a request with a forged Host would produce: an origin from Host, not from the public address
      const forged = await phone.req("pair-register", { ticket: claim.ticket, credential: k.create({ challenge: claim.challenge, origin: new URL(url).origin, rpId: "localhost" }) });
      assert.equal(forged.status, 403);
      const w2 = (await o.req("pair-open", {})).body;
      const c2 = (await phone.req("pair-claim", { code: w2.code, name: "Pixel" })).body;
      const good = await phone.req("pair-register", { ticket: c2.ticket, credential: k.create({ challenge: c2.challenge, origin: "http://mill.example:8443", rpId: "mill.example" }) });
      assert.equal(good.status, 200);
    } finally {
      server.close();
    }
  });

  it("(7) passkey-begin lists no credentials, is rationed, and outstanding challenges are capped", async () => {
    const d = await desk();
    try {
      await pairPhone(client(d.named), d.named, (await d.owner.req("pair-open", {})).body.code, "Pixel");
      const phone = client(d.named);
      const first = (await phone.req("passkey-begin", {})).body;
      assert.equal(first.credentials, undefined, "no list of passkeys to anyone who asks");
      let limited = 0;
      for (let i = 0; i < 40; i++) if ((await phone.req("passkey-begin", {})).status === 429) limited++;
      assert.ok(limited > 0, "asking for challenges in bulk is refused");
    } finally {
      d.b.server.close();
    }
    const c = new Challenges();
    const first = c.make();
    for (let i = 0; i < Challenges.CAP + 50; i++) c.make();
    assert.ok(c.size <= Challenges.CAP, "memory is bounded");
    assert.equal(c.spend(first), false, "the oldest went first");
  });
});
