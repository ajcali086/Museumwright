/**
 * The notes gate and what a reader can't see (designers' finding on #118, 2026-12-22; Andrew: fix in #118). An unseen character inside a
 * word counted as spacing, so a private title written with one passed the gate and read normally once published. And a letter of another
 * alphabet that is drawn like a Latin one made a different word. Each attack is named. Data: SYNTHETIC (made-up names).
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { noteIndex, overlaps, readings } from "../src/notescan.ts";
import { freshMuseum, run } from "./helpers.ts";

const TITLE = "The Quillfeather Letters";
const BODY = "Hesper Quillfeather buried the strongbox beneath the third willow by the old mill race in the winter of 1931.";
const idx = noteIndex({ titles: [TITLE, "Brannagh", "Tom"], texts: [BODY] });

const long = noteIndex({ titles: [], texts: ["strangelyworded parliamentary documentation archive"] });

const UNSEEN: [string, string][] = [
  ["zero-width space", "\u200b"], ["zero-width non-joiner", "\u200c"], ["zero-width joiner", "\u200d"], ["word joiner", "\u2060"], ["byte-order mark", "\ufeff"],
  ["soft hyphen", "\u00ad"], ["left-to-right mark", "\u200e"], ["right-to-left override", "\u202e"], ["direction isolate", "\u2066"], ["Arabic letter mark", "\u061c"],
  ["grapheme joiner", "\u034f"], ["variation selector", "\ufe0f"], ["supplementary variation selector", "\u{e0101}"], ["tag character", "\u{e0041}"], ["Mongolian vowel separator", "\u180e"],
  ["Hangul filler", "\u3164"], ["half-width Hangul filler", "\uffa0"], ["invisible times", "\u2062"], ["interlinear anchor", "\ufff9"], ["control code", "\u0007"], ["delete", "\u007f"], ["C1 control", "\u0090"],
];

describe("notes gate: characters a reader can't see (attack: a private title split by one)", () => {
  for (const [name, c] of UNSEEN) {
    it(`attack: ${name}, inside a word, between words, and both at once`, () => {
      assert.equal(overlaps(`About the Quill${c}feather Letters today.`, idx), true, "inside a word");
      assert.equal(overlaps(`About The${c}Quillfeather${c}Letters today.`, idx), true, "between words");
      assert.equal(overlaps(`About The${c}Quill${c}feather Let${c}ters today.`, idx), true, "both at once");
      assert.equal(overlaps(`${c}Bran${c}nagh${c}`, idx), true, "a one-word title");
      assert.equal(overlaps(`the strong${c}box beneath the third wil${c}low by the old mill`, idx), true, "a run of 8 words");
      assert.equal(overlaps(`strangely${c}worded par${c}liamentary documentation`, long), true, "a run of 40 characters, fewer than 8 words");
    });
  }
  it("attack: a character in every gap", () => assert.equal(overlaps([..."The Quillfeather Letters"].join("\u200b"), idx), true));
  it("attack: a strike-through or underline drawn over the letters", () => {
    assert.equal(overlaps([..."Brannagh"].map((c) => `${c}\u0336`).join(""), idx), true);
    assert.equal(overlaps([..."Quillfeather"].map((c) => `${c}\u0332`).join("").replace(/^/, "the ") + " letters", idx), true);
  });
  it("attack: the characters as a page spells them", () => {
    for (const e of ["&shy;", "&#173;", "&#xAD;", "&ZeroWidthSpace;", "&#8203;", "&zwnj;", "&NoBreak;"]) assert.equal(overlaps(`<p>The Quill${e}feather Letters</p>`, idx), true, e);
  });
  it("attack: the hidden record's own words hold one (pasted or read off a photograph), and the note doesn't", () => {
    for (const t of ["The Quill\u00adfeather Letters", "The\u200bQuillfeather\u200bLetters"]) assert.equal(overlaps("the quillfeather letters", noteIndex({ titles: [t], texts: [] })), true);
  });
  it("control: tabs and line ends are still spacing, and unseen characters in harmless words block nothing", () => {
    assert.equal(overlaps("The\tQuillfeather\r\nLetters", idx), true);
    for (const [, c] of UNSEEN) assert.equal(overlaps(`A har${c}vest at the mill${c}pond, by the${c}road.`, idx), false);
    assert.equal(overlaps("👩\u200d👩\u200d👧 at the lake ❤\ufe0f", idx), false);
    assert.equal(overlaps("می\u200cخواهم کتاب\u200cها", idx), false, "Persian spelling uses one between parts of a word");
  });
  it("control: ordinary text has one reading, so it is judged exactly as before", () => {
    for (const t of ["Grandma's house, 1931 — the well & the mill.", "Crème brûlée à Orléans", "Москва, весна 1931", "東京の写真"]) assert.equal(readings(t).length, 1, t);
  });
});

describe("notes gate: look-alike letters (attack: a private title with letters of another alphabet)", () => {
  it("attack: one Cyrillic or Greek letter in a Latin word", () => {
    for (const t of ["The Quillfe\u0430ther Letters", "The Quillf\u0435ather L\u0435tters", "Br\u0430nnagh", "\u0412rannagh", "Brann\u03b1gh", "The Qu\u0456llfeather Letters", "T\u041eM"]) assert.equal(overlaps(`About ${t} today`, idx), true, t);
  });
  it("attack: a look-alike letter and an unseen character together", () => assert.equal(overlaps("Br\u0430n\u200bnagh", idx), true));
  it("attack: a whole word of look-alikes in an English note", () => assert.equal(overlaps("Letters from \u0422\u041e\u041c about the farm", idx), true));
  it("control: real Russian, Ukrainian, Greek and Bulgarian text matches no English title, even words drawn alike", () => {
    const drawn = noteIndex({ titles: ["Tom", "Mama", "Poca", "Coca", "Kent", "Tote", "Maxi", "Open", "Core", "Cape"], texts: [] });
    for (const t of ["ТОМ ВТОРОЙ. Мама мыла раму, роса на траве.", "Второй том, мама и роса.", "Сорок сорок, оса у реки, хор поёт.", "Мій кіт спить, а мама читає том.", "Η Μαρία και το ΤΟΜ βιβλίο της μαμάς.", "Мама чете първия ТОМ на книгата."]) assert.equal(overlaps(t, drawn), false, t);
  });
  it("control: a title in Cyrillic or Greek still blocks, whatever its case", () => {
    const own = noteIndex({ titles: ["Вера Соколова", "Ελένη Παππά"], texts: [] });
    assert.equal(overlaps("Письмо, ВЕРА СОКОЛОВА, 1931", own), true);
    assert.equal(overlaps("από την ΕΛΈΝΗ ΠΑΠΠΆ", own), true);
    assert.equal(overlaps("Вера Иванова", own), false);
  });
  it("control: units and symbols beside Latin letters block nothing", () => assert.equal(overlaps("5 μm film, α-helix, ΔT of 3 K, π and Ω", noteIndex({ titles: ["Tom", "Helix Diary"], texts: [] })), false));
});

it("attack, on the published site: a note with a split private title keeps its record off, in the museum's own build", () => {
  const dir = freshMuseum("unseen");
  const w = (p: string, x: unknown) => writeFileSync(join(dir, p), JSON.stringify(x, null, 2) + "\n");
  const v = { rights_holder: "unknown", held: true, status: "verified", credit: "", kind: "document", passages: [{ id: "p1", text: "Plain words." }] };
  mkdirSync(join(dir, "src/model/records"), { recursive: true });
  const note = (n: string) => [{ date: "2026-12-22", note: n }];
  w("src/model/records/r-0001.json", { ...v, id: "r-0001", title: "Shown one", notes: note("With the Quill\u200bfeather Letters.") });
  w("src/model/records/r-0002.json", { ...v, id: "r-0002", title: "Shown two", notes: note("With the Quillfe\u0430ther Letters.") });
  w("src/model/records/r-0003.json", { ...v, id: "r-0003", title: "Shown three", notes: note("With the mill\u200bpond.") });
  w("src/model/records/r-0004.json", { ...v, id: "r-0004", title: TITLE, visibility: "private" });
  const r = run(dir, "scripts/build-public.ts");
  assert.equal(r.code, 0, r.out);
  const ids = JSON.parse(readFileSync(join(dir, "public/data/museum.json"), "utf8")).records.map((x: { id: string }) => x.id);
  assert.deepEqual(ids, ["r-0003"]);
});
