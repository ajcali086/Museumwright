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

  it("the desk asks before either, in Chromium: Cancel changes nothing, and OK does it", { skip: noBrowser }, async () => {
    const shown = (await take(7)).id, kept = (await take(8)).id;
    assert.equal((await show(shown, "public")).status, 200);
    const was = onSite().length;
    const browser = await chromium.launch({ executablePath });
    try {
      const page = await browser.newPage({ viewport: { width: 1100, height: 1000 } });
      const errors: string[] = [], asked: string[] = [];
      let yes = false;
      page.on("pageerror", (e) => errors.push(e.message));
      page.on("dialog", (d) => { asked.push(d.message()); void (yes ? d.accept() : d.dismiss()); });
      await page.goto(`${b.url}/desk/`);
      await page.getByLabel("Passcode").fill("owner passcode ok");
      await page.getByLabel(/Your name/).fill("Owner");
      await page.getByRole("button", { name: "Sign in" }).click();
      const card = (id: string) => page.locator(`[data-item="${id}"]`);
      await card(kept).waitFor();
      const menu = () => card(kept).getByLabel("Pair as the back of");
      const file = { name: "detail.jpg", mimeType: "image/jpeg", buffer: Buffer.from(photo(9)) };
      const add = () => card(shown).locator("input[type=file][multiple]").setInputFiles(file);
      const until = async (n: number) => { for (let i = 0; i < 200 && onSite().length !== n; i++) await page.waitForTimeout(100); assert.equal(onSite().length, n); };

      await menu().selectOption(shown);
      await add();
      await page.waitForTimeout(1500);
      assert.equal(asked.length, 2);
      assert.ok(asked[0].startsWith(`${shown} is on the site, so the photograph of ${kept} will be public too.`), asked[0]);
      assert.ok(asked[1].startsWith(`${shown} is on the site, so this photograph will be public too.`), asked[1]);
      assert.equal(await menu().inputValue(), "");
      assert.deepEqual([onSite().length, rec(shown).media.length, rec(kept).media.length], [was, 1, 1]);

      yes = true;
      await add();
      await until(was + 1);
      await page.waitForFunction((id) => document.querySelectorAll(`[data-item="${id}"] img`).length === 2, shown);
      await menu().selectOption(shown);
      await until(was + 2);
      assert.equal(rec(shown).media.length, 3);
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });
});
