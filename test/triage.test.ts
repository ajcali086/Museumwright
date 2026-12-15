/**
 * Self-calibrating triage: percentile cutoffs from the collection's own keep
 * and drop history, inside the designer's bounds, logged and reversible,
 * and never an input to any rule that guards a value.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { BOUNDS, clamp, DEFAULTS, labelOf, MIN_DECISIONS, percentileGates, readTriage, revertWrite, triageBody, tuneWrite, type Decision } from "../src/triage.ts";
import { freshMuseum } from "./helpers.ts";

/** A history where this collection accepts what ranks high and drops what ranks low. */
const history = (n: number, line: number): Decision[] => Array.from({ length: n }, (_, i) => ({ rank: 0.2 + (i / n) * 5, accepted: 0.2 + (i / n) * 5 >= line }));
const put = (dir: string, d: Decision[]) => {
  const f = join(dir, "src/data/corrections");
  mkdirSync(f, { recursive: true });
  d.forEach((x, i) => writeFileSync(join(f, `c-${i}.json`), JSON.stringify({ id: `c-${i}`, kind: "field", status: x.accepted ? "accepted" : "rejected", rank: x.rank })));
};

describe("the gates", () => {
  it("move toward where this collection's acceptance crosses 90%, 50% and 15%, a quarter at a time", () => {
    const h = history(200, 2);
    const next = percentileGates(h, DEFAULTS);
    assert.ok(next.stage < DEFAULTS.stage, `stage ${next.stage}: this owner accepts lower ranks than the default expects`);
    assert.ok(next.stage > 2 - 0.01, "but not past the evidence");
    assert.ok(next.review !== DEFAULTS.review);
    let c = DEFAULTS;
    for (let i = 0; i < 30; i++) c = percentileGates(h, c);
    assert.ok(Math.abs(c.stage - 2.25) < 0.6 && c.stage >= BOUNDS.stage[0], `settles near the evidence: ${JSON.stringify(c)}`);
  });
  it("never leaves the designer's bounds, however lopsided the history", () => {
    const all = Array.from({ length: 100 }, (_, i) => ({ rank: 10 + i, accepted: true }));
    const none = Array.from({ length: 100 }, (_, i) => ({ rank: 0.01 + i / 1000, accepted: false }));
    for (const h of [all, none]) {
      let c = DEFAULTS;
      for (let i = 0; i < 60; i++) c = percentileGates(h, c);
      assert.ok(c.stage >= BOUNDS.stage[0] && c.stage <= BOUNDS.stage[1], JSON.stringify(c));
      assert.ok(c.review >= BOUNDS.review[0] && c.review <= c.stage - 0.5 + 1e-9);
      assert.ok(c.reshoot >= BOUNDS.reshoot[0] && c.reshoot <= c.review - 0.1 + 1e-9);
    }
    assert.deepEqual(clamp({ stage: 99, review: 99, reshoot: 99 }), { stage: 6, review: 5.5, reshoot: 0.8 });
    assert.deepEqual(clamp({ stage: -1, review: -1, reshoot: -1 }), { stage: 1.5, review: 0.3, reshoot: 0.1 });
  });
  it("labels by cutoff", () => {
    assert.equal(labelOf(4, DEFAULTS), "stage");
    assert.equal(labelOf(2, DEFAULTS), "review");
    assert.equal(labelOf(0.4, DEFAULTS), "low");
    assert.equal(labelOf(undefined, DEFAULTS), "low");
  });
});

describe("tuning, logging and undoing", () => {
  it("waits for enough decisions", () => {
    const dir = freshMuseum("triage-wait");
    put(dir, history(MIN_DECISIONS - 1, 2));
    assert.equal(tuneWrite(dir), null);
  });
  it("retunes once there are enough, logs the change, and the log is what undoes it", () => {
    const dir = freshMuseum("triage-tune");
    put(dir, history(120, 2));
    const w = tuneWrite(dir)!;
    assert.equal(w.path, "src/data/triage.json");
    mkdirSync(join(dir, "src/data"), { recursive: true });
    writeFileSync(join(dir, w.path), w.after);
    const t = readTriage(dir);
    assert.equal(t.tunedAt, 120);
    assert.equal(t.log.length, 1);
    assert.deepEqual(t.log[0].from, DEFAULTS);
    assert.equal(tuneWrite(dir), null, "not again until 20 more");
    const back = revertWrite(dir)!;
    writeFileSync(join(dir, back.path), back.after);
    const r = readTriage(dir);
    assert.deepEqual(r.cutoffs, DEFAULTS);
    assert.equal(r.log.length, 0);
    assert.equal(tuneWrite(dir), null, "a reverted change is not retuned straight away");
    assert.equal(revertWrite(dir), null, "nothing left to undo");
  });
  it("a file edited out of bounds is read back inside them", () => {
    const dir = freshMuseum("triage-bounds");
    mkdirSync(join(dir, "src/data"), { recursive: true });
    writeFileSync(join(dir, "src/data/triage.json"), triageBody({ schema: 1, cutoffs: { stage: 0.1, review: 9, reshoot: 5 }, tunedAt: 0, log: [] }));
    const c = readTriage(dir).cutoffs;
    assert.ok(c.stage >= 1.5 && c.review <= c.stage - 0.5 && c.reshoot <= c.review - 0.1);
  });
  it("reads only rank and outcome: nothing a proposal said is in the file", () => {
    const dir = freshMuseum("triage-private");
    const f = join(dir, "src/data/corrections");
    mkdirSync(f, { recursive: true });
    for (let i = 0; i < 40; i++) writeFileSync(join(f, `c-${i}.json`), JSON.stringify({ id: `c-${i}`, kind: "field", status: i % 2 ? "accepted" : "rejected", rank: i / 8, proposed_text: "grade: SECRET-VALUE-9", cites: [{ quote: "SECRET-VALUE-9" }] }));
    const w = tuneWrite(dir)!;
    assert.ok(!w.after.includes("SECRET"));
  });
});

describe("budget and boundaries", () => {
  it("2,000 decided proposals retune in well under a quarter second", () => {
    const dir = freshMuseum("triage-latency");
    put(dir, history(2000, 2));
    const t = performance.now();
    const w = tuneWrite(dir);
    const ms = performance.now() - t;
    console.log(`  latency: triage pass over 2000 decisions ${ms.toFixed(0)} ms`);
    assert.ok(w && ms < 250);
  });
  it("triage is a label: no rule that guards a value reads it", () => {
    for (const f of ["src/serve/kinds.ts", "src/records.ts", "src/lexicon.ts", "src/nullState.ts", "structure/scripts/lib/validate.ts"]) {
      const text = readFileSync(new URL(`../${f}`, import.meta.url), "utf8");
      assert.ok(!/triage/i.test(text), `${f} must not read triage`);
    }
  });
});
