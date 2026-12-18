/**
 * Easier pairing, and MW-OVS-005. The desk draws a QR picture of the pairing
 * link (and one of the certificate link), the phone scans it, taps once, and uses
 * its fingerprint; six digits are the fallback. A phone signed in with the passcode
 * and not paired is told so and how to pair; the laptop and a paired phone are not.
 */
import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import jsQRModule from "jsqr";
import { chromium, type Browser, type Page } from "playwright-core";
import { box, client, type Box } from "./admin/box.ts";
import { executablePath, noBrowser } from "./admin/browser.ts";
import { Pairing } from "../src/serve/devices.ts";
import { freshMuseum, tmp } from "./helpers.ts";

const jsQR = ((jsQRModule as unknown as { default?: unknown }).default ?? jsQRModule) as (d: Uint8ClampedArray, w: number, h: number) => { data: string } | null;
process.env.MW_VAULT_FAST = "1";
const PASS = "owner passcode ok";

describe("the pairing code is six digits and exact", () => {
  it("six digits, once, three wrong tries close it, and a longer entry that starts right is wrong", () => {
    const p = new Pairing();
    const w = p.start("Owner", "t");
    assert.match(w.code, /^\d{3}-\d{3}$/);
    const digits = w.code.replace("-", "");
    assert.equal(p.claim(digits + "9"), undefined, "seven digits is not the code");
    assert.equal(p.claim(digits.slice(0, 5)), undefined, "five digits is not the code");
    assert.equal(p.isOpen, true);
    const q = new Pairing();
    const v = q.start("Owner", "t");
    assert.ok(q.claim(v.code), "the code with its dash works");
    assert.equal(q.claim(v.code), undefined, "once");
    assert.equal(q.refusal(v.code), "This code has already been used. Ask for a new code on the laptop.");
    assert.equal(q.refusal("999999"), "This code belongs to another box, or was typed wrong. Ask for a new code on the laptop.");
    assert.deepEqual(q.stats(), { tried: 2, claimed: 1, refused: 1, closedByTries: 0 });
    let t = 0;
    const e = new Pairing(() => t);
    const x = e.start("Owner", "t", 1000);
    t = 5000;
    assert.equal(e.claim(x.code), undefined);
    assert.equal(e.refusal(x.code), "This code has expired. Ask for a new code on the laptop.");
    const g = new Pairing();
    const y = g.start("Owner", "t");
    g.claim("000000"); g.claim("000001"); g.claim("000002");
    assert.equal(g.stats().closedByTries, 1, "three wrong tries close the window and are counted");
    assert.equal(g.claim(y.code), undefined);
  });
});

describe("QR pairing and the unpaired-phone card, in Chromium", { skip: noBrowser }, () => {
  let b: Box;
  let browser: Browser;
  before(async () => {
    b = await box(freshMuseum("pqr"), tmp("pqr-state"), { clientOf: (req) => String(req.headers["x-test-client"] ?? req.socket.remoteAddress), thisComputer: (req) => !req.headers["x-test-client"] });
    const c = client(b.url);
    await c.req("setup", { code: b.setupCode, passcode: PASS, name: "Owner" });
    await c.req("vault-init", { passcode: PASS });
    browser = await chromium.launch({ executablePath });
  });
  after(async () => {
    await browser?.close();
    b?.server.close();
  });
  const signIn = async (p: Page) => {
    await p.goto(`${b.url}/desk/`);
    await p.getByLabel("Passcode").fill(PASS);
    await p.getByLabel(/Your name/).fill("Owner");
    await p.getByRole("button", { name: "Sign in" }).click();
    await p.locator("#nav").waitFor();
  };

  it("the picture decodes to the pairing link, and following it needs no typing: the code is already in", async () => {
    const ctx = await browser.newContext({ viewport: { width: 1000, height: 1100 } });
    const page = await ctx.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await signIn(page);
    await page.locator('#nav a[data-tab="phones"]').click();
    await page.getByRole("button", { name: "Add a phone" }).first().click();
    await page.locator("#pair-qr").waitFor();
    const code = (await page.locator("#pair-code").innerText()).trim();
    assert.match(code, /^\d{3}-\d{3}$/);
    const decoded = await page.evaluate(() => {
      const c = document.getElementById("pair-qr") as HTMLCanvasElement;
      const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height);
      return { w: c.width, h: c.height, data: Array.from(d.data) };
    });
    const hit = jsQR(new Uint8ClampedArray(decoded.data), decoded.w, decoded.h);
    assert.ok(hit, "a phone's camera could read it");
    assert.equal(hit.data, `${b.url}/desk/#/pair/${code}`);
    // The phone opens that link: the code field is hidden, the single button is there.
    const phone = await (await browser.newContext({ viewport: { width: 390, height: 780 }, isMobile: true })).newPage();
    await phone.goto(hit.data);
    await phone.reload();
    assert.equal(await phone.locator("#pair-code-input").isVisible(), false, "no code to type");
    assert.match(await phone.locator("#pair-intro").innerText(), /came with the picture you scanned/);
    assert.equal(await phone.getByRole("button", { name: "Pair this phone" }).isVisible(), true);
    assert.deepEqual(errors, []);
    await ctx.close();
  });

  it("a phone signed in with the passcode is told how to pair; the laptop and a paired phone are not (MW-OVS-005)", async () => {
    const laptop = await (await browser.newContext()).newPage();
    await signIn(laptop);
    await laptop.waitForTimeout(400);
    assert.equal(await laptop.locator("#unpaired-card").count(), 0, "not on the laptop");

    const pctx = await browser.newContext({ viewport: { width: 390, height: 780 }, isMobile: true, extraHTTPHeaders: { "x-test-client": "192.168.1.50" } });
    const phone = await pctx.newPage();
    await signIn(phone);
    await phone.locator("#unpaired-card").waitFor();
    assert.match(await phone.locator("#unpaired-card").innerText(), /This phone isn't paired yet/);
    assert.match(await phone.locator("#unpaired-card").innerText(), /name the laptop shows/);
    await phone.locator("#unpaired-code").fill("123456");
    await phone.locator("#unpaired-go").click();
    await phone.locator("#pair-intro").waitFor();
    assert.match(phone.url(), /#\/pair\/123456$/);

    // A phone that already holds a saved pairing is not nagged.
    await phone.evaluate(() => new Promise<void>((ok) => { const r = indexedDB.open("mw-phone", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => { const t = r.result.transaction("kv", "readwrite"); t.objectStore("kv").put({ cred: "x" }, "device"); t.oncomplete = () => ok(); }; }));
    await phone.goto(`${b.url}/desk/#/queue`);
    await phone.reload();
    await phone.locator("#nav").waitFor();
    await phone.waitForTimeout(400);
    assert.equal(await phone.locator("#unpaired-card").count(), 0, "not on a paired phone");
    await pctx.close();
  });
});
