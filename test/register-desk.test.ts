/**
 * The collector desk as the owner meets it, in Chromium: the plain wording,
 * the register switched on with a recovery code shown once, the item page,
 * the warning before the first show. MW_SHOTS=<folder> keeps screenshots.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser } from "playwright-core";
import { box, type Box } from "./admin/box.ts";
import { executablePath, noBrowser } from "./admin/browser.ts";
import { freshMuseum, stubModel, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const shots = process.env.MW_SHOTS;

describe("the owner's desk, in Chromium", { skip: noBrowser }, () => {
  let b: Box;
  let browser: Browser;
  let model: Awaited<ReturnType<typeof stubModel>>;
  let dir: string;

  before(async () => {
    const engine = join(tmp("rdesk-ocr"), "ocr.sh");
    writeFileSync(engine, `#!/bin/sh\ncase "$1" in *back*) echo "TOPPS 1952 Yankees";; *) echo "1952 TOPPS MICKEY MANTLE PSA 7";; esac\n`);
    chmodSync(engine, 0o755);
    process.env.MW_OCR_CMD = engine;
    model = await stubModel([], (task) => (task === "fields" ? { fields: [{ field: "player", value: "MICKEY MANTLE" }, { field: "year", value: "1952" }, { field: "set", value: "TOPPS" }] } : { pairs: [], questions: [], gaps: [], links: [] }));
    process.env.MW_MODEL_URL = model.url;
    dir = freshMuseum("rdesk");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_ocr: true, media_policy: "strip" }, null, 2) + "\n");
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    g("init", "-q");
    g("add", "-A");
    g("commit", "-qm", "a collector museum");
    b = await box(dir, tmp("rdesk-state"));
    browser = await chromium.launch({ executablePath });
  });
  after(async () => {
    await browser?.close();
    b?.server.close();
    model?.server.close();
    delete process.env.MW_OCR_CMD;
    delete process.env.MW_MODEL_URL;
  });

  it("plain wording, the register with a recovery code, the item page, and the warning before the first show", async () => {
    const page = await browser.newPage({ viewport: { width: 1100, height: 1000 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const shot = async (name: string) => shots && (mkdirSync(shots, { recursive: true }), await page.screenshot({ path: join(shots, `${name}.png`), fullPage: true }));
    await page.goto(`${b.url}/desk/`);
    await page.getByLabel(/Setup code/).fill(b.setupCode);
    await page.getByLabel(/Choose a passcode/).fill("owner passcode ok");
    await page.getByLabel(/Your name/).fill("Owner");
    await page.getByRole("button", { name: "Set up" }).click();
    const code = (await page.locator(".big-code").textContent()) ?? "";
    assert.match(code, /^([A-Z2-9]{4}-){5}[A-Z2-9]{4}$/);
    assert.match((await page.locator(".warn").first().textContent()) ?? "", /lose both your passcode and this code/);
    await shot("0-recovery-code");
    await page.getByRole("button", { name: "I have kept it safe" }).click();
    await page.getByRole("heading", { name: "My collection" }).waitFor();
    assert.match((await page.locator(".banner").textContent()) ?? "", /on this computer only until encrypted backup is set up/);
    await shot("0-empty");

    const up = tmp("rdesk-up");
    copyFileSync(new URL("./fixtures/angie/plate-01.jpg", import.meta.url), join(up, "front.jpg"));
    await page.locator("input[type=file]:not([capture]):not([webkitdirectory])").first().setInputFiles(join(up, "front.jpg"));
    const card = page.locator("[data-item]").first(); // the one item (its ID random)
    await card.waitFor();
    const itemId = await card.getAttribute("data-item");
    await page.getByRole("heading", { name: /Needs your eye \(1\)/ }).waitFor();
    assert.match((await card.textContent()) ?? "", /read in 1 place: check it/);
    await shot("1-collection");

    await page.locator('#nav a[data-tab="register"]').click();
    await page.getByRole("heading", { name: "Encrypted backup" }).waitFor();
    await page.getByRole("heading", { name: "Change your passcode" }).waitFor();
    await shot("3-register");

    await page.locator('#nav a[data-tab="locations"]').click();
    await page.getByLabel("New location").fill("Fireproof safe");
    await page.getByRole("button", { name: "Add" }).click();
    await page.getByRole("heading", { name: "Fireproof safe" }).waitFor();

    await page.goto(`${b.url}/desk/#/item/${itemId}`);
    await page.getByRole("heading", { name: "Private register" }).waitFor();
    await page.getByLabel("Purchase price").fill("48000");
    await page.getByLabel("Purchase price").blur();
    await page.getByText("Saved to the register").waitFor();
    // The save re-draws the page; a date typed before it lands would be wiped, so wait for the save and the redraw.
    await Promise.all([page.waitForResponse((r) => r.url().includes("register-set")), page.getByLabel("Where it is kept").selectOption({ label: "Fireproof safe" })]);
    await page.waitForTimeout(500);
    await page.getByLabel("Date").first().fill("1999-05-01");
    await page.getByRole("button", { name: "Add" }).first().click();
    await page.getByText("Added to provenance").waitFor();
    await shot("4-item-page");

    await page.goto(`${b.url}/desk/#/collection`);
    await card.waitFor();
    let said = "";
    page.once("dialog", (d) => { said = d.message(); void d.accept(); });
    await card.getByLabel("Visibility").selectOption("public");
    await page.waitForFunction(() => document.querySelector("[data-item] .chip.good")?.textContent === "shown");
    assert.match(said, /history keeps a copy/);
    assert.match(said, /Hiding it removes it from the site, not from history/);
    await shot("5-shown");
    assert.deepEqual(errors, []);
  });
});
