/**
 * DNS rebinding: a page on an attacker's name reaches this box from the owner's
 * own browser, with Host and Origin agreeing on that name. The box answers only
 * to names it serves, so the setup wizard can't be finished by such a page.
 */
import assert from "node:assert/strict";
import { request } from "node:http";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, type Box } from "./admin/box.ts";
import type { AppHooks } from "../src/serve/appinfo.ts";
import { tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";

const send = (b: Box, method: string, path: string, host: string, body?: object, extra: Record<string, string> = {}) =>
  new Promise<{ status: number; text: string }>((ok, fail) => {
    const u = new URL(b.url);
    const data = body ? JSON.stringify(body) : undefined;
    const r = request({ host: "127.0.0.1", port: u.port, method, path, headers: { host, ...(data ? { "content-type": "application/json", "content-length": Buffer.byteLength(data) } : {}), ...extra } }, (res) => {
      let t = "";
      res.on("data", (c) => (t += c));
      res.on("end", () => ok({ status: res.statusCode ?? 0, text: t }));
    });
    r.on("error", fail);
    r.end(data);
  });

describe("the box answers only to its own names", () => {
  let b: Box;
  before(async () => {
    const hooks: AppHooks = {
      version: "9.9.9", build: "abc", dataDir: "/x", logFile: "/x/log", boxName: "mill.local", setBoxName() {}, port: () => 8787, phone: () => false, addresses: () => [], ocr: () => false, git: () => true,
      warnings: () => [], update: () => null, stop() {}, setPhone: async () => {}, backupsDir: join(tmp("hc-b"), "B"), startAtLogin: () => false, setStartAtLogin() {},
    };
    const dir = join(tmp("hc-museum"), "Collection");
    mkdirSync(join(dir, ".."), { recursive: true });
    b = await box(dir, tmp("hc-state"), { app: hooks });
  });
  after(() => b?.server.close());

  const setup = { title: "Taken", passcode: "attacker passcode", name: "Attacker", pack: "general" };
  it("refuses first-run from a page on another name, and leaves setup unfinished", async () => {
    const port = new URL(b.url).port;
    const host = `evil.example:${port}`;
    const r = await send(b, "POST", "/desk/api/first-run", host, setup, { origin: `http://${host}`, "x-mw-desk": "1" });
    assert.equal(r.status, 421);
    const st = JSON.parse((await send(b, "GET", "/desk/api/first-run", `127.0.0.1:${port}`)).text);
    assert.equal(st.configured, false, "the passcode was not set");
  });
  it("also refuses reads, and the page itself, under a foreign name", async () => {
    const port = new URL(b.url).port;
    assert.equal((await send(b, "GET", "/desk/api/first-run", `evil.example:${port}`)).status, 421);
    assert.equal((await send(b, "GET", "/desk/", `evil.example`)).status, 421);
    assert.equal((await send(b, "GET", "/desk/", `127.0.0.1.evil.example:${port}`)).status, 421);
  });
  it("still answers to its own names and addresses", async () => {
    const port = new URL(b.url).port;
    for (const h of [`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`, `mill.local:${port}`, `192.168.1.20:${port}`]) assert.equal((await send(b, "GET", "/desk/api/first-run", h)).status, 200, h);
  });
  it("first-run from the real address still works", async () => {
    const port = new URL(b.url).port;
    const host = `127.0.0.1:${port}`;
    const r = await send(b, "POST", "/desk/api/first-run", host, setup, { origin: `http://${host}`, "x-mw-desk": "1" });
    assert.equal(r.status, 200, r.text);
  });
});
