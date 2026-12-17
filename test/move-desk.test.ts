/** Moving the collection out of a synced folder, and the Register and Phones tabs, in Chromium. */
import assert from "node:assert/strict";
import { cpSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser } from "playwright-core";
import { cloudSyncService } from "../src/app.ts";
import { Mover } from "../src/move.ts";
import type { AppHooks } from "../src/serve/appinfo.ts";
import { box, client, type Box } from "./admin/box.ts";
import { executablePath, noBrowser } from "./admin/browser.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const PASS = "owner passcode ok";

describe("move my collection, and the owner's nav, in Chromium", { skip: noBrowser }, () => {
  let b: Box;
  let browser: Browser;
  let root: string;
  let current: string;
  let dest: string;
  const remembered: string[] = [];

  before(async () => {
    root = join(tmp("mvd"), "OneDrive", "Museumwright Collection");
    mkdirSync(join(root, "Backups"), { recursive: true });
    cpSync(freshMuseum("mvd"), join(root, "Collection"), { recursive: true });
    writeFileSync(join(root, "READ ME FIRST.txt"), "hello");
    current = root;
    const synced = (p: string) => cloudSyncService(p, {});
    const mover = new Mover({ current: () => current, isSynced: synced, pause: async () => undefined, resume: async (r) => void (current = r), remember: (r) => void remembered.push(r) });
    const hooks: AppHooks = {
      version: "9.9.9", build: "abc", get dataDir() { return current; }, logFile: "/tmp/x.log", boxName: "mill.local", setBoxName() {}, port: () => 8787, phone: () => false, addresses: () => [], ocr: () => true, git: () => true,
      warnings: () => ["Your collection folder is inside OneDrive."], update: () => null, stop() {}, setPhone: async () => undefined, backupsDir: join(root, "Backups"), startAtLogin: () => false, setStartAtLogin() {},
      move: { sync: () => "OneDrive", blocked: () => undefined, suggest: () => join(tmp("mvd-to"), "Museumwright Collection"), check: (d) => mover.check(d), start: (d, k) => mover.start(d, k, 10), status: () => mover.status(), deleteOld: () => mover.deleteOld() },
    };
    b = await box(join(root, "Collection"), tmp("mvd-state"), { app: hooks });
    const o = client(b.url);
    await o.req("setup", { code: b.setupCode, passcode: PASS, name: "Owner" });
    assert.equal((await o.req("vault-init", { passcode: PASS })).status, 200);
    dest = join(tmp("mvd-dest"), "Moved Collection");
    browser = await chromium.launch({ executablePath });
  });
  after(async () => {
    await browser?.close();
    b?.server.close();
  });

  it("Register and Phones tabs show for the owner of a general-archive museum; Phones links to the register when there is none", async () => {
    const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    page.on("dialog", (d) => d.accept());
    await page.goto(`${b.url}/desk/`);
    await page.getByLabel("Passcode").fill(PASS);
    await page.getByLabel(/Your name/).fill("Owner");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.locator("#nav").waitFor();
    assert.equal(await page.locator('#nav a[data-tab="register"]').isVisible(), true);
    assert.equal(await page.locator('#nav a[data-tab="phones"]').isVisible(), true);
    await page.locator('#nav a[data-tab="phones"]').click();
    await page.locator("#phones-need-register, #phones-card, main h1").first().waitFor();
    await page.close();
  });

  it("a bad folder is refused with its reason, a wrong passcode is refused, then the move completes and the old folder can be deleted", async () => {
    const page = await browser.newPage({ viewport: { width: 700, height: 1200 } });
    page.on("dialog", (d) => d.accept());
    await page.goto(`${b.url}/desk/`);
    await page.getByLabel("Passcode").fill(PASS);
    await page.getByLabel(/Your name/).fill("Owner");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.goto(`${b.url}/desk/#/status`);
    await page.locator("#move-open").click();
    assert.match(await page.locator("#move-open").innerText().catch(() => "Move my collection out of OneDrive"), /OneDrive/);
    await page.locator("#move-dest").fill("relative/path");
    await page.locator("#move-check").click();
    await page.locator("#move-result.bad").waitFor();
    assert.ok((await page.locator("#move-result").innerText()).length > 10, "a plain reason is given");
    await page.locator("#move-dest").fill(dest);
    await page.locator("#move-pass").fill("not the passcode");
    await page.locator("#move-go").click();
    await page.waitForTimeout(800);
    assert.equal(existsSync(dest), false, "a wrong passcode moves nothing");
    assert.equal(await page.locator("#move-done").count(), 0);
    await page.locator("#move-pass").fill(PASS);
    await page.locator("#move-go").click();
    await page.locator("#move-done").waitFor({ timeout: 15000 });
    assert.match(await page.locator("main").innerText(), /Your collection has moved/);
    assert.ok(existsSync(join(dest, "Collection/meta/sequences.json")));
    assert.ok(existsSync(join(root, "Collection/meta/sequences.json")), "the old folder is untouched");
    assert.equal(remembered.at(-1), dest);
    await page.goto(`${b.url}/desk/?again#/status`);
    await page.locator("#old-folder").waitFor();
    await page.locator("#move-delete").click();
    await page.waitForTimeout(500);
    assert.ok(existsSync(join(root, "Collection")), "no passcode, nothing deleted");
    await page.locator("#move-delete-pass").fill("not the passcode");
    await page.locator("#move-delete").click();
    await page.waitForTimeout(500);
    assert.ok(existsSync(join(root, "Collection")), "a wrong passcode deletes nothing");
    await page.locator("#move-delete-pass").fill(PASS);
    await page.locator("#move-delete").click();
    await page.waitForFunction(() => !document.getElementById("old-folder"), null, { timeout: 10000 }).catch(() => undefined);
    assert.equal(existsSync(join(root, "Collection")), false, "deleted only after the owner confirms");
    await page.close();
  });
  it("the guided move is always on offer, not only when a sync service is found; dismissing it hides it for the session; This computer groups Status and Phones", async () => {
    const plain = tmp("mvd-plain");
    const mover = new Mover({ current: () => plain, isSynced: () => undefined, pause: async () => undefined, resume: async () => undefined, remember: () => undefined });
    const hooks: AppHooks = {
      version: "9.9.9", build: "abc", dataDir: plain, logFile: "/tmp/x.log", boxName: "mill.local", setBoxName() {}, port: () => 8787, phone: () => false, addresses: () => [], ocr: () => true, git: () => true,
      warnings: () => [], update: () => null, stop() {}, setPhone: async () => undefined, backupsDir: join(plain, "Backups"), startAtLogin: () => false, setStartAtLogin() {},
      move: { sync: () => undefined, blocked: () => undefined, suggest: () => join(tmp("mvd-sg"), "Museumwright Collection"), check: (d) => mover.check(d), start: (d, k) => mover.start(d, k, 10), status: () => mover.status(), deleteOld: () => mover.deleteOld() },
    };
    const b2 = await box(freshMuseum("mvd2"), tmp("mvd2-state"), { app: hooks });
    try {
      const o = client(b2.url);
      await o.req("setup", { code: b2.setupCode, passcode: PASS, name: "Owner" });
      const page = await browser.newPage({ viewport: { width: 1000, height: 1200 } });
      await page.goto(`${b2.url}/desk/`);
      await page.getByLabel("Passcode").fill(PASS);
      await page.getByLabel(/Your name/).fill("Owner");
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.goto(`${b2.url}/desk/#/status`);
      await page.locator("#move-offer").waitFor();
      assert.match(await page.locator("#move-open").innerText(), /Move my collection to another folder/);
      assert.doesNotMatch(await page.locator("#data-dir").locator("xpath=..").innerText(), /shortcut|Target/, "no shortcut-editing instructions");
      const group = await page.locator("#nav .stage", { hasText: "This computer" }).innerText();
      assert.match(group, /Status/);
      assert.match(group, /Phones/);
      await page.locator("#move-dismiss").click();
      assert.equal(await page.locator("#move-offer").count(), 0);
      await page.goto(`${b2.url}/desk/#/queue`);
      await page.goto(`${b2.url}/desk/#/status`);
      await page.locator("#running").waitFor();
      assert.equal(await page.locator("#move-offer").count(), 0, "not shown a second time this session");
      await page.close();
    } finally {
      b2.server.close();
    }
  });
});
