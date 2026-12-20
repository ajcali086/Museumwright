/**
 * 0.1.16 defect list (2026-12-20), the parts a person sees: the Site warning and its bulk decision, Add that
 * stays off until there is something to add, and a Check that says what it did not look at.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser, type Page } from "playwright-core";
import { box, type Box } from "./admin/box.ts";
import { executablePath, noBrowser } from "./admin/browser.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const PASS = "owner passcode ok";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");

describe("the desk, after the 0.1.16 retest", { skip: noBrowser }, () => {
  let b: Box;
  let browser: Browser;
  let page: Page;
  const errors: string[] = [];
  before(async () => {
    const dir = freshMuseum("defects-1220");
    write(dir, "src/model/records/r-0001.json", { id: "r-0001", kind: "document", title: "Verified plain", held: true, status: "verified", passages: [{ id: "p1", text: "A mill." }] });
    write(dir, "src/model/records/r-0002.json", { id: "r-0002", kind: "document", title: "Her children, named", held: true, status: "unverified", passages: [{ id: "p1", text: "Her daughter Ann." }] });
    write(dir, "src/model/records/r-0003.json", { id: "r-0003", kind: "document", title: "Dog tag found", held: true, status: "verified", passages: [{ id: "p1", text: "Dog tag, 1943." }] });
    for (const a of [["init", "-q", "-b", "main"], ["add", "-A"], ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qm", "fx"]]) execFileSync("git", a, { cwd: dir, stdio: "pipe" });
    b = await box(dir, tmp("defects-1220-state"));
    browser = await chromium.launch({ executablePath });
    page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${b.url}/desk/`);
    await page.getByLabel("Setup code").fill(b.setupCode);
    await page.getByLabel(/Choose a passcode/).fill(PASS);
    await page.getByLabel(/Your name/).fill("Owner");
    await page.getByRole("button", { name: "Set up" }).click();
    await page.locator("#nav").waitFor();
  });
  after(async () => {
    assert.deepEqual(errors, [], "no page errors"); await browser?.close(); b?.server.close(); });

  it("Home and Site warn that visitors can see records nobody decided on, with the list, before anything is sent", async () => {
    await page.goto(`${b.url}/desk/#/home`);
    await page.locator("#home-exposure").waitFor();
    await page.goto(`${b.url}/desk/#/site`);
    await page.getByRole("alert").waitFor();
    const text = await page.getByRole("alert").innerText();
    assert.match(text, /1 of the 2 records/);
    assert.match(text, /r-0003[\s\S]*dog tag/i);
    assert.match(await page.locator("#held-back").innerText(), /1 unverified record is kept off the visitor view/);
    assert.match(text, /Nothing is sent to GitHub until you decide/);
  });

  it("keeping them off needs a yes, and then the warning is gone and the records are private", async () => {
    page.once("dialog", (d) => d.accept());
    await page.getByRole("button", { name: /Keep all 1 off the visitor view/ }).click();
    await page.locator("#notice.ok").waitFor({ timeout: 30_000 });
    await page.getByRole("alert").waitFor({ state: "detached" });
  });

  it("Add keeps its buttons off while there is nothing to add", async () => {
    await page.goto(`${b.url}/desk/#/add`);
    await page.locator("#upload-go").waitFor();
    assert.equal(await page.locator("#upload-go").isDisabled(), true);
    assert.equal(await page.locator("#pull-go").isDisabled(), true);
    await page.locator("input[name=url]").fill("https://example.org/post");
    assert.equal(await page.locator("#pull-go").isDisabled(), false);
    // Both forms offer to suggest names, or neither: one default.
    assert.equal(await page.locator("form input[name=propose]").evaluateAll((els) => (els as HTMLInputElement[]).map((e) => e.checked)).then((a) => new Set(a).size), 1);
  });

  it("Check says what its tick means and what it did not look at", async () => {
    await page.goto(`${b.url}/desk/#/check`);
    const t = await page.locator("#check-ok").innerText();
    assert.match(t, /structure check passes/);
    assert.match(t, /does not mean the records are true/);
    assert.match(t, /2 of 3 are marked verified/);
  });
});
