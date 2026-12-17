/** People in photographs, at the desk, in Chromium: the suggestion on the Queue, naming once, "not them", and forgetting. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser } from "playwright-core";
import { box, client, type Box } from "./admin/box.ts";
import { executablePath, noBrowser } from "./admin/browser.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const PASS = "owner passcode ok";
const fx = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/angie/${n}`, import.meta.url)));
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

describe("people in photographs, in Chromium", { skip: noBrowser }, () => {
  let b: Box;
  let browser: Browser;
  before(async () => {
    const dir = freshMuseum("faces-desk");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_policy: "strip" }, null, 2) + "\n");
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    g("init", "-q");
    g("add", "-A");
    g("commit", "-qm", "a collector museum");
    const plates = ["plate-01.jpg", "plate-02.jpg", "plate-03.jpg"];
    const map = Object.fromEntries(plates.map((p) => [sha(fx(p)), 1]));
    const stub = join(tmp("fdesk-stub"), "reader.mjs");
    writeFileSync(stub, `import { createHash } from "node:crypto";\nconst map = ${JSON.stringify(map)};\nconst c = []; for await (const d of process.stdin) c.push(d);\nconst h = createHash("sha256").update(Buffer.concat(c)).digest("hex");\nif (!(h in map)) { console.log("[]"); process.exit(0); }\nconsole.log(JSON.stringify([{ box: [0.2, 0.1, 0.3, 0.4], score: 0.99, embedding: Array.from({ length: 16 }, (_, d) => (d === 1 ? 1 : 0.01 * d)) }]));\n`);
    process.env.MW_FACE_CMD = `"${process.execPath}" "${stub}"`;
    b = await box(dir, tmp("fdesk-state"));
    const c = client(b.url);
    await c.req("setup", { code: b.setupCode, passcode: PASS, name: "Owner" });
    for (const p of plates) {
      const intake = Array.from({ length: 12 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
      await c.upload(intake, p, fx(p));
      assert.equal((await c.req("ingest", { intake })).body.ok, true);
    }
    await c.req("faces-scan", {});
    for (let i = 0; i < 100 && (await c.req("faces")).body.job?.state === "working"; i++) await new Promise((ok) => setTimeout(ok, 100));
    browser = await chromium.launch({ executablePath });
  });
  after(async () => {
    await browser?.close();
    b?.server.close();
    delete process.env.MW_FACE_CMD;
  });

  it("the Queue says so, the owner names the group once, and can take a face out or forget", async () => {
    const page = await browser.newPage({ viewport: { width: 900, height: 1100 } });
    page.on("dialog", (d) => d.accept());
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${b.url}/desk/`);
    await page.getByLabel("Passcode").fill(PASS);
    await page.getByLabel(/Your name/).fill("Owner");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.goto(`${b.url}/desk/#/queue`);
    await page.locator("#faces-note-link").waitFor();
    assert.match(await page.locator("#faces-note").innerText(), /suggestion about people in your photographs|suggestions about people/);
    await page.locator("#faces-note-link").click();
    await page.getByText("These 3 photographs show the same person. Who is it?").waitFor();
    assert.equal(await page.locator(".face-crop").count(), 3, "three face crops, shown in the desk");
    assert.match(await page.locator("main").innerText(), /It never names anyone itself/);
    await page.getByPlaceholder("Who is it?").fill("Samuel");
    await page.locator("[data-name]").click();
    await page.locator('[data-person]').waitFor();
    assert.match(await page.locator("[data-person]").innerText(), /Samuel\s+3 photographs\. Private: not shown to visitors\./);
    await page.locator("[data-person] button", { hasText: "Not them" }).first().click();
    await page.getByText("2 photographs").waitFor();
    await page.locator("[data-forget]").click();
    assert.match(await page.locator("[data-forget-dialog]").innerText(), /This cannot be undone: there is no undo window/);
    assert.match(await page.locator("[data-forget-dialog]").innerText(), /2 photographs/);
    await page.locator("[data-forget-data]").click();
    await page.getByText("No one yet.").waitFor();
    assert.deepEqual(errors, []);
    await page.close();
  });
});
