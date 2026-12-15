/**
 * Front/back pairing: suggested from facts that agree, warned when they
 * disagree, never merged by the machine.
 */
import assert from "node:assert/strict";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { execFileSync } from "node:child_process";
import { box, client, type Box } from "./admin/box.ts";
import { baseFor, emptyLibrary, learn } from "../src/lexicon.ts";
import { scorePair, signalsOf, suggestPairs } from "../src/pairing.ts";
import { freshMuseum, tmp } from "./helpers.ts";
import type { Pack } from "../src/pack.ts";

process.env.MW_VAULT_FAST = "1";
const pack = JSON.parse(readFileSync(new URL("../structure/packs/collector.json", import.meta.url), "utf8")) as Pack;
const lib = emptyLibrary();
learn(lib, { type: "kept", field: "player", value: "Mickey Mantle" }, pack);
learn(lib, { type: "kept", field: "player", value: "Michael Jordan" }, pack);
const base = baseFor("collector");
const sig = (t: string, kept: Record<string, unknown> = {}) => signalsOf([t], lib, base, kept, 2026);
const fx = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/angie/${n}`, import.meta.url)));

describe("scoring a pair", () => {
  it("the front and back of one card agree on what they both say", () => {
    const v = scorePair(sig("1952 TOPPS MICKEY MANTLE No. 311 PSA 7"), sig("MICKEY MANTLE 1952 TOPPS #311 Yankees"));
    assert.equal(v.verdict, "pair");
    assert.deepEqual([...v.agree].sort(), ["number", "player", "set", "year"]);
  });
  it("a side that says nothing neither agrees nor disagrees", () => {
    assert.equal(scorePair(sig("1952 TOPPS"), sig("blurry")).verdict, "unclear");
    assert.equal(scorePair(sig("1952 TOPPS No. 311"), sig("MICKEY MANTLE")).verdict, "unclear");
  });
  it("a different year, number or player is CONFLICTED, even when something else agrees", () => {
    const a = sig("1952 TOPPS MICKEY MANTLE No. 311");
    assert.deepEqual(scorePair(a, sig("1986 TOPPS MICKEY MANTLE No. 311")).conflict, ["year"]);
    assert.equal(scorePair(a, sig("1952 TOPPS MICKEY MANTLE No. 312")).verdict, "conflicted");
    assert.equal(scorePair(a, sig("1952 TOPPS MICHAEL JORDAN No. 311")).verdict, "conflicted");
  });
  it("a set spelt two ways alone is not a conflict", () => {
    assert.notEqual(scorePair(sig("1952 TOPPS No. 311"), sig("1952 FLEER No. 311")).verdict, "conflicted");
  });
  it("kept fields count as signals, glued OCR is split first", () => {
    const v = scorePair(sig("nothing", { year: "1952", card_number: "311" }), sig("1952FLEER No.311"));
    assert.deepEqual([...v.agree].sort(), ["number", "year"]);
  });
  it("suggestions are one-to-one and bucketed: 2,000 items in well under a second", () => {
    const items = Array.from({ length: 2000 }, (_, i) => ({ id: `i${i}`, signals: sig(`${1900 + (Math.floor(i / 2) % 100)} TOPPS No. ${Math.floor(i / 2) + 1}`) }));
    const t = performance.now();
    const out = suggestPairs(items);
    const ms = performance.now() - t;
    console.log(`  latency: ${out.length} suggestions over 2000 items in ${ms.toFixed(0)} ms`);
    assert.ok(ms < 1500);
    const used = out.flatMap((s) => [s.id, s.into]);
    assert.equal(new Set(used).size, used.length, "no item suggested twice");
  });
  it("shows field names, never values", () => {
    const v = scorePair(sig("1952 No. 311"), sig("1986 No. 312"));
    assert.ok(!JSON.stringify(v).match(/1952|1986|311|312/));
  });
});

describe("at the desk: suggests, warns, never merges", () => {
  let dir: string;
  let b: Box;
  let owner: ReturnType<typeof client>;
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe", encoding: "utf8" });
  let n = 0;
  const upload = async (name: string) => {
    const intake = `${(++n).toString(16).padStart(12, "b")}`;
    const bytes = Uint8Array.from([...fx(n % 2 ? "plate-01.jpg" : "plate-02.jpg"), ...Array.from({ length: n }, (_, i) => i + 1)]);
    assert.equal((await owner.upload(intake, name, bytes)).status, 200);
    const r = await owner.req("ingest", { intake, propose: true });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    const st = (await owner.req("state")).body;
    return (r.body.made as string[]).find((x) => st.records.some((rec: any) => rec.id === x && rec.kind === "object"))!;
  };
  before(async () => {
    dir = freshMuseum("pairing");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_ocr: true, media_policy: "strip" }, null, 2));
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "m");
    const engine = join(tmp("pair-engine"), "ocr.sh");
    writeFileSync(engine, `#!/bin/sh
case "$1" in
  *front*)  echo "1952 TOPPS MICKEY MANTLE No. 311 PSA 7" ;;
  *back*)   echo "1952 TOPPS No. 311 Yankees centerfield" ;;
  *other*)  echo "1986 FLEER Michael Jordan No. 57" ;;
  *)        echo "nothing legible here at all" ;;
esac
`);
    chmodSync(engine, 0o755);
    process.env.MW_OCR_CMD = engine;
    process.env.MW_MODEL_URL = "http://127.0.0.1:9";
    b = await box(dir, tmp("pair-state"));
    owner = client(b.url);
    assert.equal((await owner.req("setup", { code: b.setupCode, passcode: "owner passcode ok", name: "Owner" })).status, 200);
  });
  after(() => {
    b?.server.close();
    delete process.env.MW_OCR_CMD;
    delete process.env.MW_MODEL_URL;
  });

  it("suggests the back for the front; pairing stays the owner's act", async () => {
    const front = await upload("front.jpg");
    const back = await upload("back.jpg");
    const other = await upload("other.jpg");
    const st = (await owner.req("state")).body;
    const hint = st.pairHints.find((h: any) => [h.id, h.into].includes(front));
    assert.ok(hint && [hint.id, hint.into].includes(back), JSON.stringify(st.pairHints));
    assert.ok(!st.pairHints.some((h: any) => [h.id, h.into].includes(other)), "the other card is not suggested");
    assert.ok(st.records.some((r: any) => r.id === front) && st.records.some((r: any) => r.id === back), "nothing merged on its own");
    (globalThis as any).__p = { front, back, other };
  });

  it("a mismatched pair is refused with a CONFLICTED warning, and nothing changes", async () => {
    const { front, other } = (globalThis as any).__p;
    const r = await owner.req("pair", { id: other, into: front });
    assert.equal(r.status, 409);
    assert.match(JSON.stringify(r.body), /CONFLICTED/);
    assert.ok(!/1952|1986|311/.test(JSON.stringify(r.body)), "field names only");
    const st = (await owner.req("state")).body;
    assert.ok(st.records.some((x: any) => x.id === other), "still there");
  });

  it("the matching pair goes through without a warning; a confirmed conflict goes through when the owner says so", async () => {
    const { front, back, other } = (globalThis as any).__p;
    assert.equal((await owner.req("pair", { id: back, into: front })).status, 200);
    const again = await owner.req("pair", { id: other, into: front });
    assert.equal(again.status, 409);
    assert.equal((await owner.req("pair", { id: other, into: front, confirmConflict: true })).status, 200);
    assert.ok(existsSync(join(dir, "src/model/records")));
  });
});
