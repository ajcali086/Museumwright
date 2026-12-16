/**
 * The Synphorus A/B experiment's harness: the switches, the cost model, the
 * fixed decision rule, and that a report never carries a word of a corpus.
 * Its numbers on the synthetic corpus check the harness; they are not a
 * result about anyone's collection.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { COSTS, RULE, checkCorpus, experiment, format, run, syntheticCorpus, verdict, type Metrics } from "../src/experiment.ts";
import { exportCorpus } from "../src/experimentio.ts";
import { emptyLibrary, learn } from "../src/lexicon.ts";
import { libraryProposals } from "../src/lexpropose.ts";
import { STAGES, enabled, takeFlag, withStages } from "../src/synphorus.ts";
import { DEFAULTS, cutoffsOf } from "../src/triage.ts";
import { heldHashes, fail as breakerFail } from "../src/breaker.ts";
import type { Pack } from "../src/pack.ts";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const pack = JSON.parse(readFileSync(new URL("../structure/packs/collector.json", import.meta.url), "utf8")) as Pack;
const strip = (m: Metrics) => ({ ...m, milliseconds: 0 });

describe("the switches", () => {
  it("every stage is on unless told otherwise", () => {
    for (const s of STAGES) assert.equal(enabled(s), true, s);
  });
  it("--no-synphorus turns all off, --no-synphorus=a,b only those; an unknown stage is refused", () => {
    const keep = { a: process.env.MW_SYNPHORUS, b: process.env.MW_SYNPHORUS_OFF };
    try {
      assert.deepEqual(takeFlag(["--museum", "x", "--no-synphorus=seams,typos"]), ["--museum", "x"]);
      assert.equal(enabled("seams"), false);
      assert.equal(enabled("typos"), false);
      assert.equal(enabled("pairing"), true);
      delete process.env.MW_SYNPHORUS_OFF;
      takeFlag(["--no-synphorus"]);
      for (const s of STAGES) assert.equal(enabled(s), false, s);
      delete process.env.MW_SYNPHORUS;
      assert.throws(() => takeFlag(["--no-synphorus=sorcery"]), /No such stage/);
    } finally {
      for (const [k, v] of [["MW_SYNPHORUS", keep.a], ["MW_SYNPHORUS_OFF", keep.b]] as const) v === undefined ? delete process.env[k] : (process.env[k] = v);
    }
  });
  it("withStages restores the setting, even when it throws", () => {
    assert.throws(() => withStages(["seams"], () => { assert.equal(enabled("seams"), false); throw new Error("x"); }));
    assert.equal(enabled("seams"), true);
  });

  it("each stage's switch changes what the stage does, and only that", () => {
    const lib = learn(emptyLibrary(), { type: "kept", field: "set", value: "Bowman" }, pack);
    const spans = (text: string) => [{ record: "r", span: "ocr", text, prov: { extracted_at: "2026-01-01T00:00:00Z" } }];
    const years = (text: string) => libraryProposals(spans(text), pack, lib, { year: 2026 }).items.map((i) => (i.build("c", (h) => h) as any).proposed_text).sort();
    // seams: "1986FLEER" holds a year and a set only when the seam is opened
    assert.ok(years("1986FLEER").some((t) => t.includes("year: 1986")));
    assert.ok(!withStages(["seams"], () => years("1986FLEER")).some((t) => t.includes("year: 1986")));
    // typos: B0WMAN is Bowman, one slip away
    assert.ok(years("B0WMAN").some((t) => /set: B0WMAN/.test(t)), "proposed as printed");
    assert.deepEqual(withStages(["typos"], () => years("B0WMAN")), []);
    // triage: untuned cutoffs
    assert.deepEqual(withStages(["triage"], () => cutoffsOf(tmp("no-triage"))), DEFAULTS);
    // breaker: a held photograph is not held
    const dir = freshMuseum("br");
    for (let i = 0; i < 3; i++) breakerFail(dir, "abc", "noise");
    assert.equal(heldHashes(dir).size, 1);
    assert.equal(withStages(["breaker"], () => heldHashes(dir).size), 0);
    assert.equal(withStages(["breaker"], () => breakerFail(dir, "def", "noise")), false);
  });
});

describe("the rule and the cost model are fixed", () => {
  const m = (total: number, recall: number, pairRecall = 0): Metrics => ({ clicks: { total }, recall, pairRecall } as unknown as Metrics);
  it("20% fewer clicks at no loss of recall", () => {
    assert.equal(RULE.clicksSaved, 0.2);
    assert.equal(RULE.recallTolerance, 0);
    assert.equal(verdict(m(80, 0.9), m(100, 0.9)).met, true, "exactly 20% saved, same recall");
    assert.equal(verdict(m(81, 0.9), m(100, 0.9)).met, false, "19%");
    assert.equal(verdict(m(50, 0.89), m(100, 0.9)).met, false, "half the clicks but recall fell");
    assert.equal(verdict(m(50, 0.95), m(100, 0.9)).met, true, "recall rose");
  });
  it("the costs are the ones in the write-up", () => {
    assert.deepEqual({ ...COSTS }, { keep: 1, dismiss: 1, bulkKeep: 1, manualField: 3, manualPair: 3, retry: 1, pairKeep: 1 });
  });
});

describe("the synthetic harness", () => {
  const { corpus, library } = syntheticCorpus(pack, 7, 60);
  const report = experiment(corpus, pack, library);
  it("is labelled synthetic, runs every configuration, and is repeatable", () => {
    assert.equal(report.label, "SYNTHETIC");
    assert.match(report.note, /not an acceptance result/);
    assert.equal(report.leaveOneOut.length, STAGES.length);
    assert.equal(report.alone.length, STAGES.length);
    assert.deepEqual(strip(report.allOn), strip(run(corpus, pack, library, [])));
    const again = syntheticCorpus(pack, 7, 60);
    assert.deepEqual(strip(experiment(again.corpus, pack, again.library).allOn), strip(report.allOn));
    assert.match(format(report), /SYNTHETIC/);
  });
  it("never proposes a private field, in any configuration", () => {
    for (const m of [report.allOn, report.allOff, ...report.leaveOneOut.map((x) => x.metrics), ...report.alone.map((x) => x.metrics)]) assert.equal(m.privateProposed, 0);
  });
  it("the same words and library go into both runs: with everything off, the proposals are the plain library's", () => {
    assert.equal(report.allOff.pairs.suggested, 0, "no pairing");
    assert.equal(report.allOff.held, 0, "no breaker");
    assert.ok(report.allOn.recall >= report.allOff.recall, "the stages do not lose recall on this corpus");
  });
  it("the report holds counts, never a word of the corpus", () => {
    const text = JSON.stringify(report);
    for (const it of corpus.items) for (const w of it.truth.player.split(" ")) assert.ok(!text.includes(w), `${w} is in the report`);
    for (const p of corpus.photos) for (const l of p.lines) if (/[A-Z]{5,}/.test(l)) assert.ok(!text.includes(l), l);
  });
  it("a real corpus is labelled REAL, and the null-state filter is said to be unmeasurable on it", () => {
    const real = { ...corpus, label: "real" as const };
    const r = experiment(real, pack, library, { unmeasurable: ["nullstate"] });
    assert.equal(r.label, "REAL");
    assert.match(r.note, /Removing any stage still needs the designer/);
    assert.equal(r.leaveOneOut.find((x) => x.stage === "nullstate")!.measurable, false);
    assert.match(format(r), /not measurable on this corpus/);
  });
  it("refuses a file that isn't a corpus", () => {
    assert.throws(() => checkCorpus({ hello: 1 }), /not a corpus file/);
  });
});

describe("exporting the owner's own corpus", () => {
  let b: Box;
  let dir: string;
  before(async () => {
    const engine = join(tmp("exp-ocr"), "ocr.sh");
    writeFileSync(engine, `#!/bin/sh\necho "1952 TOPPS MICKEY MANTLE PSA 7"\n`);
    chmodSync(engine, 0o755);
    process.env.MW_OCR_CMD = engine;
    dir = freshMuseum("exp");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_ocr: true, media_policy: "strip" }, null, 2) + "\n");
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    g("init", "-q");
    g("add", "-A");
    g("commit", "-qm", "a collector museum");
    b = await box(dir, tmp("exp-state"));
  });
  after(() => {
    b?.server.close();
    delete process.env.MW_OCR_CMD;
  });
  it("labelled items and their sealed words come out; unlabelled ones do not", async () => {
    const c = client(b.url);
    await c.req("setup", { code: b.setupCode, passcode: "owner passcode ok", name: "Owner" });
    const fx = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/angie/${n}`, import.meta.url)));
    for (const n of ["plate-01.jpg", "plate-02.jpg"]) {
      const intake = Array.from({ length: 12 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
      await c.upload(intake, n, fx(n));
      assert.equal((await c.req("ingest", { intake, propose: false })).body.ok, true);
    }
    const st = (await c.req("state")).body;
    const chips = (st.queue ?? []).filter((q: any) => q.kind === "field" && q.status === "proposed" && q.field?.name === "year");
    assert.ok(chips.length >= 1);
    assert.equal((await c.req("keep", { id: chips[0].id })).status, 200);
    const corpus = exportCorpus(dir, "owner passcode ok");
    assert.equal(corpus.label, "real");
    assert.equal(corpus.items.length, 1, "only the item the owner labelled");
    assert.equal(corpus.items[0].truth.year, "1952");
    assert.ok(corpus.photos.length >= 1 && corpus.photos[0].lines[0].includes("MANTLE"), "the sealed words are read back");
    assert.throws(() => exportCorpus(dir, "wrong passcode"), /./);
    const r = experiment(checkCorpus(JSON.parse(JSON.stringify(corpus))), pack, learn(emptyLibrary(), { type: "kept", field: "set", value: "Topps" }, pack), { unmeasurable: ["nullstate"] });
    assert.equal(r.label, "REAL");
    assert.ok(!JSON.stringify(r).includes("MANTLE"), "the report carries no word of it");
  });
  it("the command refuses to write a corpus inside a git repository, and says why", () => {
    const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", new URL("../src/cli.ts", import.meta.url).pathname, "experiment", "export-corpus", dir, "--out", join(dir, "corpus.json")], { env: { ...process.env, MW_PASSCODE: "owner passcode ok" }, encoding: "utf8" });
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /inside a git repository/);
    assert.equal(existsSync(join(dir, "corpus.json")), false);
  });
  it("mw experiment synphorus --synthetic runs from the command line", () => {
    const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", new URL("../src/cli.ts", import.meta.url).pathname, "experiment", "synphorus", "--synthetic", "--items", "30"], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /SYNTHETIC — 30 items/);
    assert.match(r.stdout, /Cost model: keep 1/);
  });
});
