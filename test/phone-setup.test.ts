/**
 * The phone setup page (secure address, option A). Each test names what it
 * guards: the Desk or API reachable through the plain-HTTP page, a
 * certificate installed that is not the one the computer showed, a public
 * address reaching the box.
 */
import assert from "node:assert/strict";
import { createHash, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { EventEmitter } from "node:events";
import type { Server } from "node:http";
import { createServer as createHttpsServer } from "node:https";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser } from "playwright-core";
import { executablePath, noBrowser } from "./admin/browser.ts";
import { box, client, type Box } from "./admin/box.ts";
import { createBootstrap, privateOnly, privateRemote } from "../src/serve/bootstrap.ts";
import { localTls } from "../src/serve/tls.ts";
import { freshMuseum, tmp } from "./helpers.ts";

const PASS = "owner passcode ok";

describe("the page's own SHA-256 (a fingerprint check that disagrees with the computer's)", () => {
  it("matches Node's on empty, block-edge and certificate-sized input", () => {
    const src = readFileSync(new URL("../src/serve/bootstrap.ts", import.meta.url), "utf8");
    const fn = src.match(/function sha256\(bytes\) \{[\s\S]*?\n  \}\n  function params/)![0].replace(/\n  function params$/, "");
    const sha = new Function(`${fn}; return sha256;`)() as (b: number[]) => string;
    for (const n of [0, 1, 55, 56, 63, 64, 65, 119, 120, 400, 1000]) {
      const b = Array.from({ length: n }, (_, i) => (i * 7 + 1) & 255);
      assert.equal(sha(b), createHash("sha256").update(Buffer.from(b)).digest("hex"), `${n} bytes`);
    }
  });
});

describe("the phone setup page serves three things and nothing else", () => {
  let server: Server;
  let url: string;
  let ca: string;
  before(async () => {
    ca = localTls(tmp("ps-ca"), ["mill.local"], ["192.168.1.20"]).ca;
    server = createBootstrap({ ca });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  });
  after(() => server.close());

  it("serves the page, its script and the public certificate, with no cookie and no caching", async () => {
    for (const p of ["/", "/setup", "/setup.js", "/ca.crt"]) {
      const r = await fetch(url + p);
      assert.equal(r.status, 200, p);
      assert.equal(r.headers.get("cache-control"), "no-store");
      assert.equal(r.headers.get("set-cookie"), null);
      assert.equal(r.headers.get("referrer-policy"), "no-referrer");
      assert.match(r.headers.get("content-security-policy") ?? "", /default-src 'none'/);
    }
    assert.equal(await (await fetch(`${url}/ca.crt`)).text(), ca);
  });

  it("the Desk and its API are not reachable through it (the Desk through the plain page)", async () => {
    for (const p of ["/desk/", "/desk/api/state", "/desk/api/session", "/desk/ca.crt", "/api/cite/search?q=a", "/api/mcp", "/data/museum.json", "/../etc/passwd", "/%2e%2e/secret", "/setup/../desk/api/state", "/private/audit.log"]) {
      const r = await fetch(url + p);
      assert.equal(r.status === 404 || (r.status === 200 && p.startsWith("/setup/..")), true, `${p} gave ${r.status}`);
      const t = await r.text();
      assert.doesNotMatch(t, /museum|passcode|register/i, `${p} leaked words`);
    }
    for (const m of ["POST", "PUT", "DELETE"]) assert.equal((await fetch(`${url}/setup`, { method: m, body: "x" })).status, 405, m);
  });

  it("only private-network callers are served; a public address is dropped (a public address reaching the box)", () => {
    for (const a of ["127.0.0.1", "10.1.2.3", "172.16.0.9", "192.168.1.50", "::1", "::ffff:192.168.1.5", "fe80::1", "fd12::1", "169.254.1.1"]) assert.equal(privateRemote(a), true, a);
    for (const a of ["8.8.8.8", "172.32.0.1", "100.64.0.1", "2001:db8::1", "::ffff:8.8.8.8", undefined, ""]) assert.equal(privateRemote(a), false, String(a));
    const fake = new EventEmitter() as Server;
    privateOnly(fake);
    const dropped: string[] = [];
    fake.emit("connection", { remoteAddress: "8.8.8.8", destroy: () => dropped.push("public") });
    fake.emit("connection", { remoteAddress: "192.168.1.9", destroy: () => dropped.push("private") });
    assert.deepEqual(dropped, ["public"]);
  });
});

describe("the setup page checks the certificate against the fingerprint on the computer's screen, in Chromium", { skip: noBrowser }, () => {
  let server: Server;
  let url: string;
  let fp: string;
  let browser: Browser;
  before(async () => {
    const ca = localTls(tmp("ps-ca2"), ["mill.local"], ["192.168.1.20"]).ca;
    fp = new X509Certificate(ca).fingerprint256.replace(/:/g, "").toLowerCase();
    server = createBootstrap({ ca });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    browser = await chromium.launch({ executablePath });
  });
  after(async () => {
    await browser?.close();
    server.close();
  });
  const open = async (hash: string, ua?: string, trusting = false) => {
    const ctx = await browser.newContext({ ...(ua ? { userAgent: ua } : {}), ...(trusting ? { ignoreHTTPSErrors: true } : {}) });
    const page = await ctx.newPage();
    await page.goto(`${url}/setup${hash}`);
    return page;
  };

  it("a matching fingerprint shows the one sentence and the install steps for an Android phone", async () => {
    const page = await open(`#c=123456&f=${fp}&to=${encodeURIComponent("https://mill.local:8787")}`, "Mozilla/5.0 (Linux; Android 14; Pixel 8) Chrome/120 Mobile");
    await page.waitForFunction(() => /ask once to trust this box/.test(document.getElementById("msg")?.textContent ?? ""));
    assert.match(await page.locator("#msg").innerText(), /After that, fingerprint only\./);
    assert.match(await page.locator("#steps").innerText(), /CA certificate[\s\S]*Install anyway/);
    assert.equal(await page.locator('a[href="/ca.crt"]').count(), 1);
    assert.equal(page.url().includes("123456"), false, "the code is taken out of the address bar");
    await page.close();
  });

  it("a fingerprint that does not match stops plainly and offers nothing to install (a certificate that is not the one shown)", async () => {
    const wrong = fp.replace(/^./, fp[0] === "a" ? "b" : "a");
    const page = await open(`#c=123456&f=${wrong}&to=${encodeURIComponent("https://mill.local:8787")}`);
    await page.waitForFunction(() => /isn't the certificate your computer showed/.test(document.getElementById("msg")?.textContent ?? ""));
    assert.match(await page.locator("#msg").innerText(), /Do not install it/);
    assert.equal(await page.locator("#steps").isVisible(), false);
    assert.equal(await page.locator('a[href="/ca.crt"]').count(), 0, "no download link is offered");
    await page.close();
  });

  it("a page opened without the picture's details, or pointed anywhere but https, does nothing", async () => {
    for (const hash of ["", `#c=1&f=${fp}&to=${encodeURIComponent("http://evil.example")}`, `#c=1&f=${fp}`]) {
      const page = await open(hash);
      await page.waitForFunction(() => /scanning the picture/.test(document.getElementById("msg")?.textContent ?? ""));
      assert.equal(await page.locator('a[href="/ca.crt"]').count(), 0);
      await page.close();
    }
  });

  it("when the phone does not trust the address yet, it says so and does not go on", async () => {
    const page = await open(`#c=123456&f=${fp}&to=${encodeURIComponent("https://127.0.0.1:1")}`);
    await page.waitForFunction(() => document.querySelector("#steps button"));
    await page.locator("#steps button").click();
    await page.waitForFunction(() => /couldn't confirm it from here/.test(document.getElementById("msg")?.textContent ?? ""));
    assert.match(page.url(), /\/setup$/);
    assert.match((await page.locator("#steps a:not([download])").getAttribute("href")) ?? "", /^https:\/\/127\.0\.0\.1:1\/desk\/#\/pair\/123456$/, "a link to open the pairing address directly is offered");
    await page.close();
  });
});

describe("the setup page tells a name it can't find from a certificate it doesn't trust", () => {
  it("trusts the certificate but can't resolve the box's name: says so, not 'doesn't trust it' (the real-phone failure of 2026-12-17)", { skip: noBrowser }, async () => {
    const tls = localTls(tmp("ps-ca4"), ["mill.local"], ["127.0.0.1"]);
    const https = createHttpsServer({ cert: tls.cert, key: tls.key }, (_q, r) => { r.writeHead(200, { "access-control-allow-origin": "*" }); r.end("{}"); });
    await new Promise<void>((ok) => https.listen(0, "127.0.0.1", ok));
    const port = (https.address() as { port: number }).port;
    const boot = createBootstrap({ ca: tls.ca });
    await new Promise<void>((ok) => boot.listen(0, "127.0.0.1", ok));
    const browser = await chromium.launch({ executablePath });
    try {
      const fp = new X509Certificate(tls.ca).fingerprint256.replace(/:/g, "").toLowerCase();
      const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
      const page = await ctx.newPage();
      await page.goto(`http://127.0.0.1:${(boot.address() as { port: number }).port}/setup#c=123456&f=${fp}&to=${encodeURIComponent(`https://mill.local:${port}`)}`);
      await page.waitForFunction(() => document.querySelector("#steps button"));
      await page.locator("#steps button").click();
      await page.waitForFunction(() => /can't find this computer by its name/.test(document.getElementById("msg")?.textContent ?? ""));
      assert.match(await page.locator("#msg").innerText(), /mill\.local/);
      assert.doesNotMatch(await page.locator("#msg").innerText(), /doesn't trust/);
    } finally {
      await browser.close();
      https.close();
      boot.close();
    }
  });
});

describe("pair-open carries the setup picture's address, the code and the fingerprint", () => {
  let b: Box;
  const fpOf = (ca: string) => new X509Certificate(ca).fingerprint256.replace(/:/g, "").toLowerCase();
  const tls = localTls(tmp("ps-ca3"), ["mill.local"], ["192.168.1.20"]);
  before(async () => {
    b = await box(freshMuseum("ps-pair"), tmp("ps-pair-state"), { bootstrap: () => ({ url: "http://192.168.1.20:8788", fingerprint: fpOf(tls.ca), https: "https://mill.local:8787" }) });
    const c = client(b.url);
    await c.req("setup", { code: b.setupCode, passcode: PASS, name: "Owner" });
    await c.req("vault-init", { passcode: PASS });
  });
  after(() => b.server.close());

  it("the setup address has the digits and the fingerprint, and no passcode, key or session", async () => {
    const c = client(b.url);
    await c.req("login", { passcode: PASS, name: "Owner" });
    const w = (await c.req("pair-open", {})).body;
    assert.equal(w.ok, true, JSON.stringify(w));
    const u = new URL(w.setupUrl);
    assert.equal(u.origin, "http://192.168.1.20:8788");
    const h = new URLSearchParams(u.hash.slice(1));
    assert.equal(h.get("c"), w.code.replace(/\D/g, ""));
    assert.equal(h.get("f"), fpOf(tls.ca));
    assert.equal(h.get("to"), "https://mill.local:8787");
    assert.doesNotMatch(w.setupUrl, new RegExp(PASS.replace(/ /g, "[ %20+]")));
  });
});

describe("the setup page's check reaches the real desk across http and https (real phone, 2026-12-18)", () => {
  it("the check passes against the desk's own secure address: the desk's cross-site policy no longer blocks it (Chrome refused the answer, so a trusted phone read 'doesn't trust it')", { skip: noBrowser }, async () => {
    const tls = localTls(tmp("ps-ca5"), ["mill.local"], ["127.0.0.1"]);
    const { createMuseumServer } = await import("../src/serve/server.ts");
    const { server } = createMuseumServer({ museum: freshMuseum("ps-real"), state: tmp("ps-real-state"), quiet: true, tls: { cert: tls.cert, key: tls.key, ca: tls.ca } });
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    const port = (server.address() as { port: number }).port;
    const boot = createBootstrap({ ca: tls.ca });
    await new Promise<void>((ok) => boot.listen(0, "127.0.0.1", ok));
    const browser = await chromium.launch({ executablePath });
    try {
      const fp = new X509Certificate(tls.ca).fingerprint256.replace(/:/g, "").toLowerCase();
      const ctx = await browser.newContext({ ignoreHTTPSErrors: true });
      const page = await ctx.newPage();
      await page.goto(`http://127.0.0.1:${(boot.address() as { port: number }).port}/setup#c=123456&f=${fp}&to=${encodeURIComponent(`https://127.0.0.1:${port}`)}`);
      await page.waitForFunction(() => document.querySelector("#steps button"));
      await page.locator("#steps button").click();
      await page.waitForURL(/^https:\/\/127\.0\.0\.1:\d+\/desk\//, { timeout: 8000 });
    } finally {
      await browser.close();
      server.close();
      boot.close();
    }
  });
});
