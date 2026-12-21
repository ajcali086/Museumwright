/**
 * MW-OVS-026: uploaded page + script under public/images/uploads run on the Desk's origin (policy allows script from 'self'; only .svg sandboxed).
 * MW-OVS-027: a Mac folder's .DS_Store adds a "What the batch skipped" record.
 * MW-OVS-028: a pulled page's <title> keeps direction marks.
 * Each check fails on a358126 and passes after a fix.
 */
import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, type Box } from "./admin/box.ts";
import { freshMuseum, mw, run, serve, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const records = (dir: string) => readdirSync(join(dir, "src/model/records")).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(dir, "src/model/records", f), "utf8")));
const head = (b: Box, path: string) =>
  new Promise<{ status: number; headers: Record<string, string | string[] | undefined> }>((ok, fail) => {
    const u = new URL(b.url);
    const r = request({ host: "127.0.0.1", port: u.port, path, headers: { host: `127.0.0.1:${u.port}` } }, (res) => {
      res.resume();
      res.on("end", () => ok({ status: res.statusCode ?? 0, headers: res.headers }));
    });
    r.on("error", fail);
    r.end();
  });

describe("MW-OVS-026 an uploaded page cannot run script on the Desk's origin", () => {
  let b: Box;
  before(async () => {
    const dir = freshMuseum("retest-a358-html");
    run(dir, "scripts/build-public.ts");
    writeFileSync(join(dir, "public/images/uploads/notes.html"), '<!doctype html><script src="/images/uploads/notes.js"></script>');
    writeFileSync(join(dir, "public/images/uploads/notes.js"), 'fetch("/desk/api/state",{headers:{"x-mw-desk":"1"}})');
    b = await box(dir, tmp("retest-a358-html-state"));
  });
  after(() => b?.server.close());

  it("an HTML file under uploads is not a live page that may load script", async () => {
    const r = await head(b, "/images/uploads/notes.html");
    const csp = String(r.headers["content-security-policy"] ?? "");
    const live = r.status === 200 && /text\/html/.test(String(r.headers["content-type"])) && !/sandbox/.test(csp) && !/script-src 'none'|default-src 'none'/.test(csp);
    assert.ok(!live, `served ${r.headers["content-type"]} with policy "${csp}"`);
  });
  it("a script file under uploads is not served as script", async () => {
    const r = await head(b, "/images/uploads/notes.js");
    assert.ok(!(r.status === 200 && /javascript/.test(String(r.headers["content-type"]))), `served ${r.status} ${r.headers["content-type"]}`);
  });
});

describe("MW-OVS-027 a Mac folder's .DS_Store adds no skip record", () => {
  it("a folder of one letter and a .DS_Store makes one record", async () => {
    const dir = freshMuseum("retest-a358-ds");
    const folder = join(tmp("retest-a358-ds-in"), "Letters");
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "letter.txt"), "Sam flew out of Martinez in 1941.\n");
    writeFileSync(join(folder, ".DS_Store"), Buffer.from([0, 0, 0, 1, 66, 117, 100, 49]));
    await mw(["batch", folder], {}, dir);
    const kinds = records(dir).map((r) => `${r.kind}: ${r.title}`);
    assert.deepEqual(kinds.filter((k) => k.startsWith("log")), [], `records: ${kinds.join(" | ")}`);
  });
});

describe("MW-OVS-028 a pulled page's title holds no direction marks", () => {
  let site: Awaited<ReturnType<typeof serve>>;
  before(async () => {
    site = await serve(new Map([["/post", { type: "text/html; charset=utf-8", body: "<!doctype html><html><head><title>bidi-\u202Egpj.exe</title></head><body><article><h1>bidi-\u202Egpj.exe</h1><p>Sam flew out of Martinez in 1941, and wrote home every week from the base.</p></article></body></html>" }]]));
  });
  after(() => site?.server.close());

  it("the document record's title is plain", async () => {
    const dir = freshMuseum("retest-a358-pull");
    const r = await mw(["pull", `${site.url}/post`], {}, dir);
    const docs = records(dir).filter((x) => x.kind === "document");
    assert.ok(docs.length > 0, r.out);
    for (const d of docs) assert.doesNotMatch(String(d.title), /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/, JSON.stringify(d.title));
  });
});
