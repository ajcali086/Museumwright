/**
 * MW-DEFECT-002: turning phone access on sat at "Turning on…" with no address
 * and no error. A switch that cannot happen puts the old listener back and says
 * why; a request that is never answered ends, in plain words, and gives the
 * button back.
 */
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser } from "playwright-core";
import { switchPhone } from "../src/app.ts";
import type { AppHooks } from "../src/serve/appinfo.ts";
import { box, type Box } from "./admin/box.ts";
import { executablePath, noBrowser } from "./admin/browser.ts";
import { stubModel, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";

describe("switching the listener", () => {
  it("puts the old listener back and says why when the new one will not open", async () => {
    const calls: string[] = [];
    const r = await switchPhone(true, false, {
      port: 8787,
      close: async () => void calls.push("close"),
      listen: async (phone) => {
        calls.push(`listen ${phone ? "network" : "this computer"}`);
        if (phone) throw Object.assign(new Error("listen EADDRINUSE: address already in use 0.0.0.0:8787"), { code: "EADDRINUSE" });
      },
    });
    assert.equal(r.ok, false);
    assert.match((r as { problem: string }).problem, /Another program is using port 8787/);
    assert.deepEqual(calls, ["close", "listen network", "listen this computer"], "the desk is back where it was");
  });
  it("names a blocked network in plain words, and a success is a success", async () => {
    const blocked = await switchPhone(true, false, { port: 1, close: async () => {}, listen: async (p) => { if (p) throw Object.assign(new Error("EACCES"), { code: "EACCES" }); } });
    assert.match((blocked as { problem: string }).problem, /firewall question|security program/);
    assert.deepEqual(await switchPhone(true, false, { port: 1, close: async () => {}, listen: async () => {} }), { ok: true });
  });
});

describe("turning phone access on, at the desk, in Chromium", { skip: noBrowser }, () => {
  let b: Box;
  let browser: Browser;
  let model: Awaited<ReturnType<typeof stubModel>>;
  let problem: string | undefined;
  const PASS = "a long passcode here";
  before(async () => {
    model = await stubModel([], () => ({ fields: [] }));
    process.env.MW_MODEL_URL = model.url;
    const hooks: AppHooks = {
      version: "9.9.9", build: "abc123", dataDir: "/x/Collection", logFile: "/x/log", boxName: "mill.local", setBoxName() {}, port: () => 8787, phone: () => false, addresses: () => [], ocr: () => false, git: () => true,
      warnings: () => [], update: () => null, stop() {}, backupsDir: join(tmp("ps-b"), "B"), startAtLogin: () => false, setStartAtLogin() {},
      setPhone: async () => void (problem = "Another program is using port 8787, so Museumwright could not open it to the network."),
      phoneProblem: () => problem,
    };
    const dir = join(tmp("ps-museum"), "Collection");
    mkdirSync(join(dir, ".."), { recursive: true });
    b = await box(dir, tmp("ps-state"), { app: hooks });
    browser = await chromium.launch({ executablePath });
  });
  after(async () => {
    await browser?.close();
    b?.server.close();
    model?.server.close();
    delete process.env.MW_MODEL_URL;
  });
  it("the Phones page carries the switch above Add a phone, and Add a phone waits with one plain line (a code shown to a phone that cannot reach the desk)", async () => {
    const owner = await ownerSession(b, PASS);
    const page = await browser.newPage({ viewport: { width: 520, height: 1400 } });
    await owner(page);
    await page.goto(`${b.url}/desk/#/phones`);
    await page.locator("#phone-card").waitFor();
    assert.equal(await page.locator("#add-phone").isDisabled(), true);
    assert.match(await page.locator("#add-phone-blocked").innerText(), /Turn on phone access above first/);
    const order = await page.evaluate(() => ["phone-card", "add-phone", "phones-asleep"].map((id) => document.getElementById(id)!.compareDocumentPosition(document.getElementById("phones-asleep")!) & Node.DOCUMENT_POSITION_FOLLOWING || id === "phones-asleep"));
    assert.deepEqual(order.map(Boolean), [true, true, true], "the switch and Add a phone come before the asleep note");
    assert.ok((await page.locator("#phone-card").boundingBox())!.y < (await page.locator("#add-phone").boundingBox())!.y, "the switch is above Add a phone");
    await page.close();
  });
  it("when the switch cannot happen, the desk says why and gives the button back (it does not sit at Turning on…)", async () => {
    const owner = await ownerSession(b, PASS);
    const page = await browser.newPage({ viewport: { width: 520, height: 1100 } });
    await owner(page);
    await page.goto(`${b.url}/desk/#/status`);
    await page.getByRole("heading", { name: "The archive is running" }).waitFor();
    await page.locator("#phone-pass").fill(PASS);
    await page.locator("#phone-on").click();
    await page.locator("#toast, #say, .toast, [role=status]").first().waitFor({ timeout: 15000 }).catch(() => undefined);
    await page.waitForFunction(() => /Another program is using port 8787/.test(document.body.innerText), null, { timeout: 15000 });
    assert.equal(await page.locator("#phone-on").isDisabled(), false, "the button is back");
    assert.match(await page.locator("#phone-on").innerText(), /Turn on phone access/);
    await page.close();
  });

  it("when Museumwright never answers the request, the desk says so within its time limit and gives the button back", async () => {
    problem = undefined;
    const owner = await ownerSession(b, PASS);
    const page = await browser.newPage({ viewport: { width: 520, height: 1100 } });
    await page.addInitScript(() => void ((globalThis as any).mwCallTimeoutMs = 1200)); // before the first page load
    await owner(page);
    await page.goto(`${b.url}/desk/#/status`);
    await page.getByRole("heading", { name: "The archive is running" }).waitFor();
    await page.route("**/desk/api/app-phone", () => undefined); // the request is taken and never answered
    await page.locator("#phone-pass").fill(PASS);
    await page.locator("#phone-on").click();
    await page.waitForFunction(() => /Museumwright did not answer in 1 second/.test(document.body.innerText), null, { timeout: 10000 });
    assert.equal(await page.locator("#phone-on").isDisabled(), false, "the button is back");
    await page.close();
  });
  it("a phone switch that fails while the listener is rebuilt shows the reason, not a dead secure page (MW-DEFECT-002-B)", async () => {
    problem = undefined;
    const owner = await ownerSession(b, PASS);
    const page = await browser.newPage({ viewport: { width: 520, height: 1100 } });
    const secure: string[] = [];
    await page.route(/^https:/, (r) => (secure.push(r.request().url()), r.abort()));
    await owner(page);
    await page.goto(`${b.url}/desk/#/status`);
    await page.getByRole("heading", { name: "The archive is running" }).waitFor();
    // The box answers, then is silent for one look (nothing listening for a moment), then answers again with the reason.
    let looks = 0;
    await page.route("**/desk/api/app", (r) => {
      looks++;
      if (looks === 2) return r.abort();
      const body = JSON.stringify({ ok: true, app: true, phone: false, ...(looks >= 3 ? { phoneProblem: "Another program is using port 8787, so Museumwright could not open it to the network." } : {}) });
      return r.fulfill({ status: 200, contentType: "application/json", body });
    });
    await page.route("**/desk/api/app-phone", (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ok: true, phone: true, summary: "Phone access is on." }) }));
    await page.locator("#phone-pass").fill(PASS);
    await page.locator("#phone-on").click();
    await page.waitForFunction(() => /Phone access did not turn on\. Another program is using port 8787/.test(document.body.innerText), null, { timeout: 15000 });
    assert.deepEqual(secure, [], "it did not go to the secure address");
    assert.equal(await page.locator("#phone-on").isDisabled(), false);
    await page.close();
  });
});

/** The owner, set up through the first-run wizard's own route and signed in; returns a function that signs a page in. */
async function ownerSession(b: Box, passcode: string) {
  const { client } = await import("./admin/box.ts");
  const c = client(b.url);
  const first = await fetch(`${b.url}/desk/api/first-run`).then((r) => r.json() as Promise<{ configured: boolean }>);
  if (!first.configured) {
    const done = await fetch(`${b.url}/desk/api/first-run`, { method: "POST", headers: { "content-type": "application/json", "x-mw-desk": "1", origin: b.url }, body: JSON.stringify({ title: "Test archive", passcode, name: "Owner", pack: "general" }) });
    assert.equal(done.status, 200, await done.text());
  }
  void c;
  return async (page: import("playwright-core").Page) => {
    await page.goto(`${b.url}/desk/`);
    await page.getByLabel("Passcode").fill(passcode);
    await page.getByLabel(/Your name/).fill("Owner");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.waitForTimeout(300);
  };
}
