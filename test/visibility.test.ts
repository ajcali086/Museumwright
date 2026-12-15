/**
 * Visibility: a private record, and everything that rests only on it, stays
 * out of the public slice, the static citation file and the box's API; a
 * record's `private` key is never published; the check refuses a public
 * record whose media sits under private/.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { before, describe, it } from "node:test";
import { freshMuseum, run } from "./helpers.ts";

const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const base = { rights_holder: "unknown", held: true, status: "unverified", credit: "" };

describe("visibility", () => {
  let dir: string;
  before(() => {
    dir = freshMuseum("visibility");
    write(dir, "src/model/records/r-0001.json", { ...base, id: "r-0001", kind: "document", title: "Ledger", passages: [{ id: "p1", text: "Bought a card in 1991." }] });
    write(dir, "src/model/records/r-0002.json", { ...base, id: "r-0002", kind: "object", title: "The Ruth", visibility: "private", private: { value: "48000" }, passages: [{ id: "p1", text: "Babe Ruth 1933 Goudey, number 144." }] });
    write(dir, "src/model/records/r-0003.json", { ...base, id: "r-0003", kind: "object", title: "A Mantle", visibility: "public-no-value", private: { value: "9100" }, passages: [{ id: "p1", text: "Mickey Mantle 1952 Topps." }] });
    write(dir, "src/model/evidence.json", [
      { id: "ev-001", claim: { span: "r-0002#p1", quote: "Goudey" }, record: "r-0001", type: "supports", curator: "t", date: "2026-12-15" },
      { id: "ev-002", claim: { span: "r-0003#p1", quote: "Topps" }, record: "r-0001", type: "supports", curator: "t", date: "2026-12-15" },
    ]);
    write(dir, "src/model/both-stand/hidden.json", { id: "hidden", title: "Which year", claim_a: { span: "r-0002#p1", quote: "1933" }, claim_b: { span: "r-0001#p1", quote: "1991" }, status: "standing", opened_by: "t", opened_on: "2026-12-15" });
  });

  it("passes the check, then builds a slice with only the public records", () => {
    assert.equal(run(dir, "scripts/check-model.ts").code, 0, run(dir, "scripts/check-model.ts").out);
    assert.equal(run(dir, "scripts/build-public.ts").code, 0);
    const slice = JSON.parse(readFileSync(join(dir, "public/data/museum.json"), "utf8"));
    assert.deepEqual(slice.records.map((r: { id: string }) => r.id), ["r-0001", "r-0003"]);
    assert.deepEqual(slice.evidence.map((e: { id: string }) => e.id), ["ev-002"]);
    assert.equal(slice.bothStand.length, 0);
  });

  it("publishes no private record, value or key, in the slice or the citation file", () => {
    for (const f of ["public/data/museum.json", "public/data/cite.json"]) {
      const out = readFileSync(join(dir, f), "utf8");
      assert.doesNotMatch(out, /r-0002|Goudey|Ruth|48000|9100|"private"/, f);
    }
    assert.match(readFileSync(join(dir, "public/data/cite.json"), "utf8"), /Mantle/);
  });

  it("refuses a public record whose media is under private/, and an unknown visibility", () => {
    mkdirSync(join(dir, "private"), { recursive: true });
    write(dir, "src/model/records/r-0004.json", { ...base, id: "r-0004", kind: "image", title: "Scan", caption: "", media: ["private/originals/r-0004.jpg"] });
    write(dir, "src/model/records/r-0005.json", { ...base, id: "r-0005", kind: "image", title: "Odd", caption: "", visibility: "friends" });
    const r = run(dir, "scripts/check-model.ts");
    assert.notEqual(r.code, 0);
    assert.match(r.out, /r-0004: public, but its media is under private\//);
    assert.match(r.out, /r-0005: visibility is private, public or public-no-value/);
  });

  it("ignores private/ in git", () => {
    assert.match(readFileSync(join(dir, ".gitignore"), "utf8"), /^private\/$/m);
  });
});
