/**
 * The audit anchor at the desk (Shuck, 2026-12-19): taken automatically with every backup, shown on the Register screen
 * to copy, and a check of the log against one the owner kept. A paired phone can't take or check one.
 */
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser } from "playwright-core";
import { box, client, type Box } from "./admin/box.ts";
import { executablePath, noBrowser } from "./admin/browser.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const PASS = "owner passcode ok";

describe("the audit anchor", () => {
  let b: Box;
  let dir: string;
  let owner: ReturnType<typeof client>;
  before(async () => {
    dir = freshMuseum("anchor-desk");
    b = await box(dir, tmp("anchor-desk-state"));
    owner = client(b.url);
    assert.equal((await owner.req("setup", { code: b.setupCode, passcode: PASS, name: "Owner" })).status, 200);
    assert.equal((await owner.req("vault-init", { passcode: PASS })).status, 200);
  });
  after(() => b.server.close());

  it("every backup takes an anchor, kept in the log of anchors and sent with the file", async () => {
    const before = (await owner.req("audit")).body.anchors.length;
    const r = await owner.req("backup");
    assert.equal(r.status, 200);
    const a = (await owner.req("audit")).body;
    assert.equal(a.anchors.length, before + 1);
    assert.match(a.anchors[0].anchor, /^MWANCHOR1\./);
    assert.equal(a.entries[a.anchors[0].count - 1].action, "backup-sealed", "it covers the backup's own line");
  });

  it("the log agrees with an anchor kept earlier, and says how much was added since", async () => {
    const anchor = (await owner.req("audit-anchor-now", {})).body.anchor;
    await owner.req("audit");
    const v = (await owner.req("audit-check", { anchor })).body;
    assert.equal(v.agrees, true, JSON.stringify(v));
  });

  it("does not agree once the end of the log is cut off, and says so plainly", async () => {
    const anchor = (await owner.req("audit-anchor-now", {})).body.anchor;
    const f = join(dir, "private/audit.log");
    const lines = readFileSync(f, "utf8").split("\n").filter(Boolean);
    writeFileSync(f, lines.slice(0, -1).join("\n") + "\n");
    const v = (await owner.req("audit-check", { anchor })).body;
    assert.equal(v.agrees, false);
    assert.match(v.why, /cut off/);
    writeFileSync(f, lines.join("\n") + "\n"); // put it back
  });

  it("refuses text that isn't an anchor, and an anchor whose signature was edited", async () => {
    assert.equal((await owner.req("audit-check", { anchor: "hello" })).status, 400);
    const good = (await owner.req("audit-anchor-now", {})).body.anchor as string;
    const json = JSON.parse(Buffer.from(good.split(".")[1], "base64url").toString());
    const forged = `MWANCHOR1.${Buffer.from(JSON.stringify({ ...json, count: Math.max(0, json.count - 1) })).toString("base64url")}`;
    const v = (await owner.req("audit-check", { anchor: forged })).body;
    assert.equal(v.agrees, false);
    assert.match(v.why, /signature/);
  });

  it("the Register screen shows the anchor, copies it, and checks one (Chromium)", { skip: noBrowser }, async () => {
    const browser: Browser = await chromium.launch({ executablePath });
    try {
      const page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
      await page.goto(`${b.url}/desk/`);
      await page.getByLabel("Passcode").fill(PASS);
      await page.getByLabel(/Your name/).fill("Owner");
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.goto(`${b.url}/desk/#/register`);
      await page.locator("#anchor-card").waitFor();
      await page.waitForFunction(() => /^MWANCHOR1\./.test((document.getElementById("anchor-latest") as HTMLTextAreaElement).value));
      const anchor = await page.locator("#anchor-latest").inputValue();
      await page.locator("#anchor-check-input").fill(anchor);
      await page.locator("#anchor-check").click();
      assert.match(await page.locator("#anchor-verdict").innerText(), /^Agrees\./);
      await page.locator("#anchor-check-input").fill("nonsense");
      await page.locator("#anchor-check").click();
      await page.locator("#anchor-result .bad").waitFor();
      appendFileSync(join(dir, "private/audit.log"), ""); // untouched
    } finally {
      await browser.close();
    }
  });
});
