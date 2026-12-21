/**
 * Intake with the files real people have lying around.
 *
 * MW-OVS-013: a PDF the reader can't open is logged in the batch's skip record
 * with the reader's whole error, which carries the absolute path of the file on
 * this computer (a home folder, so the owner's account name, and the folder
 * names they chose). That record is committed to git with the rest.
 *
 * MW-OVS-014: a file whose name starts with a dot ("..notes.txt", ".scan.jpg")
 * is dropped without a word: not read, not in the skip record. The owner is
 * told N records were planned and never learns one file was left behind.
 * Also here: a title keeps bidirectional control characters, so "bidi-\u202Egpj.txt"
 * shows as "bidi-txt.jpg" on every screen that prints it.
 *
 * Each fails before a fix, passes after.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { before, describe, it } from "node:test";
import { freshMuseum, mw, tmp } from "./helpers.ts";

let dir: string;
let folder: string;
let out: string;
const records = () => readdirSync(join(dir, "src/model/records")).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(dir, "src/model/records", f), "utf8")));

before(async () => {
  dir = freshMuseum("odd-files");
  folder = join(tmp("odd-files-in"), "Andrew's private scans");
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, "broken.pdf"), "%PDF-1.4\n");
  writeFileSync(join(folder, "..notes.txt"), "Grandma's notes, kept with two dots in front.\n");
  writeFileSync(join(folder, "letter.txt"), "Sam flew out of Martinez in 1941.\n");
  writeFileSync(join(folder, "bidi-\u202Egpj.txt"), "a name that reads backwards\n");
  out = (await mw(["batch", folder], {}, dir)).out;
});

describe("MW-OVS-013 a record never carries a path on this computer", () => {
  it("the skip record names the file, not where it sits on disk", () => {
    const all = JSON.stringify(records());
    assert.match(all, /broken\.pdf/, out);
    assert.ok(!all.includes(folder), "a record carries the absolute path of the intake folder");
    assert.ok(!all.includes(tmp("x").split("/mw-")[0] + "/mw-odd-files-in"), "a record carries the temporary folder path");
  });
});

describe("MW-OVS-014 no file is left out without a word", () => {
  it("a file whose name starts with a dot is read, or named in the skip record", () => {
    const all = JSON.stringify(records());
    assert.match(all, /\.\.notes\.txt|Grandma's notes/, "..notes.txt vanished: not read and not listed as skipped");
  });
  it("a title holds no bidirectional control characters", () => {
    for (const r of records()) assert.doesNotMatch(String(r.title), /[\u202A-\u202E\u2066-\u2069\u200E\u200F]/, `${r.id}: ${JSON.stringify(r.title)}`);
  });
});
