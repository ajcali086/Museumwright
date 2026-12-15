import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { baseFor, emptyLibrary, learn } from "../src/lexicon.ts";
import { libraryProposals } from "../src/lexpropose.ts";
import { distance, recover, vocabFor } from "../src/typos.ts";
import type { Pack } from "../src/pack.ts";

const pack = JSON.parse(readFileSync(new URL("../structure/packs/collector.json", import.meta.url), "utf8")) as Pack;
const lib = emptyLibrary();
learn(lib, { type: "kept", field: "player", value: "Jordan" }, pack);
learn(lib, { type: "kept", field: "player", value: "Mantle" }, pack);
learn(lib, { type: "kept", field: "set", value: "Bowman" }, pack);
learn(lib, { type: "kept", field: "player", value: "Mays" }, pack);
learn(lib, { type: "kept", field: "player", value: "Mayo" }, pack);
const vocab = vocabFor(lib, baseFor("collector"), new Set(["player", "set"]));
const r = (t: string) => recover(t, vocab);

describe("typo recovery by shape", () => {
  it("distance", () => {
    assert.equal(distance("BOWMAN", "BOWMAN", 2), 0);
    assert.equal(distance("BOWMEN", "BOWMAN", 2), 1);
    assert.ok(distance("ZZZZZZ", "BOWMAN", 2) > 2);
  });
  it("digits standing for letters: B0WMAN, J0RDAN", () => {
    assert.equal(r("B0WMAN")?.canon, "Bowman");
    assert.equal(r("J0RDAN")?.canon, "Jordan");
    assert.equal(r("J0RDAN")?.how, "confusable");
    assert.equal(r("B0WMAN")?.field, "set");
  });
  it("a slip or two whose consonants still converge: MANTLF, JORDEN", () => {
    assert.equal(r("MANTLF")?.canon, "Mantle");
    assert.equal(r("JORDEN")?.canon, "Jordan");
    assert.equal(r("BOWMEN")?.canon, "Bowman");
  });
  it("does not guess: a different word, a known word, a number, an ambiguity", () => {
    assert.equal(r("BANKER"), null, "different consonants");
    assert.equal(r("JORDAN"), null, "already known: exact, not a typo");
    assert.equal(r("19520"), null);
    assert.equal(r("MAYX"), null, "MAYS or MAYO: two answers is none");
    assert.equal(r("XYZW"), null);
    assert.equal(r("0000"), null);
  });
});

describe("typo recovery in the pipeline", () => {
  it("proposes under the photograph's own spelling, citing it, with the collection's spelling to keep, and says why", () => {
    const prov = { file: "x", extracted_at: "2026-01-01T00:00:00Z" };
    const text = "1952 B0WMAN J0RDAN No. 8";
    const out = libraryProposals([{ record: "h", span: "ocr", text, prov }], pack, lib, { year: 2026 });
    const built = out.items.map((i) => i.build("c-1", () => "r-1") as { proposed_text: string; canonical?: string; cites: { quote: string }[]; reason: string });
    const bowman = built.find((b) => b.proposed_text === "set: B0WMAN")!;
    assert.ok(bowman, built.map((b) => b.proposed_text).join(" | "));
    assert.equal(bowman.canonical, "Bowman");
    assert.deepEqual(bowman.cites.map((c) => c.quote), ["B0WMAN"], "the verbatim span");
    assert.match(bowman.reason, /misreading/);
    assert.equal(built.find((b) => b.proposed_text === "player: J0RDAN")?.canonical, "Jordan");
    assert.ok(text.includes("B0WMAN"), "the sealed words are never rewritten");
  });
  it("entities are a vocabulary too", () => {
    const prov = { file: "x", extracted_at: "2026-01-01T00:00:00Z" };
    const empty = emptyLibrary();
    const out = libraryProposals([{ record: "h", span: "ocr", text: "SCHM1DT 1970", prov }], pack, empty, { year: 2026, entities: [{ field: "player", canon: "Schmidt" }] });
    const built = out.items.map((i) => i.build("c-1", () => "r-1") as { proposed_text: string; canonical?: string });
    assert.equal(built.find((b) => b.proposed_text === "player: SCHM1DT")?.canonical, "Schmidt");
  });
  it("private fields are never offered a recovery", () => {
    const l = emptyLibrary();
    const prov = { file: "x", extracted_at: "2026-01-01T00:00:00Z" };
    const out = libraryProposals([{ record: "h", span: "ocr", text: "CERT 48213377 L0CATI0N", prov }], pack, l, { year: 2026 });
    assert.deepEqual(out.items.filter((i) => /cert_number|location/.test(JSON.stringify(i.build("c", () => "r")))), []);
  });
  it("is quick against a ten-thousand-term library", () => {
    const big = emptyLibrary();
    for (let i = 0; i < 10_000; i++) big.terms[`player|W${i}`] = { canon: `Wordname${String.fromCharCode(97 + (i % 26))}${i}`, field: "player", kept: 2, dismissed: 0, seen: 0, last: 0, variants: [] };
    const v = vocabFor(big, baseFor("collector"), new Set(["player", "set"]));
    const t = performance.now();
    for (let i = 0; i < 100; i++) recover("Wordnamez" + (i % 90), v);
    const each = (performance.now() - t) / 100;
    console.log(`  latency: typo recovery ${each.toFixed(3)} ms per unknown word, 10k-term vocabulary`);
    assert.ok(each < 10);
  });
});
