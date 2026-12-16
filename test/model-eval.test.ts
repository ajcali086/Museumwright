/**
 * The local model evaluation harness: the same words and library with the
 * model off and on, counted by the same clicks, under the gates already in
 * place. Numbers here are STAND-IN or oracle numbers on a SYNTHETIC corpus:
 * they prove the harness and the gates, never a real model.
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { after, describe, it } from "node:test";
import { syntheticCorpus } from "../src/experiment.ts";
import { MODEL_RULE, formatModel, modelExperiment, modelProposals, realModel, standInAsk } from "../src/modelexp.ts";
import type { Ask } from "../src/kinds.ts";
import type { Pack } from "../src/pack.ts";
import { stubModel } from "./helpers.ts";

const pack = JSON.parse(readFileSync(new URL("../structure/packs/collector.json", import.meta.url), "utf8")) as Pack;
const strip = <T extends { modelOff: { milliseconds: number }; modelOn: { milliseconds: number }; gates: { milliseconds: number } }>(r: T) => ({ ...r, modelOff: { ...r.modelOff, milliseconds: 0 }, modelOn: { ...r.modelOn, milliseconds: 0 }, gates: { ...r.gates, milliseconds: 0 } });

describe("the stand-in model, on a synthetic corpus", () => {
  const { corpus, library } = syntheticCorpus(pack, 3, 60);
  it("is labelled stand-in and synthetic, and says it is not an acceptance result", async () => {
    const r = await modelExperiment(corpus, pack, library, standInAsk(), { model: "stand-in", standIn: true });
    assert.equal(r.label, "SYNTHETIC");
    assert.equal(r.standIn, true);
    assert.match(r.note, /STAND-IN MODEL/);
    assert.match(r.note, /not an acceptance result/);
    assert.match(formatModel(r), /STAND-IN/);
    assert.equal(r.rule.provisional, true, "the rule is marked provisional until the designer fixes it");
  });
  it("its planted mistakes (a value no span holds, a private field, a changed spelling) are refused by the gates already in place, and none reaches the owner", async () => {
    const r = await modelExperiment(corpus, pack, library, standInAsk(), { model: "stand-in", standIn: true });
    assert.ok(r.gates.refused > 0, "the planted mistakes were refused");
    assert.equal(r.gates.notInAnySpan, 0, "no proposal that no span holds");
    assert.equal(r.gates.private, 0, "no proposal for a private field");
    assert.equal(r.modelOn.privateProposed, 0);
    assert.equal(r.gatesHeld, true);
  });
  it("is repeatable", async () => {
    const a = await modelExperiment(corpus, pack, library, standInAsk(), { model: "stand-in", standIn: true });
    const b = await modelExperiment(corpus, pack, library, standInAsk(), { model: "stand-in", standIn: true });
    assert.deepEqual(strip(a), strip(b));
  });
  it("the report holds counts, never a word of the corpus", async () => {
    const r = await modelExperiment(corpus, pack, library, standInAsk(), { model: "stand-in", standIn: true });
    const text = JSON.stringify(r);
    for (const it of corpus.items) for (const w of it.truth.player.split(" ")) assert.ok(!text.includes(w), w);
  });
});

describe("what the model adds is measured by the same clicks", () => {
  // An oracle that reads a player's name out of the words when it is there: it knows what the library does not (the owner's library is missing a quarter of the players).
  const { corpus, library } = syntheticCorpus(pack, 5, 60);
  const players = corpus.items.map((i) => i.truth.player);
  const oracle: Ask = async (prompt) => {
    const text = prompt.slice(prompt.indexOf("Task: fields")).toUpperCase();
    const hit = players.find((p) => text.includes(p.toUpperCase()));
    return { fields: hit ? [{ field: "player", value: hit.toUpperCase() }] : [] };
  };
  it("a model that finds what the library misses raises recall; a model that finds nothing changes nothing", async () => {
    const withIt = await modelExperiment(corpus, pack, library, oracle, { model: "oracle", standIn: false });
    const without = await modelExperiment(corpus, pack, library, async () => ({ fields: [] }), { model: "silent", standIn: false });
    assert.ok(withIt.gain.recall > 0, `recall rose (${withIt.gain.recall})`);
    assert.ok(withIt.gain.modelOnlyCorrect > 0);
    assert.equal(without.gain.recall, 0);
    assert.equal(without.gain.clicksChange, 0);
    assert.equal(without.meetsProposedRule, false, "adding nothing does not meet the rule");
    assert.equal(withIt.label, "SYNTHETIC", "an oracle on made-up photographs is still synthetic");
  });
  it("a value the library already proposed is not counted twice", async () => {
    const { extra } = await modelProposals(corpus, pack, standInAsk(), "stand-in");
    assert.ok(extra.size > 0);
    const dup = await modelExperiment(corpus, pack, library, standInAsk(), { model: "stand-in", standIn: true });
    assert.equal(dup.modelOn.proposals, dup.modelOff.proposals, "the stand-in only repeats the library on this corpus");
  });
  it("a model that is down gives no proposals and does not stop the run", async () => {
    const down: Ask = async () => {
      throw new Error("connection refused");
    };
    const r = await modelExperiment(corpus, pack, library, down, { model: "down", standIn: false });
    assert.ok(r.gates.failed > 0);
    assert.equal(r.gain.recall, 0);
    assert.equal(r.gatesHeld, true);
  });
  it("the provisional rule is exactly: recall +5 points, precision down at most 2 points, no more clicks", () => {
    assert.deepEqual({ ...MODEL_RULE }, { provisional: true, recallGain: 0.05, precisionLoss: 0.02, clicksNotHigher: true });
  });
});

describe("a real model server, by its address", () => {
  let model: Awaited<ReturnType<typeof stubModel>>;
  after(() => model?.server.close());
  it("is reached and named; none reachable is said plainly; the command line runs against it", async () => {
    const { corpus } = syntheticCorpus(pack, 2, 40);
    model = await stubModel([], (task, lines) => (task === "fields" ? { fields: [{ field: "year", value: /\b(19|20)\d\d\b/.exec(lines.map((l) => l.text).join(" "))?.[0] ?? "" }] } : {}));
    const m = await realModel(model.url);
    assert.ok(!("why" in m));
    assert.equal((m as { name: string }).name, "Qwen3-1.7B-Q4_K_M");
    const none = await realModel("http://127.0.0.1:9");
    assert.ok("why" in none);
    void corpus;
    // Not spawnSync: the stand-in server lives in this process and must be free to answer.
    const run = (args: string[]) =>
      new Promise<{ status: number | null; stdout: string; stderr: string }>((done) => {
        const p = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", new URL("../src/cli.ts", import.meta.url).pathname, "experiment", "model", ...args]);
        let stdout = "";
        let stderr = "";
        p.stdout.on("data", (d) => (stdout += d));
        p.stderr.on("data", (d) => (stderr += d));
        p.on("close", (status) => done({ status, stdout, stderr }));
      });
    const ok = await run(["--synthetic", "--items", "30", "--model-url", model.url]);
    assert.equal(ok.status, 0, ok.stderr + ok.stdout);
    assert.match(ok.stdout, /model: Qwen3-1\.7B-Q4_K_M/);
    assert.match(ok.stdout, /SYNTHETIC corpus, model Qwen3-1\.7B-Q4_K_M/);
    assert.doesNotMatch(ok.stdout, /STAND-IN/);
    const bad = await run(["--synthetic", "--model-url", "http://127.0.0.1:9"]);
    assert.notEqual(bad.status, 0);
    assert.match(bad.stdout + bad.stderr, /No local model to measure/);
    const stand = await run(["--synthetic", "--items", "30"]);
    assert.equal(stand.status, 0);
    assert.match(stand.stdout, /STAND-IN/);
  });
});
