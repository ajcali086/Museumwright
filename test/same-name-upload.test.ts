/**
 * Two files of one upload that come under one name: the second replaced the first, both said "ok", and the log said "0 files skipped"
 * (found by Build, 2026-12-23; S1, Chief; in the release since the first box). Data: SYNTHETIC.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser } from "playwright-core";
import { tellTaken } from "../src/batch.ts";
import { tidy } from "../src/serve/intake.ts";
import { box, client, type Box } from "./admin/box.ts";
import { executablePath, noBrowser } from "./admin/browser.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const PASS = "owner passcode ok";
const JPG = readFileSync(new URL("./fixtures/angie/plate-01.jpg", import.meta.url));
const photo = (s: string) => Buffer.concat([JPG, Buffer.from(`SYNTHETIC ${s}`)]);
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
async function open(name: string, items: boolean) {
  const dir = freshMuseum(name);
  if (items) {
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_policy: "strip" }, null, 2) + "\n");
  }
  for (const a of [["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-qm", "x"]]) execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
  const b = await box(dir, tmp(`${name}-state`)), o = client(b.url);
  assert.equal((await o.req("setup", { code: b.setupCode, passcode: PASS, name: "Owner" })).status, 200);
  return { b, o };
}
const record = (b: Box, id: string) => JSON.parse(readFileSync(join(b.dir, `src/model/records/${id}.json`), "utf8"));
const X = "x".repeat(130);
const PAIRS = [["one name from two folders", "IMG_0001", "IMG_0001"], ["accents", "é", "ü"], ["names in another script", "祖母", "祖父"], ["punctuation", "a(1)", "a[1]"], ["names that differ only after 120 characters", `${X}1`, `${X}2`], ["two names that differ (control)", "one", "two"]] as const;

for (const [what, ext, items] of [["photographs", ".jpg", true], ["text files", ".txt", false]] as const) describe(`${what} that come under one name`, () => {
  let b: Box, o: ReturnType<typeof client>;
  before(async () => { ({ b, o } = await open(`sn-${ext.slice(1)}`, items)); });
  after(() => { b?.server.close(); b?.server.closeAllConnections(); });

  for (const [how, one, two] of PAIRS) it(`attack: ${how}: both are kept, whole, and the count is true`, async () => {
    const intake = `sn-${PAIRS.findIndex((p) => p[0] === how)}-intake`, bytes = [one, two].map((n, i) => (items ? photo(how + i) : Buffer.from(`A letter, ${how}, number ${i}.\n`)));
    const got = [await o.upload(intake, one + ext, bytes[0]), await o.upload(intake, two + ext, bytes[1])];
    assert.deepEqual(got.map((g) => g.status), [200, 200]);
    assert.notEqual(got[0].body.name, got[1].body.name);
    assert.ok(got.every((g) => g.body.name.endsWith(ext) && g.body.name.length <= 124), JSON.stringify(got.map((g) => g.body.name)));
    assert.deepEqual(got.map((g) => g.body.sameName), [false, !how.includes("control")]);
    const r = await o.req("ingest", { intake, propose: false, notes: { [got[1].body.name]: "the second" } });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.deepEqual([r.body.sent, r.body.added, r.body.made.length, r.body.summary], [2, 2, 2, "2 files taken in"]);
    const recs = r.body.made.map((id: string) => record(b, id));
    if (items) {
      const kept = await Promise.all(recs.map(async (x: { media: string[] }) => sha(new Uint8Array((await o.req(`media?path=${encodeURIComponent(x.media[0])}`)).body))));
      assert.deepEqual(kept.sort(), bytes.map(sha).sort());
    } else for (const i of [0, 1]) assert.ok(JSON.stringify(recs).includes(`number ${i}.`));
    // a note goes to its own file's record, not its namesake's
    assert.deepEqual(recs.filter((x: object) => JSON.stringify(x).includes("the second")).map((x: { source: { file: string } }) => x.source.file), [got[1].body.name]);
  });
});

describe("what the owner is told", () => {
  let b: Box, o: ReturnType<typeof client>;
  before(async () => { ({ b, o } = await open("sn-told", true)); });
  after(() => { b?.server.close(); b?.server.closeAllConnections(); });

  it("attack: a file taken in before, a copy of another, one that can't be read: each is counted and named", async () => {
    await o.upload("told-first", "first.jpg", photo("first"));
    await o.req("ingest", { intake: "told-first", propose: false });
    for (const [n, x] of [["first-again.jpg", photo("first")], ["new.jpg", photo("new")], ["new-copy.jpg", photo("new")], ["thing.xyz", Buffer.from("?")], ["Thumbs.db", Buffer.from("?")]] as const) await o.upload("told-mixed", n, x);
    const r = (await o.req("ingest", { intake: "told-mixed", propose: false })).body;
    assert.deepEqual([r.sent, r.added, r.made.length, r.skipped.length], [5, 1, 1, 3]);
    for (const w of ["1 of 5 files taken in", "3 skipped", "first-again.jpg", "the same file again", "thing.xyz", "1 passed over"]) assert.ok(r.summary.includes(w), `${w}: ${r.summary}`);
  });
  it("a file already here is said to be; nothing is counted twice", () => {
    assert.equal(tellTaken(3, { added: 1, already: 2, deleted: 0, skipped: [] }), "1 of 3 files taken in. 2 already here");
    assert.equal(tellTaken(1, { added: 1, already: 0, deleted: 0, skipped: [] }), "1 file taken in");
  });
  it("attack: one of two files of one name is cut off: the finished one doesn't stand in for it", async () => {
    const half = (nth: number, bytes: Buffer) => new Promise<void>((ok) => { const r = request(`${b.url}/desk/api/upload?intake=cut-same&nth=${nth}&name=same.jpg`, { method: "POST", headers: { "x-mw-desk": "1", cookie: o.cookie(), "content-length": String(bytes.length) } }); r.on("error", () => ok()); r.write(bytes.subarray(0, 5000), () => setTimeout(() => r.destroy(), 100)); r.on("close", () => ok()); });
    const send = (nth: number, bytes: Buffer) => fetch(`${b.url}/desk/api/upload?intake=cut-same&nth=${nth}&name=same.jpg`, { method: "POST", headers: { "x-mw-desk": "1", cookie: o.cookie() }, body: new Uint8Array(bytes) }).then((r) => r.status);
    await half(0, photo("cut 0"));
    assert.equal(await send(1, photo("cut 1")), 200);
    const g = await o.req("ingest", { intake: "cut-same", propose: false });
    assert.equal(g.status, 409, JSON.stringify(g.body));
    assert.equal(await send(0, photo("cut 0")), 200);
    assert.equal((await o.req("ingest", { intake: "cut-same", propose: false })).body.added, 2);
  });
  it("many at once under one name: every one is kept", async () => {
    const all = await Promise.all(Array.from({ length: 12 }, (_, i) => o.upload("at-once", "p.jpg", photo(`at once ${i}`))));
    assert.equal(new Set(all.map((a) => a.body.name)).size, 12);
    assert.equal((await o.req("ingest", { intake: "at-once", propose: false })).body.added, 12);
  });
  it("a name keeps its ending, however long", () => {
    assert.equal(tidy(`${X}.jpeg`).length, 120);
    assert.ok(tidy(`${X}.jpeg`).endsWith("x.jpeg"));
    assert.equal(tidy("../../etc/passwd"), "passwd");
  });
});

describe("in Chromium", { skip: noBrowser }, () => {
  let b: Box, o: ReturnType<typeof client>, browser: Browser;
  before(async () => { ({ b, o } = await open("sn-page", true)); browser = await chromium.launch({ executablePath }); });
  after(async () => { await browser?.close(); b?.server.close(); b?.server.closeAllConnections(); });
  it("attack: a folder with IMG_0001.jpg in two folders and a file that is no photograph: both are kept, and the page says so", async () => {
    const root = join(tmp("sn-folder"), "cards");
    for (const [d, f, x] of [["2019", "IMG_0001.jpg", photo("2019")], ["2020", "IMG_0001.jpg", photo("2020")], ["2020", "list.csv", Buffer.from("a,b")]] as const) { mkdirSync(join(root, d), { recursive: true }); writeFileSync(join(root, d, f), x); }
    const page = await browser.newPage();
    await page.goto(`${b.url}/desk/`);
    await page.getByLabel("Passcode").fill(PASS); await page.getByLabel(/Your name/).fill("Owner");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.locator("#nav").waitFor();
    await page.locator("input[webkitdirectory]").setInputFiles(root);
    const told = page.getByText(/taken in/).first(); await told.waitFor();
    const said = (await told.textContent())!;
    for (const w of ["2 files taken in", "nothing is public", "1 shared a name with another file", "IMG_0001-2.jpg", "1 other file isn't a photograph"]) assert.ok(said.includes(w), `${w}: ${said}`);
    assert.equal(readdirSync(join(b.dir, "src/model/records")).filter((f) => f.endsWith(".json")).length, 2);
    assert.equal((await o.req("state")).status, 200);
  });
});
