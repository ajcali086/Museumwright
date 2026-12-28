/**
 * The hardening slice: photographs sealed at rest, opened only by the vault
 * key, migrated in place when an older version left them in the clear; and
 * a passcode change that can't strand the owner.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box, handleIn } from "./admin/box.ts";
import { Desk } from "../src/serve/auth.ts";
import { createVault, isSealed, migrateMedia, openMedia, sealMedia, unlockOwner, unlockRecovery, VaultError } from "../src/vault.ts";
import { freshMuseum, tmp, claimedIds } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const fx = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/angie/${n}`, import.meta.url)));
const walk = (d: string): string[] => (existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)])) : []);
/** A run of the photograph's own bytes from its middle: if it appears anywhere, the photograph does. */
const marker = (b: Uint8Array) => Buffer.from(b.subarray(Math.floor(b.length / 2), Math.floor(b.length / 2) + 64));
const FRONT = fx("plate-01.jpg");
const BACK = fx("plate-02.jpg");
const plaintextUnder = (root: string, ...needles: Buffer[]) => walk(root).filter((f) => needles.some((n) => readFileSync(f).includes(n)));

function collector(name: string) {
  const dir = freshMuseum(name);
  mkdirSync(join(dir, "packs"), { recursive: true });
  copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
  const f = join(dir, "src/model/museum.json");
  writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_policy: "strip" }, null, 2) + "\n");
  const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
  g("init", "-q");
  g("add", "-A");
  g("commit", "-qm", "a collector museum");
  return dir;
}

describe("photographs are sealed at rest", () => {
  let ITEM = ""; // the first item: its ID random (Shuck, 2026-12-21), so read from the claims
  let dir: string;
  let b: Box;
  let c: ReturnType<typeof client>;
  let recovery = "";
  const needles = [marker(FRONT), marker(BACK)];
  const take = async (name: string, bytes: Uint8Array, extra: Record<string, unknown> = {}) => {
    const intake = Array.from({ length: 12 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
    assert.equal((await c.upload(intake, name, bytes)).status, 200);
    return c.req("ingest", { intake, ...extra });
  };

  before(async () => {
    dir = collector("sealed");
    b = await box(dir, tmp("sealed-state"));
    c = client(b.url);
    recovery = (await c.req("setup", { code: b.setupCode, passcode: "owner passcode ok", name: "Owner" })).body.recovery;
  });
  after(() => b.server.close());

  it("(1) no plaintext photograph under private/ after upload, attach, show, hide, backup or restore", async () => {
    assert.equal((await take("front.jpg", FRONT)).body.ok, true);
    ITEM = claimedIds(dir)[0];
    assert.deepEqual(plaintextUnder(join(dir, "private"), ...needles), [], "after upload");
    assert.equal((await take("back.jpg", BACK, { attach: ITEM })).body.ok, true);
    assert.deepEqual(plaintextUnder(join(dir, "private"), ...needles), [], "after attach");
    for (const f of walk(join(dir, "private/media"))) assert.ok(isSealed(readFileSync(f)), `${f} isn't sealed`);

    assert.equal((await c.req("visibility", { id: ITEM, visibility: "public" })).status, 200);
    assert.deepEqual(plaintextUnder(join(dir, "private"), ...needles), [], "after show");
    assert.equal(readdirSync(join(dir, "media/uploads")).filter((f) => f !== ".gitkeep").length, 2, "the stripped public copies exist");
    assert.equal((await c.req("visibility", { id: ITEM, visibility: "private" })).status, 200);
    assert.deepEqual(plaintextUnder(join(dir, "private"), ...needles), [], "after hide");
    assert.equal(readdirSync(join(dir, "media/uploads")).filter((f) => f !== ".gitkeep").length, 0, "hidden, the public copies are gone");

    const backup = Buffer.from((await c.req("backup")).body as ArrayBuffer);
    for (const n of needles) assert.ok(!backup.includes(n), "the backup holds a photograph in the clear");
    const fresh = join(tmp("sealed-fresh"), "m");
    execFileSync("git", ["clone", "-q", dir, fresh]);
    const file = join(tmp("sealed-bk"), "b.mwbackup");
    writeFileSync(file, backup);
    const { restoreBackup } = await import("../src/vault.ts");
    restoreBackup(backup, fresh, { passcode: "owner passcode ok" });
    assert.deepEqual(plaintextUnder(join(fresh, "private"), ...needles), [], "after restore");

    // (5) and the restored, sealed photographs open in the fresh clone, byte for byte.
    const b2 = await box(fresh, tmp("sealed-fresh-state"));
    try {
      const x = client(b2.url);
      await x.req("setup", { code: b2.setupCode, passcode: "owner passcode ok", name: "Owner" });
      const got = await x.req(`media?path=private/media/${ITEM}.jpg`);
      assert.equal(got.status, 200);
      assert.ok(Buffer.from(got.body as ArrayBuffer).equals(Buffer.from(FRONT)), "the restored photograph is the original, whole");
    } finally {
      b2.server.close();
    }
  });

  it("(2) photographs open only with the vault key: no session, no key, no photo; wrong or expired gets nothing", async () => {
    const ok = await c.req(`media?path=private/media/${ITEM}.jpg`);
    assert.equal(ok.status, 200);
    assert.ok(Buffer.from(ok.body as ArrayBuffer).equals(Buffer.from(FRONT)));
    assert.equal((await client(b.url).req(`media?path=private/media/${ITEM}.jpg`)).status, 401);
    const bad = client(b.url);
    assert.equal((await bad.req("login", { passcode: "owner passcode wrong", name: "x" })).status, 403);
    assert.equal((await bad.req(`media?path=private/media/${ITEM}.jpg`)).status, 401);

    await c.req("tier-set", { tier: "operator", passcode: "operator passcode ok" });
    const op = client(b.url);
    assert.equal((await op.req("login", { passcode: "operator passcode ok", name: "Op" })).status, 200);
    assert.equal((await op.req(`media?path=private/media/${ITEM}.jpg`)).status, 404, "a private item's photograph is as missing to the operator until the owner allows it");
    // Away from the laptop, IDs go out as handles (Shuck, 2026-12-21): the item is looked for under the one the operator would be sent.
    const H = await handleIn(b, ITEM);
    assert.equal(((await op.req("state")).body.records as { id: string }[]).some((r) => r.id === H || r.id === ITEM), false, "by default the operator doesn't see the owner's private items at all");
    assert.equal((await c.req("register-private-share", { tier: "operator", on: true, passcode: "owner passcode ok" })).status, 200);
    assert.equal((await op.req(`media?path=private/media/${ITEM}.jpg`)).status, 423, "once allowed, the operator still has no key, so no photograph");
    const st = (await op.req("state")).body;
    const item = st.records.find((r: { id: string }) => r.id === H);
    assert.deepEqual(item.media, [], "no thumbnail address for a session without the key");
    assert.equal(JSON.stringify(st).includes("TOPPS"), false, "nor the words read off the photograph");
    assert.equal((item.passages ?? []).some((p: { machine_read?: boolean }) => p.machine_read), false);
  });

  it("(2) an idle desk locks: nothing opens after, and a tampered photograph is refused, not shown", async () => {
    const b3 = await box(dir, tmp("sealed-idle"), { idleMs: 150 });
    try {
      const x = client(b3.url);
      await x.req("setup", { code: b3.setupCode, passcode: "other passcode ok", name: "I" });
      assert.equal((await x.req("login", { passcode: "other passcode ok", name: "I" })).status, 200);
      await new Promise((r) => setTimeout(r, 300));
      assert.equal((await x.req(`media?path=private/media/${ITEM}.jpg`)).status, 401);
    } finally {
      b3.server.close();
    }
    const f = join(dir, `private/media/${ITEM}.jpg`);
    const good = readFileSync(f);
    const hurt = Buffer.from(good);
    hurt[hurt.length - 5] ^= 1;
    writeFileSync(f, hurt);
    assert.equal((await c.req(`media?path=private/media/${ITEM}.jpg`)).status, 422);
    writeFileSync(f, good);
  });

  it("(3) an older version's plaintext photographs are sealed in place on unlock", async () => {
    const f = join(dir, `private/media/${ITEM}.jpg`);
    writeFileSync(f, FRONT); // as an older version left it
    assert.equal(isSealed(readFileSync(f)), false);
    const again = client(b.url);
    assert.equal((await again.req("login", { passcode: "owner passcode ok", name: "Owner" })).status, 200);
    assert.equal(isSealed(readFileSync(f)), true, "sealed at sign-in");
    assert.ok(Buffer.from((await again.req(`media?path=private/media/${ITEM}.jpg`)).body as ArrayBuffer).equals(Buffer.from(FRONT)), "and still the same photograph");
    assert.deepEqual(plaintextUnder(join(dir, "private"), ...needles), []);
  });

  it("(6) the desk's own passcode change: wrong current is refused; success re-wraps, old stops, new opens photographs, other ways in and the recovery code are untouched, and it is audited", async () => {
    assert.equal((await c.req("passcode-change", { current: "not my passcode", next: "a brand new one" })).status, 403);
    assert.equal((await c.req("passcode-change", { current: "owner passcode ok", next: "short" })).status, 400);
    assert.equal((await c.req("passcode-change", { current: "owner passcode ok", next: "a brand new one" })).status, 200);
    assert.equal((await client(b.url).req("login", { passcode: "owner passcode ok", name: "x" })).status, 403, "the old passcode stops");
    const x = client(b.url);
    assert.equal((await x.req("login", { passcode: "a brand new one", name: "Owner" })).status, 200);
    assert.equal((await x.req(`media?path=private/media/${ITEM}.jpg`)).status, 200, "the new passcode opens the photographs");
    assert.equal((await client(b.url).req("login", { passcode: "operator passcode ok", name: "Op" })).status, 200, "other ways in are untouched");
    const code = unlockRecovery(dir, recovery);
    assert.ok(code.equals(unlockOwner(dir, "a brand new one")), "the recovery code opens the same vault");
    const log = readFileSync(join(dir, "private/audit.log"), "utf8");
    assert.ok(log.includes("passcode-changed"));
    assert.ok(!log.includes("a brand new one") && !log.includes("owner passcode ok"));
    await c.req("passcode-change", { current: "a brand new one", next: "owner passcode ok" }); // c's session carries on regardless
    assert.equal((await x.req("passcode-change", { current: "owner passcode ok", next: "owner passcode ok" })).status >= 400, true);
  });

  it("(7) adding a phone-sized photograph is not slowed by sealing", async () => {
    const big = Buffer.concat([Buffer.from(FRONT), Buffer.alloc(4 * 1024 * 1024, 7)]);
    const t0 = performance.now();
    const r = await take("big.jpg", big);
    const took = performance.now() - t0;
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    assert.ok(took < 3000, `a 4 MB photograph took ${Math.round(took)} ms from upload to a saved draft`);
    const key = unlockOwner(dir, "owner passcode ok");
    const t1 = performance.now();
    const sealed = sealMedia(dir, big);
    assert.ok(performance.now() - t1 < 250, "sealing 4 MB takes a fraction of a second");
    assert.ok(openMedia(dir, key, sealed).equals(big));
  });
});

describe("sealing and migration, unit", () => {
  it("(3) an interrupted migration loses no photograph, and a second run finishes it, and a third does nothing", () => {
    const dir = tmp("migrate");
    const { key } = createVault(dir, "correct horse battery");
    mkdirSync(join(dir, "private/media"), { recursive: true });
    const photos = new Map([["r-0001.jpg", Buffer.from(FRONT)], ["r-0002.jpg", Buffer.from(BACK)], ["r-0003.jpg", Buffer.from("third photograph bytes")]]);
    for (const [n, bytes] of photos) writeFileSync(join(dir, "private/media", n), bytes);
    writeFileSync(join(dir, "private/media/r-0009.jpg.99.tmp"), "a half-written leftover");
    assert.throws(() => migrateMedia(dir, key, { stopAfter: 1 }), VaultError);
    const states = [...photos.keys()].map((n) => isSealed(readFileSync(join(dir, "private/media", n))));
    assert.equal(states.filter(Boolean).length, 1, "one sealed before the interruption");
    for (const [n, bytes] of photos) {
      const now = readFileSync(join(dir, "private/media", n));
      assert.ok(isSealed(now) ? openMedia(dir, key, now).equals(bytes) : now.equals(bytes), `${n} is whole mid-migration`);
    }
    assert.equal(migrateMedia(dir, key), 2, "the rest");
    assert.equal(migrateMedia(dir, key), 0, "idempotent");
    assert.equal(existsSync(join(dir, "private/media/r-0009.jpg.99.tmp")), false, "the leftover is cleared");
    for (const [n, bytes] of photos) assert.ok(openMedia(dir, key, readFileSync(join(dir, "private/media", n))).equals(bytes));
  });

  it("a photograph opens with the vault key only: another vault's key, or a flipped bit, is refused", () => {
    const a = tmp("sealA");
    const b = tmp("sealB");
    const ka = createVault(a, "one passcode here").key;
    const kb = createVault(b, "two passcode here").key;
    const sealed = sealMedia(a, FRONT);
    assert.ok(!sealed.includes(marker(FRONT)));
    assert.ok(openMedia(a, ka, sealed).equals(Buffer.from(FRONT)));
    assert.throws(() => openMedia(a, kb, sealed), VaultError);
    assert.throws(() => openMedia(b, kb, sealed), VaultError);
    const hurt = Buffer.from(sealed);
    hurt[100] ^= 1;
    assert.throws(() => openMedia(a, ka, hurt), VaultError);
  });
});

describe("(6) changing the passcode inside the desk", () => {
  const fresh = () => {
    const dir = tmp("pw-museum");
    const { key, recovery } = createVault(dir, "the old passcode");
    const desk = new Desk(tmp("pw-desk"));
    desk.setUp(desk.setupCode, "the old passcode", "T", dir);
    return { dir, key, recovery, desk };
  };
  const opens = async (desk: Desk, dir: string, passcode: string) => {
    try {
      const t = await desk.signIn(passcode, "T", dir);
      return !!desk.key(t);
    } catch {
      return false;
    }
  };

  it("the new passcode opens the vault, the old one stops, the recovery code still works, the data key is the same", async () => {
    const { dir, key, recovery, desk } = fresh();
    desk.changePasscode(dir, "the old passcode", "the new passcode");
    assert.equal(await opens(desk, dir, "the new passcode"), true);
    assert.equal(await opens(desk, dir, "the old passcode"), false);
    assert.ok(unlockOwner(dir, "the new passcode").equals(key));
    assert.ok(unlockRecovery(dir, recovery).equals(key));
    assert.throws(() => desk.changePasscode(dir, "wrong current one", "another new passcode"), /current passcode/);
  });

  for (const stop of [1, 2] as const)
    it(`an interruption after step ${stop} leaves a passcode that works, and the data intact`, async () => {
      const { dir, key, recovery, desk } = fresh();
      assert.throws(() => desk.changePasscode(dir, "the old passcode", "the new passcode", stop), /interrupted/);
      // Step 1 done: the desk still wants the old passcode. Step 2 done: the desk wants the new one. Either way, exactly one opens, with the key.
      const [old, fresher] = [await opens(desk, dir, "the old passcode"), await opens(desk, dir, "the new passcode")];
      assert.equal(stop === 1 ? old && !fresher : fresher && !old, true, `after ${stop}: old ${old}, new ${fresher}`);
      assert.ok(unlockRecovery(dir, recovery).equals(key));
      // And the change can simply be run again to finish.
      desk.changePasscode(dir, stop === 1 ? "the old passcode" : "the new passcode", stop === 1 ? "the new passcode" : "the final passcode");
      assert.equal(await opens(desk, dir, stop === 1 ? "the new passcode" : "the final passcode"), true);
    });
});
