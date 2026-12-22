/**
 * Build's own cases for MW-OVS-034, beside the designers' proof test: odd entries where a file is expected answer 404, the box keeps
 * answering afterwards, and an ordinary folder page still works.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const get = (b: Box, path: string) =>
  new Promise<{ status: number; text: string }>((ok, fail) => {
    const u = new URL(b.url);
    const r = request({ host: "127.0.0.1", port: u.port, path, headers: { host: `127.0.0.1:${u.port}` } }, (res) => {
      let t = "";
      res.on("data", (c) => (t += c));
      res.on("end", () => ok({ status: res.statusCode ?? 0, text: t }));
    });
    r.setTimeout(3000, () => (r.destroy(), ok({ status: 0, text: "no answer within 3 s" })));
    r.on("error", fail);
    r.end();
  });

describe("MW-OVS-034 a folder where the box expects a file", () => {
  let b: Box;
  const crashes: unknown[] = [];
  const onCrash = (e: unknown) => crashes.push(e);
  before(async () => {
    process.on("uncaughtException", onCrash);
    const dir = freshMuseum("ovs034-build");
    mkdirSync(join(dir, "public/odd/index.html"), { recursive: true });
    mkdirSync(join(dir, "public/images/uploads/odd/index.html"), { recursive: true });
    mkdirSync(join(dir, "public/docs"), { recursive: true });
    writeFileSync(join(dir, "public/docs/index.html"), "<!doctype html>REAL DOCS PAGE");
    b = await box(dir, tmp("ovs034-build-state"));
  });
  after(() => {
    process.off("uncaughtException", onCrash);
    b?.server.close();
  });

  for (const p of ["/odd/", "/odd", "/odd/index.html", "/images/uploads/odd/", "/images/uploads/odd"]) {
    it(`attack: a request for ${p} answers 404 and crashes nothing`, async () => {
      const r = await get(b, p);
      assert.equal(r.status, 404, r.text);
      await new Promise((ok) => setTimeout(ok, 100));
      assert.deepEqual(crashes, []);
    });
  }
  it("the box still answers, and a real folder page is still served", async () => {
    const r = await get(b, "/docs/");
    assert.equal(r.status, 200);
    assert.match(r.text, /REAL DOCS PAGE/);
    assert.deepEqual(crashes, []);
  });
});
