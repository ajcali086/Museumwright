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
    // Desk review A1: nothing is shown until "Show it" is pressed in the panel, and it asks every time.
    const shownId = (await card.getAttribute("data-item"))!, itemFile = join(dir, `src/model/records/${shownId}.json`);
    const typed = JSON.parse(readFileSync(itemFile, "utf8"));
    writeFileSync(itemFile, JSON.stringify({ ...typed, title: "A card, PSA 7", caption: "With A linked name", notes: [{ date: "2026-01-01", note: "A typed note." }, { date: "2026-01-02", note: "Cost about 50 dollars." }] }, null, 2) + "\n");
    mkdirSync(join(dir, "src/model/entities"), { recursive: true });
    writeFileSync(join(dir, "src/model/entities/a-linked-name.json"), JSON.stringify({ id: "0a1b2c3d", slug: "a-linked-name", kind: "person", label: "A linked name", aliases: [], anchors: [shownId] }, null, 2) + "\n");
    execFileSync("sh", ["-c", "git add -A && git -c user.name=t -c user.email=t@t commit -qm typed"], { cwd: dir });
    await page.reload();
    await card.waitFor();
    const isShown = () => page.waitForFunction(() => document.querySelector("[data-item] .chip.good")?.textContent === "shown");
    assert.equal(await card.locator("select[aria-label=Visibility]").count(), 0, "no menu that acts as it changes");
    let asked = 0;
    page.on("request", (r) => { if (r.url().endsWith("/visibility")) asked++; });
    for (const again of [false, true]) {
      const open = card.getByRole("button", { name: "Show on the site…" });
      await open.focus();
      await page.keyboard.press("ArrowDown");
      await open.click();
      const panel = page.locator("[data-show]");
      await shot("5a-asks");
      assert.match(await panel.locator("[data-no-values]").innerText(), /“Show it, no values” leaves out: .*a note.*stays private either way/);
      assert.match(await panel.locator("[data-no-values]").innerText(), /Title on the site: \S+\. Photos are published as they are, so a grade or price printed in a picture will still show\./);
      assert.match(await panel.innerText(), /These will be public:[\s\S]*photograph[\s\S]*Wi-Fi[\s\S]*history keeps a copy even if you hide it later/);
      // What it lists is what the build publishes: every typed word of the record itself, and nothing read off the photograph.
      const id = (await card.getAttribute("data-item"))!;
      const listed = await panel.innerText();
      const rec = JSON.parse(readFileSync(join(dir, `src/model/records/${id}.json`), "utf8"));
      for (const v of [rec.title, rec.caption, rec.credit, rec.alt, ...Object.entries(rec.source ?? {}).filter(([k]) => !["model", "tool", "extracted_at", "input_hash", "bytes_hashes"].includes(k)).map(([, v]) => v), "A typed note.", "A linked name"]) if (v !== "" && v !== null && v !== undefined) assert.ok(listed.includes(typeof v === "object" ? JSON.stringify(v) : String(v)), `the panel lists ${JSON.stringify(v)}`);
      const before = asked;
      await panel.getByRole("button", { name: "Cancel" }).click();
      assert.equal(await panel.count(), 0);
      assert.equal(asked, before, "looking, and cancelling, asks the box for nothing");
      await open.click();
      await panel.getByRole("button", { name: "Show it", exact: true }).click();
      await page.locator("#notice").waitFor();
      assert.equal(await page.locator("#notice.bad").count(), 0, await page.locator("#notice").innerText());
      await isShown();
      if (!again) { await card.getByRole("button", { name: "Hide from the site" }).click(); await open.waitFor(); }
    }
    await shot("5-shown");
    assert.deepEqual(errors, []);
  });

  it("letting the family see private records takes the owner's passcode; one stray click opens nothing (desk review A3)", async () => {
    const f = join(dir, "src/model/records/r-abcd2348.json");
    writeFileSync(f, JSON.stringify({ id: "r-abcd2348", kind: "document", title: "Kept", rights_holder: "unknown", held: true, credit: "", status: "verified", visibility: "private", passages: [{ id: "p1", text: "Words." }] }, null, 2) + "\n");
    execFileSync("sh", ["-c", "git add -A && git -c user.name=t -c user.email=t@t commit -qm kept"], { cwd: dir });
    const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    await page.goto(`${b.url}/desk/`);
    await page.getByLabel("Passcode").fill("owner passcode ok");
    await page.getByLabel(/Your name/).fill("Owner");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.locator("#nav").waitFor();
    await page.goto(`${b.url}/desk/#/register`);
    const tick = page.locator("#private-for-family"), form = page.locator("#share-family");
    const given = () => page.evaluate(async () => (await (await fetch("/desk/api/state")).json()).privateFor?.family === true);
    await tick.click();
    await form.waitFor();
    assert.equal(await tick.isChecked(), false);
    if (shots) await page.screenshot({ path: join(shots, "6-share.png"), fullPage: true });
    assert.match(await form.innerText(), /Let Family or executor see the 1 record you marked private, and any you mark private later\?/);
    assert.equal(await given(), false);
    await form.getByLabel("Your passcode, to confirm").fill("not the passcode");
    await form.getByRole("button", { name: "Let them see" }).click();
    await page.getByText("That isn't the owner passcode.").waitFor();
    assert.equal(await given(), false);
    await form.getByLabel("Your passcode, to confirm").fill("owner passcode ok");
    await form.getByRole("button", { name: "Let them see" }).click();
    await page.getByText("can now see your private records").waitFor();
    assert.equal(await given(), true);
    await page.close();
  });

  it("showing many at once says who sees them and what GitHub keeps, every time (desk review A2)", async () => {
    const rec = (id: string, more: object) => writeFileSync(join(dir, `src/model/records/${id}.json`), JSON.stringify({ id, kind: "document", rights_holder: "unknown", held: true, credit: "", ...more }, null, 2) + "\n");
    rec("r-abcd2345", { title: "A last will and testament", status: "verified", passages: [{ id: "p1", text: "The last will of a made-up person." }] });
    for (const id of ["r-abcd2346", "r-abcd2347"]) rec(id, { title: "Not looked at", status: "unverified", passages: [{ id: "p1", text: "Words." }] });
    execFileSync("sh", ["-c", "git add -A && git -c user.name=t -c user.email=t@t commit -qm more"], { cwd: dir });
    const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    await page.goto(`${b.url}/desk/`);
    await page.getByLabel("Passcode").fill("owner passcode ok");
    await page.getByLabel(/Your name/).fill("Owner");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.locator("#nav").getByRole("link", { name: "Home" }).click();
    await page.locator("#home-exposure").waitFor();
    assert.match(await page.locator("#home-exposure").innerText(), /Visitors can see records that may be sensitive[\s\S]*They are verified and nobody has marked them public or private yet\./);
    await page.goto(`${b.url}/desk/#/site`);
    const says = async (press: () => Promise<void>) => { let m = ""; page.once("dialog", (d) => { m = d.message(); void d.dismiss(); }); await press(); return m; };
    const held = page.locator("#held-back");
    const show = await says(() => held.getByRole("button", { name: /show them/ }).click());
    assert.match(show, /^Show these 2 records to visitors\? .*Wi-Fi.*history keeps a copy even if you hide them later\.$/);
    assert.match(await says(() => held.getByRole("button", { name: /Mark all 2 private/ }).click()), /^Keep these 2 records off the visitor view\?/);
    const keep = await says(() => page.locator(".card.warn").getByRole("button", { name: /show them/ }).click());
    assert.match(keep, /^Keep showing this record to visitors\? It is on the site now\. .*history keeps a copy/);
    await page.close();
  });
});
