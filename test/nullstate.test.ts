/**
 * The zero-AI first stage: which printed tokens are not words. The tokens the
 * designer checked by hand are held here, with the tuning decisions.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectNullState, extractLockedSignals, filterOcrSpans } from "../src/nullState.ts";

const valid = (t: string, ctx = {}) => detectNullState(t, ctx).valid;

describe("null-state verdicts", () => {
  it("lets real words and codes through", () => {
    for (const t of ["MANTLE", "1952", "PSA", "SCHMIDT", "STRENGTH", "RHYTHM", "TOPPS", "SERINO", "COLACURCIO", "Yankees", "No.", "311", "9.5"]) assert.equal(valid(t), true, t);
  });
  it("nulls noise", () => {
    for (const t of ["XXXX", "@#$%^&", "AEIOU", "BCDFGH", "-----", "OOOO"]) assert.equal(valid(t), false, t);
    assert.deepEqual(detectNullState("AEIOU").reasons, ["pure-vowel"]);
    assert.deepEqual(detectNullState("BCDFGH").reasons, ["pure-consonant"]);
    assert.ok(detectNullState("XXXX").reasons.includes("repetition-trap"));
  });
  it("W and Y count as vowels", () => {
    assert.equal(valid("RHYTHM"), true);
    assert.equal(valid("CWM"), true);
    assert.equal(valid("SYLPH"), true);
  });
  it("H is neutral in a consonant run: it neither extends nor breaks one (decided, not accidental)", () => {
    assert.equal(valid("STRENGTH"), true);
    assert.equal(valid("SCHMIDT"), true);
    assert.equal(valid("NGTHS"), false, "no vowel anywhere is still all consonants");
    assert.equal(valid("ABCDHE"), true, "three consonants, H, then a vowel: short run");
    assert.ok(detectNullState("ABCDFGHJ").reasons.includes("solute-lock"), "six consonants after a vowel lock");
    assert.equal(valid("ABCDFHGE"), false, "BCDF, H, G: the H does not reset the run, so it is five and locks");
  });
  it("the library is the allowlist: NM-MT and friends bypass the null verdicts", () => {
    assert.equal(valid("NM-MT"), true, "a locked grade code");
    assert.equal(valid("NMMT"), true);
    assert.equal(valid("BCDFGH"), false);
    assert.equal(valid("BCDFGH", { allow: (n: string) => n === "BCDFGH" }), true, "unless the collection keeps that very term");
    assert.equal(detectNullState("BCDFGH", { allow: (n: string) => n === "BCDFGH" }).bypassed, "allowlist");
  });
  it("numeric repetition is a card number, not a trap", () => {
    for (const t of ["111", "000", "7777", "22"]) assert.equal(valid(t), true, t);
    assert.equal(valid("00000"), false);
    assert.equal(valid("99999"), false);
  });
  it("severity is an ordinal, not a probability", () => {
    assert.equal(detectNullState("MANTLE").severity, 0);
    assert.ok(detectNullState("XXXX").severity > 0 && detectNullState("XXXX").severity <= 1);
  });
});

describe("filtering spans", () => {
  it("keeps a span with one valid token, but strips the null tokens out of it and marks them", () => {
    const r = filterOcrSpans(["MICKEY XXXX MANTLE @#$% 1952"]);
    assert.equal(r.kept.length, 1);
    assert.equal(r.kept[0].text, "MICKEY MANTLE 1952");
    assert.equal(r.kept[0].nullTokens.length, 2);
    assert.equal(r.kept[0].original, "MICKEY XXXX MANTLE @#$% 1952");
  });
  it("drops a span of nothing but noise, and counts by reason (never the text)", () => {
    const r = filterOcrSpans(["XXXX AEIOU", "TOPPS 1952", "@#$%"]);
    assert.equal(r.kept.length, 1);
    assert.equal(r.dropped.length, 2);
    assert.ok(r.byReason["repetition-trap"] >= 1 && r.byReason["pure-vowel"] >= 1 && r.byReason["span-dropped"] === 2);
    assert.ok(!JSON.stringify(r.byReason).includes("TOPPS"));
  });
  it("a grade in a span survives when the pack allows it", () => {
    const r = filterOcrSpans(["PSA 7 NM-MT"]);
    assert.equal(r.kept[0].text, "PSA 7 NM-MT");
    assert.equal(r.kept[0].nullTokens.length, 0);
  });
});

describe("locked signals", () => {
  it("reads graders (with grade) and years by pattern", () => {
    const s = extractLockedSignals("1952 TOPPS PSA 7 NM and BGS 9.5, SGC 10, CGC, CSG 8, BVG 6", { year: 2026 });
    assert.deepEqual(s.filter((x) => x.kind === "grader").map((x) => `${x.value}${x.grade ? " " + x.grade : ""}`), ["PSA 7", "BGS 9.5", "SGC 10", "CGC", "CSG 8", "BVG 6"]);
    assert.deepEqual(s.filter((x) => x.kind === "year").map((x) => x.value), ["1952"]);
  });
  it("years follow the calendar, not a fixed 2029 ceiling", () => {
    assert.deepEqual(extractLockedSignals("copyright 2031", { year: 2030 }).map((x) => x.value), ["2031"], "the year after this one is allowed");
    assert.deepEqual(extractLockedSignals("copyright 2033", { year: 2030 }), [], "further out is not a year of a thing");
    assert.deepEqual(extractLockedSignals("2030 and 2041", { year: 2040 }).map((x) => x.value), ["2030", "2041"], "it moves with the clock");
  });
});

describe("in the intake: noise never reaches the sealed words, the proposals, or the log", () => {
  it("a photograph whose reading is half glare seals only the real words, and says what was dropped by reason, with no values", async () => {
    const { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const { execFileSync } = await import("node:child_process");
    const { freshMuseum, jsonIn, mw, stubModel, tmp } = await import("./helpers.ts");
    const { ocrSpansOf, readOcr } = await import("../src/ocrstore.ts");
    const { createVault, unlockOwner } = await import("../src/vault.ts");
    process.env.MW_VAULT_FAST = "1";
    const dir = freshMuseum("nullstate-intake");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_ocr: true, media_policy: "strip" }));
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    g("init", "-q"); g("add", "-A"); g("commit", "-qm", "m");
    createVault(dir, "a passcode for the vault");
    const script = join(tmp("ns-engine"), "ocr.sh");
    writeFileSync(script, '#!/bin/sh\nprintf "1952 TOPPS XXXX MICKEY MANTLE @#\\$%%\\nAEIOU BCDFGH\\nPSA 7 NM-MT 111\\n"\n');
    chmodSync(script, 0o755);
    const model = await stubModel([], () => ({ fields: [], pairs: [], questions: [], gaps: [], links: [] }));
    try {
      const intake = join(tmp("ns-in"), "in");
      mkdirSync(intake, { recursive: true });
      copyFileSync(new URL("./fixtures/angie/plate-01.jpg", import.meta.url), join(intake, "card.jpg"));
      const out = await mw(["add", intake, "--museum", dir], { MW_MODEL_URL: model.url, MW_OCR_CMD: script });
      assert.equal(out.code, 0, out.out);
      assert.match(out.out, /left out noise before reading \(.*repetition-trap/);
      assert.ok(!/XXXX|AEIOU|BCDFGH/.test(out.out), "the log says why, never which tokens");
      const item = jsonIn(join(dir, "src/model/records")).find((r) => r.kind === "object")!;
      const hash = (item.source as { input_hash: string }).input_hash;
      assert.deepEqual(ocrSpansOf(dir, hash), ["ocr"]);
      const key = unlockOwner(dir, "a passcode for the vault");
      const text = readOcr(dir, key, hash)[0].text;
      assert.equal(text, "1952 TOPPS MICKEY MANTLE PSA 7 NM-MT 111", "noise stripped; the grade, the year and the card number kept");
    } finally {
      model.server.close();
    }
  });
});
