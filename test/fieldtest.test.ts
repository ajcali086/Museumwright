/** The field test: photographs in, counts out; read-only, and never a word in the report (Spirit of Martinez is the worked example). */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { describe as text, describeEvaluation, evaluate, fieldTest, makeExample, matchDocuments, parseLevels, PROVISIONAL_LEVELS, readLabels, scoreAt, splitHoldout, tokensOf, wordsOf, type Report } from "../src/fieldtest.ts";
import { ocrAvailable } from "../src/ocr.ts";
import { MW, tmp } from "./helpers.ts";

const haveTools = ocrAvailable() && spawnSync("convert", ["-version"]).status === 0;
const write = (dir: string, path: string, data: unknown) => { mkdirSync(join(dir, path, ".."), { recursive: true }); writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n"); };

/** A small hand-made museum like Spirit of Martinez: no meta/sequences.json, its words in notes and document fields, not passages. */
function handMade() {
  const dir = tmp("fieldtest-museum");
  const note = (t: string) => [{ date: "2026-10-02", note: t }];
  write(dir, "src/model/records/aircraft.json", { id: "aircraft", kind: "object", title: "B-17G Flying Fortress bomber", notes: note("The bomber Spirit of Martinez was built at Long Beach in 1944 and flew bombing missions over Germany with the Eighth Air Force before being scrapped at Kingman Arizona after the war ended.") });
  write(dir, "src/model/records/airmanid.json", { id: "airmanid", kind: "document", title: "Airman identification card", document: { type: "identification", number: "Form ACA 935", issued_by: "Civil Aeronautics Administration" }, notes: note("Pilot licence card kept with his flight logbook.") });
  write(dir, "src/model/entities/martinez.json", { id: "e1", slug: "martinez", kind: "place", label: "Martinez", aliases: [] });
  return dir;
}

describe("the field test's matching", () => {
  it("counts a rare shared word for more than a common one, and wants three shared words to say likely", () => {
    const rec = [{ id: "a", kind: "document", text: "bomber crew scrapped Kingman Arizona war ended" }, { id: "b", kind: "document", text: "war ended parade street" }];
    const m = matchDocuments(tokensOf("the bomber crew was scrapped at Kingman Arizona"), rec);
    assert.equal(m[0].record, "a");
    assert.equal(m[0].level, "likely");
    assert.ok(!m.some((x) => x.record === "b" && x.level === "likely"));
  });
  it("reads a hand-made museum's words from its notes and fields", () => {
    const w = wordsOf({ title: "T", notes: [{ note: "in a note" }], document: { number: "Form ACA 935" } });
    assert.match(w, /in a note/);
    assert.match(w, /ACA 935/);
  });
});

describe("a field test on stand-in photographs (SYNTHETIC)", { skip: !haveTools && "needs tesseract and ImageMagick" }, () => {
  it("reads them, matches the clipping to its record, writes nothing to the museum, and puts no word in the report", async () => {
    const dir = handMade();
    const before = JSON.stringify(readdirSync(dir, { recursive: true }).sort());
    const files = makeExample(dir, tmp("fieldtest-photos"));
    assert.ok(files.length >= 3, `${files.length} stand-ins`);
    const r = await fieldTest(dir, files, { label: "SYNTHETIC", corpus: "test", build: "test" });
    assert.equal(r.totals.photographs, files.length);
    assert.ok(r.totals.read >= 3);
    assert.ok(r.photos.some((p) => p.documents.some((d) => d.record === "aircraft" && d.level === "likely")), "the clipping of the aircraft's note matches the aircraft");
    assert.equal(JSON.stringify(readdirSync(dir, { recursive: true }).sort()), before, "the museum is only read");
    const json = JSON.stringify(r);
    for (const word of ["Kingman", "Germany", "Eighth", "bomber"]) assert.ok(!json.includes(word), `"${word}" is in the report`);
    assert.match(text(r), /SYNTHETIC/);
  });
  it("mw field-test --example runs from the command line against a museum with no meta/sequences.json", () => {
    const out = execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", MW, "field-test", "--example", "--museum", handMade()], { encoding: "utf8" });
    assert.match(out, /SYNTHETIC/);
    assert.match(out, /Nothing was written/);
  });
});

/** A report made by hand (SYNTHETIC numbers), shaped like the first REAL run's totals, to pin the wording. */
function handReport(photos: Partial<Report["photos"][number]>[] = [], totals: Record<string, number> = {}): Report {
  const full = photos.map((p, i) => ({ id: `p${i + 1}`, hash: `h${i}`, outcome: "ok" as const, clarity: null, tokens: 9, facets: [], queuedFacets: [], yearOnly: 0, names: { known: 0, fresh: 0 }, documents: [], objects: [], pairs: [], would: { queue: 0, matches: 0 }, ...p }));
  return { label: "SYNTHETIC", corpus: "hand-made", date: "2026-12-20", build: "test", museum: "1 record", levels: PROVISIONAL_LEVELS, photos: full, totals: { photographs: 39, read: 37, noise: 1, unread: 1, withDocumentMatch: 4, likelyDocumentMatch: 0, withObjectMatch: 1, conflicted: 1, pairedWithinRun: 0, wouldQueue: 80, freshNames: 72, fieldSignals: 8, knownNamesSeen: 26, yearOnlyLeftOut: 11, ...totals } };
}

describe("the field test's counts reconcile (Shuck's ruling, 2026-12-20)", () => {
  it("states one queued total, new names plus field signals, and keeps known-name sightings apart as not queued", () => {
    const out = text(handReport());
    assert.match(out, /Would queue 80 proposals = 72 new names \+ 8 field signals/);
    assert.match(out, /Not queued: 26 sightings of names you already keep; 11 objects that agreed on a year alone/);
    assert.doesNotMatch(out, /\(72 new names, 26 sightings/, "the old wording that read as 26 + 72 = 98 queued is gone");
    assert.match(out, /provisional first guesses, not settled/);
  });
});

describe("a year alone is no match (Shuck's ruling, 2026-12-20)", () => {
  it("a document sharing only years and one word with the photograph is no match, and years add nothing to a score", () => {
    const rec = [{ id: "a", kind: "document", text: "1944 1945 1946 letter home" }, { id: "b", kind: "document", text: "bomber crew scrapped Kingman" }];
    assert.deepEqual(matchDocuments(tokensOf("1944 1945 1946 letter"), rec), [], "three shared years and one word: no match");
    const withYears = matchDocuments(tokensOf("bomber crew scrapped 1944"), rec, { all: true }).find((m) => m.record === "b")!;
    const without = matchDocuments(tokensOf("bomber crew scrapped"), rec, { all: true }).find((m) => m.record === "b")!;
    assert.equal(withYears.score, without.score, "a year in the photograph neither raises nor dilutes the score");
    assert.equal(withYears.shared, 3);
  });
});

describe("tuning the levels on a labelled sample, with a hold-out", () => {
  const photo = (top: number | null, record: string, objects: { record: string; verdict: string }[] = []) => ({ top: top === null ? undefined : { record, score: top, shared: 3 }, objects });
  it("scores precision, recall and false queues at a floor, counting a match on a photograph that is no record as a false queue", () => {
    const s = scoreAt([{ ...photo(0.25, "merit"), label: "merit" }, { ...photo(0.2, "aircraft"), label: null }, { ...photo(0.05, "letter"), label: "letter" }, { ...photo(null, ""), label: "portrait" }], 0.15);
    assert.deepEqual(s, { photographs: 4, labelled: 3, proposed: 2, right: 1, falseQueues: 1, precision: 0.5, recall: 0.33 });
  });
  it("counts a pairing match as a proposal whatever the floor, and accepts any of several right records", () => {
    const s = scoreAt([{ ...photo(null, "", [{ record: "tampaorder", verdict: "pair" }, { record: "instrument", verdict: "conflicted" }]), label: ["tampaorder", "tampa2"] }], 0.9);
    assert.equal(s.right, 1);
    assert.equal(s.falseQueues, 0, "a conflict is shown to the owner, not queued as a match");
  });
  it("splits by content hash: the same every run, whatever the file order, and the two shares never overlap", () => {
    const ids = Array.from({ length: 20 }, (_, i) => ({ id: `p${i}`, hash: `hash${i}` }));
    const a = splitHoldout(ids, 0.3);
    const b = splitHoldout([...ids].reverse(), 0.3);
    assert.deepEqual([...a.holdout].sort(), [...b.holdout].sort());
    assert.equal(a.holdout.length, 6);
    assert.equal(a.tuning.filter((x) => a.holdout.includes(x)).length, 0);
  });
  it("picks the level on the tuning share only and judges it on the hold-out; with levels given it tunes nothing", () => {
    const photos = Array.from({ length: 20 }, (_, i) => ({ top: { record: i % 4 === 0 ? "wrong" : `r${i}`, score: 0.08 + (i % 5) * 0.01, shared: 3 } }));
    const r = handReport(photos as never);
    const labels = new Map(r.photos.map((p, i) => [p.id, `r${i}`]));
    const e = evaluate(r, labels);
    assert.equal(e.tuned, true);
    assert.ok(e.chosen.possible.score < PROVISIONAL_LEVELS.possible.score, "these right answers sit below the provisional floor, so tuning lowers it");
    assert.equal(e.onTuning.photographs + e.onHoldout.photographs, 20);
    assert.ok(e.onHoldout.falseQueues >= 0 && e.onHoldout.precision !== null);
    const out = describeEvaluation(e, r);
    assert.match(out, /judged on 6 it did not see/);
    assert.match(out, /proposed, not settled/);
    assert.match(out, /SYNTHETIC: this checks the harness and is never acceptance/);
    const t = evaluate(r, labels, { levels: parseLevels("possible=0.1") });
    assert.equal(t.tuned, false);
    assert.equal(t.onHoldout.photographs, 20, "a test on an unseen box judges every labelled photograph");
    assert.match(describeEvaluation(t, r), /Test only, levels given/);
  });
  it("reads labels by file name, leaves out a name that is no photograph, and refuses a level that isn't a number", () => {
    const { labels, unknown } = readLabels({ "merit.jpg": "merit", "portrait.jpg": null, "ghost.jpg": "x", "pair.jpg": ["a", "b"] }, ["/x/merit.jpg", "/x/portrait.jpg", "/x/pair.jpg"], ["p1", "p2", "p3"]);
    assert.deepEqual([...labels], [["p1", "merit"], ["p2", null], ["p3", ["a", "b"]]]);
    assert.deepEqual(unknown, ["ghost.jpg"]);
    assert.deepEqual(parseLevels("possible=0.2,shared=2"), { likely: { shared: 2, score: 0.3 }, possible: { score: 0.2 } });
    assert.throws(() => parseLevels("possible=lots"), /isn't a number/);
    assert.throws(() => parseLevels("auto=1"), /isn't one of/);
  });
});

describe("a year alone on a real reading (SYNTHETIC photograph)", { skip: !haveTools && "needs tesseract and ImageMagick" }, () => {
  it("an object that agrees on a year alone is left out and counted, a year alone queues nothing, and the totals reconcile", async () => {
    const dir = handMade();
    const folder = tmp("fieldtest-year");
    const file = join(folder, "letter.png");
    execFileSync("convert", ["-size", "900x", "-background", "white", "-fill", "black", "-pointsize", "30", "caption:Dear Mother, all is well here. Written in 1944.", "-bordercolor", "white", "-border", "30", file]);
    const r = await fieldTest(dir, [file], { label: "SYNTHETIC", corpus: "test", build: "test" });
    const p = r.photos[0];
    assert.equal(p.objects.filter((o) => o.verdict !== "conflicted" && o.agree.every((f) => f === "year")).length, 0, "no year-only object match");
    assert.deepEqual(p.facets, ["year"], "the reader found the year");
    assert.ok(p.yearOnly >= 1, "the aircraft (built 1944) agreed on the year alone and is counted as left out");
    assert.deepEqual(p.queuedFacets, [], "a year alone queues no field signal");
    assert.equal(r.totals.wouldQueue, r.totals.freshNames + r.totals.fieldSignals);
  });
});
