/**
 * The first-run wizard and the status screen, in Chromium: what the owner is
 * told about this computer, the recovery code that can't be skipped, phone
 * access skippable, and an explicit Stop. MW_SHOTS=<folder> keeps screenshots.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser } from "playwright-core";
import { box, type Box } from "./admin/box.ts";
import { executablePath, noBrowser } from "./admin/browser.ts";
import type { AppHooks } from "../src/serve/appinfo.ts";
import { stubModel, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const shots = process.env.MW_SHOTS;

describe("the first-run wizard and the status screen, in Chromium", { skip: noBrowser }, () => {
  let b: Box;
  let browser: Browser;
  let model: Awaited<ReturnType<typeof stubModel>>;
  const stopped: string[] = [];
  const phoneSet: boolean[] = [];
  const backups = join(tmp("wiz-backups"), "Backups");

  before(async () => {
    model = await stubModel([], () => ({ fields: [] }));
    process.env.MW_MODEL_URL = model.url;
    const hooks: AppHooks = {
      version: "9.9.9", build: "abc123", dataDir: "/home/angie/Documents/Museumwright Collection", logFile: "/home/angie/.local/share/museumwright/logs/museumwright.log",
      boxName: "mill.local", setBoxName() {}, port: () => 8787, phone: () => false, addresses: () => [], ocr: () => false, git: () => true,
      warnings: () => ["Your collection folder is inside OneDrive. OneDrive will keep copies of everything in it."], update: () => ({ latest: "9.9.10", url: "https://example.invalid/release" }),
      stop: () => void stopped.push("stop"), setPhone: async (on) => void phoneSet.push(on), backupsDir: backups, startAtLogin: () => false, setStartAtLogin() {},
    };
    const dir = join(tmp("wiz-museum"), "Collection");
    mkdirSync(join(dir, ".."), { recursive: true });
    b = await box(dir, tmp("wiz-state"), { app: hooks });
    browser = await chromium.launch({ executablePath });
  });
  after(async () => {
    await browser?.close();
    b?.server.close();
    model?.server.close();
    delete process.env.MW_MODEL_URL;
  });

  it("walks a first-time owner through setup, in plain words, and won't move on without the recovery code written down", async () => {
    const page = await browser.newPage({ viewport: { width: 1000, height: 560 } }); // a small laptop window
    const shot = async (n: string) => { if (shots) { mkdirSync(shots, { recursive: true }); await page.screenshot({ path: join(shots, `wizard-${n}.png`) }); } };
    page.on("dialog", (d) => d.accept());
    await page.goto(`${b.url}/desk/`);
    await page.getByRole("heading", { name: "Welcome to Museumwright" }).waitFor();
    const text = async () => (await page.locator("main").innerText());
    let t = await text();
    assert.match(t, /Museumwright Collection/, "says where the collection will live");
    assert.match(t, /inside OneDrive/, "warns about a synced folder before anything is made");
    assert.match(t, /No text reader yet: photographs still go in, but no words are read off them/);
    assert.match(t, /A suggestion model is connected/);
    await shot("1-welcome");
    const inView = async (name: string | RegExp) => {
      const box = await page.getByRole("button", { name }).boundingBox();
      const h = page.viewportSize()!.height;
      assert.ok(box && box.y >= 0 && box.y + box.height <= h, `${name} is on screen without scrolling (y ${box?.y}+${box?.height} of ${h})`);
    };
    const stepText = async () => (await page.locator("#step").innerText()).trim();
    assert.equal(await stepText(), "Step 1 of 5 · Welcome");
    await inView("Start");
    await page.getByRole("button", { name: "Start" }).click();
    assert.equal(await stepText(), "Step 2 of 5 · Your collection");
    await inView("Create my collection");
    await shot("1b-details-small-window");
    // Example text reads as an example: greyed and italic, not the colour of a typed value, and the input itself is empty.
    const ph = await page.getByLabel("Collection name").evaluate((el) => ({ value: (el as HTMLInputElement).value, ph: (el as HTMLInputElement).placeholder, style: getComputedStyle(el, "::placeholder").fontStyle, input: getComputedStyle(el).color, hint: getComputedStyle(el, "::placeholder").color }));
    assert.equal(ph.value, "");
    assert.match(ph.ph, /^for example/);
    assert.equal(ph.style, "italic");
    assert.notEqual(ph.hint, ph.input, "placeholder colour differs from typed text");
    // The Wi-Fi name is suggested and locked; changing it says what that costs.
    const wifi = page.getByLabel(/Name for this computer on your Wi-Fi/);
    assert.equal(await wifi.inputValue(), "mill.local");
    assert.equal(await wifi.evaluate((el) => (el as HTMLInputElement).readOnly), true);
    assert.equal(await page.locator("#boxname-warn").isHidden(), true);
    await page.locator("#boxname-change").click();
    assert.match(await page.locator("#boxname-warn").innerText(), /Fingerprint sign-in on your phone is tied to this name/);
    assert.equal(await wifi.evaluate((el) => (el as HTMLInputElement).readOnly), false);
    await page.getByLabel("Collection name").fill("Angie's Cards");
    await page.getByLabel("Your name (decisions are recorded under it)").fill("Angie");
    assert.equal(await page.getByLabel(/Items I own/).isChecked(), true, "the collector pack is chosen for them, in plain words");
    await page.getByLabel(/Choose an owner passcode/).fill("a long passcode here");
    await page.getByLabel("Type it again").fill("a different passcode");
    await page.getByRole("button", { name: "Create my collection" }).click();
    await page.getByText("The two passcodes are different").waitFor();
    await page.getByLabel("Type it again").fill("a long passcode here");
    await page.getByRole("button", { name: "Create my collection" }).click();
    await page.getByRole("heading", { name: "Your recovery code" }).waitFor();
    assert.equal(await stepText(), "Step 3 of 5 · Recovery code");
    await inView("Continue");
    const code = (await page.locator("#recovery-code").innerText()).trim();
    assert.match(code, /^([A-Z2-9]{4}-){5}[A-Z2-9]{4}$/);
    assert.ok(await page.getByRole("button", { name: "Print this page" }).isVisible());
    await shot("2-recovery");
    const go = page.locator("#recovery-continue");
    assert.equal(await go.isDisabled(), true, "can't continue yet");
    await page.locator("#written").check();
    assert.equal(await go.isDisabled(), true, "ticking the box alone is not enough");
    await page.locator("#retype").fill("WRONG");
    assert.equal(await go.isDisabled(), true);
    await page.locator("#retype").fill(code.split("-").pop()!.toLowerCase());
    assert.equal(await go.isDisabled(), false, "written down and copied right");
    await go.click();
    await page.getByRole("heading", { name: /Use your phone/ }).waitFor();
    t = await text();
    assert.match(t, /Private networks only/);
    assert.match(t, /switches itself off every time Museumwright starts/);
    await shot("3-phone");
    await page.locator("#phone-skip").click();
    await page.getByRole("heading", { name: "Your collection is ready" }).waitFor();
    await page.locator("#wizard-done").click();
    await page.getByRole("heading", { name: "My collection" }).waitFor();
    assert.match(await text(), /What isn't working yet/, "the gaps are stated on the collection screen, not silent");
    assert.match(await text(), /no words are read off them, so no fields are suggested/);
    assert.deepEqual(phoneSet, [], "skipping left phone access off");
    await shot("4-collection");
    await page.close();
  });

  it("the status screen: running, version, the update notice, the phone switch, backup now, an explicit stop", async () => {
    const page = await browser.newPage({ viewport: { width: 520, height: 1100 } });
    page.on("dialog", (d) => d.accept());
    await page.goto(`${b.url}/desk/`);
    await page.getByLabel("Passcode").fill("a long passcode here");
    await page.getByLabel(/Your name/).fill("Angie");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.goto(`${b.url}/desk/#/status`);
    await page.getByRole("heading", { name: "The archive is running" }).waitFor();
    const t = async () => page.locator("main").innerText();
    let all = await t();
    assert.match(all, /Museumwright 9\.9\.9 \(build abc123\)/);
    assert.match(all, /Closing it stops the archive; your collection is saved/);
    assert.match(all, /phones cannot reach the archive/);
    assert.match(all, /Version 9\.9\.10 is available/);
    assert.match(all, /Nothing was downloaded or installed/);
    assert.match(all, /inside OneDrive/);
    assert.match(all, /Off\s+The archive is reachable from this computer only/);
    assert.match(all, /Private networks only/);
    assert.equal(await page.locator("#ver").innerText(), "Museumwright 9.9.9", "the version is in the desk's bar too");
    assert.equal((await page.locator("#data-dir").innerText()).trim(), "/home/angie/Documents/Museumwright Collection");
    assert.match(all, /Uninstalling Museumwright .* never touches this folder/);
    assert.equal(await page.locator("#login-item").isChecked(), false, "start at login is off");
    await page.route(/^https:/, (r) => r.abort()); // the desk moves to the secure address; the stub has none
    await page.locator("#phone-pass").fill("a long passcode here");
    await page.locator("#phone-on").click();
    await page.waitForTimeout(2200); // the desk then tries the secure address (aborted above)
    assert.deepEqual(phoneSet, [true], "the owner's passcode turned it on");
    await page.goto(`${b.url}/desk/?again#/status`);
    await page.locator("#backup-now").click();
    await page.locator("#backup-file").waitFor();
    assert.ok((await page.locator("#backup-file").innerText()).startsWith(backups));
    assert.ok(existsSync((await page.locator("#backup-file").innerText()).trim()));
    await page.locator("#stop-server").click();
    await page.getByRole("heading", { name: "The server has stopped" }).waitFor();
    await page.waitForTimeout(500);
    assert.deepEqual(stopped, ["stop"], "stop is explicit, and done once");
    await page.close();
  });
});
