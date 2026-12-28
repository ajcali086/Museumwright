/**
 * MW-OVS-049 and 050: an appraiser's passcode set by an earlier version opens nothing, a copy of the vault file and a backup included, and
 * is a wrong guess like any other. Data: SYNTHETIC.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { chromium } from "playwright-core";
import { box, client, type Box } from "./admin/box.ts";
import { executablePath, noBrowser } from "./admin/browser.ts";
import { hashOf } from "../src/serve/auth.ts";
import { emptyRegister, keyOpensVault, makeBackup, makeBackupV2, readRegister, readVault, restoreBackup, setTier, unlockOwner, unlockTier, writeRegister, VaultError } from "../src/vault.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok", APPR = "appraiser passcode ok", FAMILY = "family passcode ok";

describe("an appraiser's way in from an earlier version", () => {
  let dir = "", state = "", b: Box, c: ReturnType<typeof client>, who = "127.0.0.1", old = "";
  const file = () => join(dir, "private/vault.json");
  const slot = () => JSON.parse(readFileSync(file(), "utf8")).tiers.appraiser;
  /** The vault file as the earlier version left it. */
  const seed = () => writeFileSync(file(), old);
  before(async () => {
    dir = freshMuseum("appr"); state = tmp("appr-state");
    b = await box(dir, state, { clientOf: () => who });
    c = client(b.url);
    assert.equal((await c.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" })).status, 200);
    assert.equal((await c.req("vault-init", { passcode: OWNER })).status, 200);
    assert.equal((await c.req("tier-set", { tier: "family", passcode: FAMILY })).status, 200);
    const key = unlockOwner(dir, OWNER), desk = join(state, "desk.json"), was = JSON.parse(readFileSync(desk, "utf8")), salt = "ab".repeat(16);
    writeRegister(dir, key, "r-0001", { ...emptyRegister(), fields: { cert_number: "PSA-CERT-554433" } });
    writeFileSync(desk, JSON.stringify({ ...was, tiers: { ...was.tiers, appraiser: { salt, hash: hashOf(APPR, salt) } } }));
    setTier(dir, key, "appraiser", APPR);
    old = readFileSync(file(), "utf8");
    assert.ok(slot());
  });
  after(() => b.server.close());
  const shut = (at: string, why: string) => assert.throws(() => unlockTier(at, "appraiser", APPR), VaultError, why);

  it("attack: the old passcode against the vault file, before and after the box starts, and the others still open it", async () => {
    seed();
    shut(dir, "read straight away");
    assert.equal(slot(), undefined, "gone from the file too");
    seed();
    const again = await box(dir, tmp("appr-state-2"));
    again.server.close();
    assert.equal(slot(), undefined, "gone once the box has started");
    const key = unlockOwner(dir, OWNER);
    assert.deepEqual(unlockTier(dir, "family", FAMILY), key);
    assert.equal(readRegister(dir, key, "r-0001").fields.cert_number, "PSA-CERT-554433");
  });

  it("attack: a backup made now, in either form, read with nothing but the old passcode", async () => {
    seed();
    const bk = Buffer.from((await c.req("backup")).body as ArrayBuffer), at = "MWBACKUP3\n".length;
    seed();
    const direct = [bk, makeBackup(dir, unlockOwner(dir, OWNER)), (seed(), makeBackupV2(dir, unlockOwner(dir, OWNER)))];
    for (const [i, x] of direct.entries()) {
      const alone = tmp(`appr-alone-${i}`);
      mkdirSync(join(alone, "private"), { recursive: true });
      const v = x.subarray(at + 4, at + 4 + x.readUInt32BE(at));
      assert.ok(JSON.parse(v.toString()).tiers.family, "the vault file is where this test looks for it");
      assert.ok(!v.includes("appraiser"));
      writeFileSync(join(alone, "private/vault.json"), v);
      shut(alone, `backup ${i}`);
    }
  });

  it("attack: a backup an earlier version made is restored, and its appraiser's way in doesn't come back, and the owner is told", async () => {
    seed();
    const made = makeBackup(dir, unlockOwner(dir, OWNER)), at = "MWBACKUP3\n".length, n = made.readUInt32BE(at), size = Buffer.alloc(4);
    size.writeUInt32BE(Buffer.byteLength(old));
    const earlier = Buffer.concat([made.subarray(0, at), size, Buffer.from(old), made.subarray(at + 4 + n)]);
    const into = freshMuseum("appr-restored");
    restoreBackup(earlier, into, { passcode: OWNER });
    assert.ok(!readFileSync(join(into, "private/vault.json"), "utf8").includes("appraiser"));
    shut(into, "restored");
    const again = await box(into, tmp("appr-state-3")), o = client(again.url);
    try {
      assert.equal((await o.req("setup", { code: again.setupCode, passcode: OWNER, name: "Owner" })).status, 200);
      assert.equal((await o.req("vault")).body.tiers.appraiser, "set", "on a new box, the owner is still told that older copies open");
      assert.equal((await o.req("state")).body.vault.tiers.appraiser, "set", "and in what the Register page is drawn from");
      assert.equal((await o.req("vault-rotate", { passcode: OWNER })).status, 200);
      assert.equal((await o.req("vault")).body.tiers.appraiser, "unset");
      assert.equal((await o.req("state")).body.vault.tiers.appraiser, "not set");
    } finally { again.server.close(); }
    assert.equal(readRegister(into, unlockOwner(into, OWNER), "r-0001").fields.cert_number, "PSA-CERT-554433");
  });

  it("the owner sees it on the Register page after such a restore, on a box that never knew of it, until the key is changed", { skip: noBrowser }, async () => {
    seed();
    const made = makeBackup(dir, unlockOwner(dir, OWNER)), at = "MWBACKUP3\n".length, n = made.readUInt32BE(at), size = Buffer.alloc(4);
    size.writeUInt32BE(Buffer.byteLength(old));
    const into = freshMuseum("appr-page"), fresh = tmp("appr-state-4");
    restoreBackup(Buffer.concat([made.subarray(0, at), size, Buffer.from(old), made.subarray(at + 4 + n)]), into, { passcode: OWNER });
    const again = await box(into, fresh), browser = await chromium.launch({ executablePath });
    try {
      assert.equal((await client(again.url).req("setup", { code: again.setupCode, passcode: OWNER, name: "Owner" })).status, 200);
      assert.ok(!readFileSync(join(fresh, "desk.json"), "utf8").includes("appraiser"), "the box's own file knows nothing of it");
      const page = await browser.newPage();
      const open = async () => {
        await page.goto(`${again.url}/desk/#/register`);
        const passcode = page.locator("#login input[name=passcode], form input[name=passcode]").first(), title = page.getByRole("heading", { name: "Private register" });
        await passcode.or(title).first().waitFor();
        if (await title.count()) return;
        await passcode.fill(OWNER);
        if (await page.locator("input[name=name]").count()) await page.locator("input[name=name]").first().fill("Owner");
        await page.keyboard.press("Enter");
        await title.waitFor();
      };
      await open();
      await page.locator("#old-appraiser").waitFor({ timeout: 5000 });
      assert.match(await page.locator("#old-appraiser").innerText(), /still opens any backup or copy made while it was set/);
      await page.locator("form", { has: page.getByRole("button", { name: "Change the key" }) }).locator("input[name=passcode]").fill(OWNER);
      await page.getByRole("button", { name: "Change the key" }).click();
      await page.getByText("The key is changed and everything is sealed again").first().waitFor();
      await page.reload();
      await open();
      assert.equal(await page.locator("#old-appraiser").count(), 0, "gone once the key is changed");
    } finally { await browser.close(); again.server.close(); }
  });

  it("attack: tried at the desk, it is a wrong guess: the same words, and the next guess is no quicker", async () => {
    who = "10.9.9.2";
    const x = client(b.url);
    const go = async (passcode: string) => { const t = performance.now(); const r = await x.req("login", { passcode, name: "n" }); return { status: r.status, said: r.body.refusal, ms: performance.now() - t }; };
    const wrong = await go("wrong passcode one");
    await go("wrong passcode two");
    const tried = await go(APPR);
    assert.deepEqual([tried.status, tried.said], [wrong.status, wrong.said]);
    const next = await go("wrong passcode three");
    assert.ok(next.ms > 1900, `still slowed: ${next.ms} ms`);
    who = "127.0.0.1";
  });

  it("the owner is told until the key is changed, and the new key has no such way in", async () => {
    seed();
    assert.equal((await c.req("vault")).body.tiers.appraiser, "set");
    assert.equal((await c.req("vault-rotate", { passcode: OWNER })).status, 200);
    assert.equal((await c.req("vault")).body.tiers.appraiser, "unset");
    shut(dir, "after the key was changed");
    assert.equal(readVault(dir).tiers.appraiser, undefined);
    assert.ok(keyOpensVault(dir, unlockTier(dir, "family", FAMILY)), "the family's still opens it");
  });
});
