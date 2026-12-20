/** The field test: photographs in, counts out; read-only, and never a word in the report (Spirit of Martinez is the worked example). */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { describe as text, fieldTest, makeExample, matchDocuments, tokensOf, wordsOf } from "../src/fieldtest.ts";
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
