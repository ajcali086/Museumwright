/**
 * The collector's screen, in Chromium: choose a photograph, and a draft
 * appears with chips on it; tap a chip's tick, and the field is kept; a
 * label read once says so, and one read twice says "agrees in 2 places".
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser } from "playwright-core";
import { box, type Box } from "./admin/box.ts";
import { executablePath, noBrowser } from "./admin/browser.ts";
process.env.MW_VAULT_FAST = "1";
process.env.MW_LIBRARY = "off"; // these tests are about what the model proposes; the keyword library has its own (lexicon.test.ts)
import { freshMuseum, jsonIn, stubModel, tmp } from "./helpers.ts";

describe("the collector's screen, in Chromium", { skip: noBrowser }, () => {
  let b: Box;
  let browser: Browser;
  let model: Awaited<ReturnType<typeof stubModel>>;
  let dir: string;

  before(async () => {
    const engine = join(tmp("idesk-ocr"), "ocr.sh");
    writeFileSync(engine, `#!/bin/sh\ncase "$1" in *back*) echo "TOPPS 1952 Yankees";; *) echo "1952 TOPPS MICKEY MANTLE PSA 7";; esac\n`);
    chmodSync(engine, 0o755);
    process.env.MW_OCR_CMD = engine;
    model = await stubModel([], (task) => (task === "fields" ? { fields: [{ field: "player", value: "MICKEY MANTLE" }, { field: "year", value: "1952" }, { field: "set", value: "TOPPS" }] } : { pairs: [], questions: [], gaps: [], links: [] }));
    process.env.MW_MODEL_URL = model.url;
    dir = freshMuseum("idesk");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_ocr: true }, null, 2) + "\n");
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    g("init", "-q");
    g("add", "-A");
    g("commit", "-qm", "a collector museum");
    b = await box(dir, tmp("idesk-state"));
    browser = await chromium.launch({ executablePath });
  });
  after(async () => {
    await browser?.close();
    b?.server.close();
    model?.server.close();
    delete process.env.MW_OCR_CMD;
    delete process.env.MW_MODEL_URL;
  });

  it("a photograph becomes a draft with chips; ✓ keeps one; the back makes two chips agree", async () => {
    const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${b.url}/desk/`);
    await page.getByLabel(/Setup code/).fill(b.setupCode);
    await page.getByLabel(/Choose a passcode/).fill("correct horse battery");
    await page.getByLabel(/Your name/).fill("Owner");
    await page.getByRole("button", { name: "Set up" }).click();
    await page.getByRole("button", { name: "I have kept it safe" }).click();
    await page.getByRole("heading", { name: "My collection" }).waitFor();
    await page.getByText("Add to your collection").waitFor();

    const front = tmp("idesk-up");
    copyFileSync(new URL("./fixtures/angie/plate-01.jpg", import.meta.url), join(front, "front.jpg"));
    copyFileSync(new URL("./fixtures/angie/plate-02.jpg", import.meta.url), join(front, "back.jpg"));
    await page.locator('input[type=file]:not([capture]):not([webkitdirectory])').first().setInputFiles(join(front, "front.jpg"));
    const card = page.locator("[data-item]").first(); // the one draft (its ID random)
    await card.waitFor();
    assert.match((await card.textContent()) ?? "", /private draft/);
    assert.equal(await card.locator(".chip-card").count(), 3);
    assert.match((await card.locator('[data-field="year"]').textContent()) ?? "", /read in 1 place/);
    assert.ok(await card.locator("img").first().evaluate((i: HTMLImageElement) => i.naturalWidth > 0), "the draft's photograph shows");

    await card.locator('[data-field="player"] button[title="Keep"]').click();
    await card.locator('[data-kept="player"]').waitFor();
    assert.equal(jsonIn(join(dir, "src/model/records"))[0].fields.player, "MICKEY MANTLE");

    await card.locator('input[type=file][multiple]').setInputFiles(join(front, "back.jpg"));
    await card.locator('[data-field="year"]').getByText("agrees in 2 places").waitFor();
    await page.getByRole("button", { name: /Keep the 2 that agree in 2 places/ }).click();
    await card.locator('[data-kept="year"]').waitFor();
    assert.deepEqual(errors, []);
  });
});
