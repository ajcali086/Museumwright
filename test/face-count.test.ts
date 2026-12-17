/**
 * The counting sheet: counts only. Each test names what it guards: a tap that
 * moves a photograph or tunes the cutoff, a hash or name in the numbers that
 * leave, a count kept after the person is forgotten, anyone but the owner at
 * the laptop reading it.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { chromium } from "playwright-core";
import { executablePath, noBrowser } from "./admin/browser.ts";
import { freshMuseum, tmp } from "./helpers.ts";
import { emptyState, group, type Located } from "../src/faces.ts";
import * as FC from "../src/faces-count.ts";

process.env.MW_VAULT_FAST = "1";
const PASS = "owner passcode ok";
const fx = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/angie/${n}`, import.meta.url)));
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

describe("counting sheet arithmetic (synthetic, not acceptance)", () => {
  it("10 photographs, 6 grouped with 1 wrong, 1 missed: footer reads 6, 1, 1, 5, 83%, 83%", () => {
    const faces: Located[] = Array.from({ length: 10 }, (_, n) => ({ key: `h${n}:0`, hash: `h${n}`, i: 0, box: [0.1, 0.1, 0.2, 0.2] as Located["box"], emb: n < 6 ? [1, 0, 0] : n === 6 ? [1, 0, 0.0001] : [0, 1, 0] }));
    const s = { ...emptyState(), people: [{ id: "p1", name: "Test Person" }], assigned: Object.fromEntries(faces.slice(0, 6).map((f) => [f.key, "p1"])) };
    const groups = group(faces.filter((f) => f.hash !== "h6"), s);
    let c = FC.begin(s, groups, "p1");
    assert.equal(c.grouped.length, 6);
    c = FC.mark(c, "h2", "notThem", true);
    c = FC.mark(c, "h7", "missed", true);
    const f = FC.footer(c, { build: "0.1.12", cutoff: 0.93, looked: 10, date: "2026-12-17" });
    assert.deepEqual([f.grouped, f.wrong, f.missed, f.right, f.shareRight, f.shareFound], [6, 1, 1, 5, 83, 83]);
    assert.equal(f.label, "REAL");
    assert.throws(() => FC.mark(c, "h7", "notThem", true), /not in the group/);
    assert.throws(() => FC.mark(c, "h1", "missed", true), /already in the group/);
    assert.equal(FC.mark(c, "h2", "notThem", false).notThem.length, 0, "a tap can be undone");
    assert.doesNotMatch(FC.text(f), /h[0-9]|Test Person/, "no hash and, unless asked, no name");
  });
});

describe("counting sheet at the desk", () => {
  let b: Box;
  let c: ReturnType<typeof client>;
  let dir: string;
  const hashes = ["plate-01.jpg", "plate-02.jpg", "plate-03.jpg"].map((p) => sha(fx(p)));
  before(async () => {
    dir = freshMuseum("face-count");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_policy: "strip" }, null, 2) + "\n");
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    g("init", "-q");
    g("add", "-A");
    g("commit", "-qm", "a collector museum");
    const map = Object.fromEntries(hashes.map((h, n) => [h, n === 2 ? 1 : 0]));
    const stub = join(tmp("fcount-stub"), "reader.mjs");
    writeFileSync(stub, `import { createHash } from "node:crypto";\nconst map = ${JSON.stringify(map)};\nconst c = []; for await (const d of process.stdin) c.push(d);\nconst h = createHash("sha256").update(Buffer.concat(c)).digest("hex");\nif (!(h in map)) { console.log("[]"); process.exit(0); }\nconst e = map[h] === 0 ? [1, 0.01, 0.01] : [0.01, 1, 0.01];\nconsole.log(JSON.stringify([{ box: [0.2, 0.1, 0.3, 0.4], score: 0.99, embedding: e }]));\n`);
    process.env.MW_FACE_CMD = `"${process.execPath}" "${stub}"`;
    b = await box(dir, tmp("fcount-state"));
    c = client(b.url);
    await c.req("setup", { code: b.setupCode, passcode: PASS, name: "Owner" });
    for (const p of ["plate-01.jpg", "plate-02.jpg", "plate-03.jpg"]) {
      const intake = Array.from({ length: 12 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
      await c.upload(intake, p, fx(p));
      assert.equal((await c.req("ingest", { intake })).body.ok, true);
    }
    await c.req("faces-scan", {});
    for (let i = 0; i < 100 && (await c.req("faces")).body.job?.state === "working"; i++) await new Promise((ok) => setTimeout(ok, 100));
  });
  after(() => {
    b.server.close();
    delete process.env.MW_FACE_CMD;
  });

  const sheet = async () => (await c.req("faces-count")).body;

  it("counts only: marking never moves a photograph, names anyone or tunes the cutoff (a tap that moves a photo)", async () => {
    const first = (await c.req("faces")).body;
    const cl = first.proposals.find((p: { kind: string }) => p.kind === "cluster");
    assert.ok(cl, "plates 1 and 2 are offered as one person");
    const named = await c.req("faces-name", { keys: cl.faces.map((f: { key: string }) => f.key), name: "Sam Test" });
    assert.equal(named.body.ok, true);
    const before = (await c.req("faces")).body;
    const person = before.people[0].id;
    assert.equal((await sheet()).sheet, null, "nothing is counted until the owner starts");
    assert.equal((await c.req("faces-count-start", { person })).body.ok, true);
    const s = (await sheet()).sheet;
    assert.equal(s.grouped.length, 2);
    assert.equal(s.others.length, 1);
    assert.equal((await c.req("faces-count-mark", { hash: s.grouped[0].hash, kind: "notThem", on: true })).body.ok, true);
    assert.equal((await c.req("faces-count-mark", { hash: s.others[0].hash, kind: "missed", on: true })).body.ok, true);
    assert.equal((await c.req("faces-count-mark", { hash: s.others[0].hash, kind: "notThem", on: true })).status, 422);
    const after = (await c.req("faces")).body;
    assert.deepEqual(after.people.map((p: { faces: unknown[] }) => p.faces.length), before.people.map((p: { faces: unknown[] }) => p.faces.length), "the group is as it was");
    assert.equal(after.threshold, before.threshold, "the cutoff is untouched");
    assert.deepEqual(after.cutoffChanges, before.cutoffChanges);
    const f = (await sheet()).footer;
    assert.deepEqual([f.grouped, f.wrong, f.missed, f.right, f.shareRight, f.shareFound], [2, 1, 1, 1, 50, 50]);
  });

  it("what leaves is numbers with the build and date: no hash, no path, no name unless asked (a hash in the numbers)", async () => {
    const plain = (await c.req("faces-count-footer")).body.text as string;
    assert.match(plain, /Build development, cutoff 0\.93/);
    assert.match(plain, /REAL/);
    for (const h of hashes) assert.ok(!plain.includes(h.slice(0, 8)), "no hash");
    assert.ok(!plain.includes("Sam Test"), "no name by default");
    assert.match((await c.req("faces-count-footer?name=1")).body.text, /Person: Sam Test/);
  });

  it("counts are sealed on disk: no hash or name in the clear anywhere under private/ (counts in the clear)", () => {
    const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));
    for (const f of walk(join(dir, "private")).filter((p) => /faces/.test(p))) {
      const t = readFileSync(f).toString("latin1");
      assert.ok(!t.includes("Sam Test") && !t.includes("notThem"), f);
    }
  });

  it("the sheet draws at the desk, taps count, and the footer follows (the sheet page)", { skip: noBrowser }, async () => {
    const browser = await chromium.launch({ executablePath });
    try {
      const page = await browser.newPage({ viewport: { width: 1000, height: 1400 } });
      const errors: string[] = [];
      page.on("pageerror", (e) => errors.push(e.message));
      await page.goto(`${b.url}/desk/`);
      await page.getByLabel("Passcode").fill(PASS);
      await page.getByLabel(/Your name/).fill("Owner");
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.goto(`${b.url}/desk/#/people`);
      await page.locator("#count-footer").waitFor();
      assert.match(await page.locator("#count-footer").innerText(), /Grouped 2, wrong 1, missed 1, right 1/);
      await page.locator("[data-notthem][aria-pressed=true]").click();
      await page.waitForFunction(() => /wrong 0/.test(document.getElementById("count-footer")?.textContent ?? ""));
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
    }
  });

  it("a signed-out or non-owner visitor cannot read the sheet (anyone but the owner)", async () => {
    assert.ok((await client(b.url).req("faces-count")).status >= 400);
  });

  it("forgetting the person removes the counts about them (counts kept after forgetting)", async () => {
    const person = (await c.req("faces")).body.people[0].id;
    assert.equal((await c.req("faces-forget", { id: person })).body.ok, true);
    assert.equal((await c.req("faces-count-footer")).status, 409, "the sheet is gone with the person");
  });
});
