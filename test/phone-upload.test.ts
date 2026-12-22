/**
 * The phone's job: sign in with a fingerprint, point the camera at an item,
 * and have it kept, sealed, as a private draft: front first, then the back
 * on the same item. MW_SHOTS=<folder> keeps screenshots.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser, type Page } from "playwright-core";
import { box, type Box } from "./admin/box.ts";
import { executablePath, noBrowser } from "./admin/browser.ts";
import { freshMuseum, stubModel, tmp } from "./helpers.ts";
import { isSealed } from "../src/vault.ts";

process.env.MW_VAULT_FAST = "1";
const shots = process.env.MW_SHOTS;
const fixture = (n: string) => new URL(`./fixtures/angie/${n}`, import.meta.url).pathname;

describe("uploading from a paired phone, in Chromium", { skip: noBrowser }, () => {
  let b: Box;
  let browser: Browser;
  let dir: string;
  let model: Awaited<ReturnType<typeof stubModel>>;
  before(async () => {
    const engine = join(tmp("phone-ocr"), "ocr.sh");
    writeFileSync(engine, `#!/bin/sh\ncase "$1" in *02*) echo "TOPPS 1952 Yankees";; *) echo "1952 TOPPS MICKEY MANTLE PSA 7";; esac\n`);
    chmodSync(engine, 0o755);
    process.env.MW_OCR_CMD = engine;
    model = await stubModel([], (task) => (task === "fields" ? { fields: [{ field: "player", value: "MICKEY MANTLE" }] } : { pairs: [], questions: [], gaps: [], links: [] }));
    process.env.MW_MODEL_URL = model.url;
    dir = freshMuseum("phone-upload");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_ocr: true, media_policy: "strip" }, null, 2) + "\n");
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    g("init", "-q");
    g("add", "-A");
    g("commit", "-qm", "a collector museum");
    b = await box(dir, tmp("phone-upload-state"));
    browser = await chromium.launch({ executablePath });
  });
  after(async () => {
    await browser?.close();
    b?.server.close();
    model?.server.close();
    delete process.env.MW_OCR_CMD;
    delete process.env.MW_MODEL_URL;
  });

  it("the camera is the first thing on the phone; a photo is kept sealed and private; the back joins the same item", async () => {
    const origin = b.url.replace("127.0.0.1", "localhost");
    const ownerCtx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
    const owner = await ownerCtx.newPage();
    const errors: string[] = [];
    owner.on("pageerror", (e) => errors.push(e.message));
    await owner.goto(`${origin}/desk/`);
    await owner.getByLabel(/Setup code/).fill(b.setupCode);
    await owner.getByLabel(/Choose a passcode/).fill("owner passcode ok");
    await owner.getByLabel(/Your name/).fill("Owner");
    await owner.getByRole("button", { name: "Set up" }).click();
    await owner.getByRole("button", { name: "I have kept it safe" }).click();
    await owner.locator('#nav a[data-tab="phones"]').click();
    await owner.getByRole("button", { name: "Add a phone" }).first().click();
    await owner.locator("#pair-code").waitFor();
    const code = (await owner.locator("#pair-code").innerText()).trim();

    const ctx = await browser.newContext({ viewport: { width: 390, height: 800 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const phone = await ctx.newPage();
    phone.on("pageerror", (e) => errors.push(e.message));
    const shot = async (p: Page, name: string) => shots && (mkdirSync(shots, { recursive: true }), await p.screenshot({ path: join(shots, `${name}.png`), fullPage: true }));
    const cdp = await ctx.newCDPSession(phone);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    await phone.goto(`${origin}/desk/#/pair/${code}`);
    await phone.reload();
    await phone.getByRole("button", { name: "Pair this phone" }).click();
    await phone.getByText("My phone is paired").waitFor();
    await phone.getByRole("button", { name: "Go to the desk" }).click();
    await phone.getByRole("button", { name: "Sign in with fingerprint" }).click();

    // the collection, on a phone: the camera first
    await phone.locator("#take-photo").waitFor();
    assert.equal(await phone.locator("#take-photo").isVisible(), true);
    await shot(phone, "phone-collection-empty");
    await phone.locator("#camera").setInputFiles(fixture("plate-01.jpg"));
    await phone.getByRole("heading", { name: "Saved as a private draft" }).waitFor({ timeout: 20000 });
    await shot(phone, "phone-saved");
    await phone.locator("#camera-back").setInputFiles(fixture("plate-02.jpg"));
    // Away from the laptop the item is named by its handle, even the one just made (MW-OVS-038: every ID-shaped token goes out as a handle).
    await phone.getByText(/Added to h-[0-9a-z]{10}/).waitFor({ timeout: 20000 });
    // The notice shows before the screen redraws: wait for the prompt to go rather than count it once.
    await phone.getByRole("heading", { name: "Saved as a private draft" }).waitFor({ state: "detached", timeout: 10000 });
    await shot(phone, "phone-collection");

    // one item, two photographs, both sealed on disk, nothing public
    const state = (await phone.evaluate(() => fetch("/desk/api/state").then((r) => r.json()))) as { privateStub: { records: { id: string; kind: string }[] } };
    const items = state.privateStub.records.filter((r) => r.kind === "object");
    assert.equal(items.length, 1, "the back joined the front: one item (the phone is told it exists, nothing more)");
    const files = readdirSync(join(dir, "private/media"));
    assert.equal(files.length, 2);
    for (const f of files) assert.equal(isSealed(readFileSync(join(dir, "private/media", f))), true, `${f} is sealed`);
    const plain = readFileSync(fixture("plate-01.jpg"));
    const needle = plain.subarray(Math.floor(plain.length / 2), Math.floor(plain.length / 2) + 64);
    for (const f of files) assert.equal(readFileSync(join(dir, "private/media", f)).includes(needle), false);
    // the phone does not see them back: private photographs open only at the laptop (Shuck, 2026-12-19)
    assert.equal(await phone.locator(".item img").count(), 0);
    const first = readdirSync(join(dir, "private/media"))[0];
    assert.equal(await phone.evaluate((f) => fetch(`/desk/api/media?path=private/media/${f}`).then((r) => r.status), first), 404);
    assert.deepEqual(errors, []);
    await ctx.close();
    await ownerCtx.close();
  });
});
