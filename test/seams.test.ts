import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { splitSeams, splitToken } from "../src/seams.ts";
import { allowlist, baseFor, emptyLibrary, learn } from "../src/lexicon.ts";
import { extractLockedSignals } from "../src/nullState.ts";

const lib = emptyLibrary();
learn(lib, { type: "kept", field: "set", value: "Chrome" });
const known = allowlist(lib, baseFor("collector"));
const split = (t: string) => splitToken(t, known, 2026)?.parts;

describe("token seams", () => {
  it("splits digits from letters", () => {
    assert.deepEqual(split("1986FLEER"), ["1986", "FLEER"]);
    assert.deepEqual(split("PSA10"), ["PSA", "10"]);
    assert.deepEqual(split("BGS9.5"), ["BGS", "9.5"]);
    assert.deepEqual(split("1952TOPPS"), ["1952", "TOPPS"]);
  });
  it("splits at symbols", () => {
    assert.deepEqual(split("NO.311"), ["NO.", "311"]);
    assert.deepEqual(split("FLEER/1986"), ["FLEER/", "1986"]);
    assert.equal(split("#311X"), undefined);
  });
  it("splits a run of letters only where it is made of known terms", () => {
    assert.deepEqual(split("GEMMT10"), ["GEM", "MT", "10"]);
    assert.deepEqual(split("TOPPSCHROME"), ["TOPPS", "CHROME"]);
    assert.equal(split("MANTLEXQZ"), undefined, "an unknown run is left whole");
  });
  it("leaves alone what the vocabulary or the page already keeps whole", () => {
    for (const t of ["NM-MT", "TOPPS", "1ST", "22ND", "9A", "MANTLE", "48213377", "A1B2C3D4"]) assert.equal(split(t), undefined, t);
  });
  it("only inserts spaces: the original is untouched, every piece is a substring of it", () => {
    const text = "1986FLEER PSA10 GEMMT10 NO.311 Michael Jordan";
    const r = splitSeams(text, known, 2026);
    assert.equal(r.text, "1986 FLEER PSA 10 GEM MT 10 NO. 311 Michael Jordan");
    assert.equal(r.text.replace(/ /g, ""), text.replace(/ /g, ""));
    for (const s of r.seams) for (const p of s.parts) assert.ok(s.original.includes(p), `${p} in ${s.original}`);
  });
  it("lets locked signals see what the glue hid", () => {
    assert.deepEqual(extractLockedSignals("PSA10", { year: 2026 }), [], "glued: nothing is seen");
    const r = splitSeams("1986FLEER PSA10", known, 2026);
    const sig = extractLockedSignals(r.text, { year: 2026 });
    assert.deepEqual(sig.map((s) => `${s.kind}:${s.value}${"grade" in s && s.grade ? " " + s.grade : ""}`), ["grader:PSA 10", "year:1986"]);
  });
  it("is quick: a long page of text in well under a millisecond a token", () => {
    const page = Array.from({ length: 400 }, (_, i) => (i % 5 === 0 ? "1986FLEER" : i % 5 === 1 ? "PSA10" : "Mantle")).join(" ");
    const t = performance.now();
    for (let i = 0; i < 20; i++) splitSeams(page, known, 2026);
    const each = (performance.now() - t) / 20;
    console.log(`  latency: seams ${each.toFixed(2)} ms for 400 tokens`);
    assert.ok(each < 20);
  });
});

describe("seams in the pipeline", () => {
  it("proposes from glued tokens, citing the glued original, and the span is untouched", async () => {
    const { libraryProposals } = await import("../src/lexpropose.ts");
    const pack = JSON.parse((await import("node:fs")).readFileSync(new URL("../structure/packs/collector.json", import.meta.url), "utf8"));
    const text = "1986FLEER PSA10 NO.311";
    const prov = { file: "x", extracted_at: "2026-01-01T00:00:00Z" };
    const r = libraryProposals([{ record: "h1", span: "ocr", text, prov }], pack, emptyLibrary(), { year: 2026 });
    assert.ok(r.seams >= 3);
    const built = r.items.map((i) => i.build("c-1", () => "r-1") as { proposed_text: string; cites: { quote: string }[]; reason: string });
    const by = (s: string) => built.find((b) => b.proposed_text === s)!;
    for (const want of ["year: 1986", "set: FLEER", "grader: PSA", "grade: 10", "card_number: 311"]) assert.ok(by(want), `${want} in ${built.map((b) => b.proposed_text)}`);
    assert.deepEqual(by("set: FLEER").cites.map((c) => c.quote), ["1986FLEER"], "the quote is the glued token as printed");
    assert.match(by("set: FLEER").reason, /glued token/);
    for (const b of built) assert.ok(b.cites.every((c) => text.includes(c.quote) && c.quote.includes(b.proposed_text.replace(/^[^:]*: /, ""))), "verbatim, and holding the value");
  });
});
