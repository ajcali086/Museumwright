/** A private photograph joining an item that is on the site: it is public at once, so the desk says so first and the box asks for that word. Data: SYNTHETIC. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { chromium } from "playwright-core";
import { box, client, type Box } from "./admin/box.ts";
import { executablePath, noBrowser } from "./admin/browser.ts";
import { claimedIds, freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const photo = (n: number) => new Uint8Array(readFileSync(new URL(`./fixtures/angie/plate-0${n}.jpg`, import.meta.url)));

describe("a private photograph joining an item that is shown", () => {
  let dir: string, b: Box, c: ReturnType<typeof client>;
  const take = async (n: number, extra: Record<string, unknown> = {}) => {
    const intake = Array.from({ length: 12 }, () => Math.floor(Math.random() * 16).toString(16)).join(""), had = new Set(claimedIds(dir));
    assert.equal((await c.upload(intake, `p${n}.jpg`, photo(n))).status, 200);
    const r = await c.req("ingest", { intake, ...extra });
    return { r, id: claimedIds(dir).find((x) => !had.has(x))! };
  };
  const onSite = () => readdirSync(join(dir, "media/uploads")).filter((f) => f !== ".gitkeep");
  const rec = (id: string) => JSON.parse(readFileSync(join(dir, `src/model/records/${id}.json`), "utf8"));
  const show = (id: string, visibility: string) => c.req("visibility", { id, visibility });

  before(async () => {
    dir = freshMuseum("pair-public");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_policy: "strip" }, null, 2) + "\n");
    for (const a of [["init", "-q"], ["add", "-A"], ["commit", "-qm", "x"]]) execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    b = await box(dir, tmp("pair-public-state"));
    c = client(b.url);
    await c.req("setup", { code: b.setupCode, passcode: "owner passcode ok", name: "Owner" });
  });
  after(() => b.server.close());

  it("attack: neither pairing nor adding puts it on the site without that word, and nothing is changed or lost", async () => {
    const shown = (await take(1)).id, kept = (await take(2)).id;
    assert.equal((await show(shown, "public")).status, 200);
    const before = onSite();
    assert.equal(before.length, 1);
    const p = await c.req("pair", { id: kept, into: shown, confirmConflict: true });
    assert.equal(p.status, 409);
    assert.match(String(p.body.refusal ?? p.body.error), /^PUBLIC: /);
    const a = await take(3, { attach: shown });
    assert.equal(a.r.status, 409);
    assert.match(String(a.r.body.refusal ?? a.r.body.error), /^PUBLIC: /);
    assert.deepEqual(onSite(), before);
    assert.deepEqual([rec(shown).media.length, rec(kept).media.length, rec(kept).visibility ?? "private"], [1, 1, "private"]);

    // With it, both go through.
    assert.equal((await take(3, { attach: shown, showToo: true })).r.body.ok, true);
    assert.equal((await c.req("pair", { id: kept, into: shown, confirmConflict: true, showToo: true })).status, 200);
    assert.equal(onSite().length, 3);
  });

  it("control: private onto private, and shown onto private, ask for nothing, and what joins a private item leaves the site", async () => {
    const x = (await take(4)).id, y = (await take(5)).id, z = (await take(6)).id, was = onSite().length;
    assert.equal((await c.req("pair", { id: y, into: x, confirmConflict: true })).status, 200);
    assert.equal((await show(z, "public")).status, 200);
    assert.equal(onSite().length, was + 1);
    assert.equal((await c.req("pair", { id: z, into: x, confirmConflict: true })).status, 200);
    assert.equal(onSite().length, was);
    assert.equal(rec(x).media.length, 3);
  });

  it("the desk asks before either via inline showToo panel: every dismissal cancels with zero requests, and only explicit confirm click sends showToo: true", { skip: noBrowser }, async () => {
    const shown = (await take(7)).id, kept = (await take(8)).id;
    assert.equal((await show(shown, "public")).status, 200);
    const was = onSite().length;
    const browser = await chromium.launch({ executablePath });
    try {
      const page = await browser.newPage({ viewport: { width: 1200, height: 1000 } });
      const errors: string[] = [];
      const netLog: { url: string; body: string | null }[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("request", (req) => {
        if (/\/desk\/api\/(pair|ingest|upload)/.test(req.url())) netLog.push({ url: req.url(), body: req.postData() });
      });
      await page.goto(`${b.url}/desk/`);
      await page.getByLabel("Passcode").fill("owner passcode ok");
      await page.getByLabel(/Your name/).fill("Owner");
      await page.getByRole("button", { name: "Sign in" }).click();
      const card = (id: string) => page.locator(`[data-item="${id}"]`);
      await card(kept).waitFor();
      const menu = () => card(kept).getByLabel("Pair as the back of");
      const panel = () => page.locator("[data-showtoo]");
      const cancelBtn = () => panel().locator("[data-showtoo-cancel]");
      const confirmBtn = () => panel().locator("[data-showtoo-confirm]");
      const file = { name: "detail.jpg", mimeType: "image/jpeg", buffer: Buffer.from(photo(9)) };
      const add = () => card(shown).locator("input[type=file][multiple]").setInputFiles(file);
      const until = async (n: number) => { for (let i = 0; i < 200 && onSite().length !== n; i++) await page.waitForTimeout(100); assert.equal(onSite().length, n); };

      // 1. Default focus is on Cancel + exact wording preserved + zero requests before confirm
      await menu().selectOption(shown);
      await panel().waitFor();
      assert.ok((await panel().innerText()).includes(`${shown} is on the site, so the photograph of ${kept} will be public too.`));
      assert.equal(await cancelBtn().evaluate((el) => document.activeElement === el), true, "default focus is on Cancel");
      assert.equal(netLog.length, 0, "no pair/ingest request before confirm click");

      // 2. Enter right after panel opens => Cancel (no request)
      await page.keyboard.press("Enter");
      assert.equal(await panel().count(), 0, "Enter on load cancels");
      assert.equal(await menu().inputValue(), "");
      assert.equal(netLog.length, 0);

      // 3. Esc => Cancel (no request)
      await menu().selectOption(shown);
      await panel().waitFor();
      await page.keyboard.press("Escape");
      assert.equal(await panel().count(), 0, "Esc cancels");
      assert.equal(await menu().inputValue(), "");
      assert.equal(netLog.length, 0);

      // 4. Click-away => Cancel (no request)
      await menu().selectOption(shown);
      await panel().waitFor();
      await page.locator("h1").first().click();
      assert.equal(await panel().count(), 0, "click-away cancels");
      assert.equal(await menu().inputValue(), "");
      assert.equal(netLog.length, 0);

      // 5. Focus loss => Cancel (no request)
      await menu().selectOption(shown);
      await panel().waitFor();
      await page.locator("#museum-title").focus();
      assert.equal(await panel().count(), 0, "focus loss cancels");
      assert.equal(await menu().inputValue(), "");
      assert.equal(netLog.length, 0);

      // 6. Navigation (hashchange) => Cancel (no request)
      await menu().selectOption(shown);
      await panel().waitFor();
      await page.evaluate(() => { location.hash = "#/home"; });
      await page.waitForTimeout(150);
      assert.equal(await panel().count(), 0, "navigation cancels");
      assert.equal(netLog.length, 0);
      await page.goto(`${b.url}/desk/#/collection`);
      await card(kept).waitFor();

      // 7. Re-render => Cancel (no request)
      await menu().selectOption(shown);
      await panel().waitFor();
      await page.evaluate(() => window.dispatchEvent(new HashChangeEvent("hashchange")));
      await page.waitForTimeout(150);
      assert.equal(await panel().count(), 0, "re-render cancels");
      assert.equal(netLog.length, 0);

      // 8. Add photo to shown item: opens inline panel, Cancel sends zero upload/ingest requests
      await add();
      await panel().waitFor();
      assert.ok((await panel().innerText()).includes(`${shown} is on the site, so this photograph will be public too.`));
      assert.equal(await cancelBtn().evaluate((el) => document.activeElement === el), true, "default focus on Cancel for add photo");
      await cancelBtn().click();
      assert.equal(await panel().count(), 0);
      assert.equal(netLog.length, 0, "zero upload/ingest requests on cancel");
      assert.deepEqual([onSite().length, rec(shown).media.length, rec(kept).media.length], [was, 1, 1]);

      // 9. Explicit confirm click sends showToo: true for add photo and for pair
      await add();
      await panel().waitFor();
      await confirmBtn().click();
      await until(was + 1);
      await page.waitForFunction((id) => document.querySelectorAll(`[data-item="${id}"] img`).length === 2, shown);
      const ingestReq = netLog.find((x) => x.url.includes("/desk/api/ingest"));
      assert.ok(ingestReq && JSON.parse(ingestReq.body ?? "{}").showToo === true, "ingest sets showToo: true only after confirm click");

      await menu().selectOption(shown);
      await panel().waitFor();
      await confirmBtn().click();
      await until(was + 2);
      const pairReq = netLog.find((x) => x.url.includes("/desk/api/pair"));
      assert.ok(pairReq && JSON.parse(pairReq.body ?? "{}").showToo === true, "pair sets showToo: true only after confirm click");
      assert.equal(rec(shown).media.length, 3);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });
});
