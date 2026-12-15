/**
 * Packs: a museum names a pack, the pack declares record types and typed
 * fields, the check holds records to it, and a private field never lives in
 * the repository or reaches the slice.
 */
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { freshMuseum, run } from "./helpers.ts";

const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const record = (id: string, extra: Record<string, unknown>) => ({ id, kind: "object", title: "A card", credit: "", rights_holder: "unknown", held: false, status: "not-held", ...extra });

function collector(name: string) {
  const dir = freshMuseum(name);
  mkdirSync(join(dir, "packs"), { recursive: true });
  copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
  const f = join(dir, "src/model/museum.json");
  write(dir, "src/model/museum.json", { ...JSON.parse(readFileSync(f, "utf8")), pack: "collector" });
  return dir;
}
const check = (dir: string) => run(dir, "scripts/check-model.ts");

describe("packs", () => {
  it("a declared type with declared public fields passes", () => {
    const dir = collector("pack-ok");
    write(dir, "src/model/records/r-0001.json", record("r-0001", { subtype: "card", fields: { player: "Mickey Mantle", year: 1952, set: "Topps", grade: "PSA 7", autograph: false } }));
    assert.equal(check(dir).code, 0, check(dir).out);
  });

  it("refuses a private field in the repository, an undeclared field, a wrong type, and an undeclared subtype", () => {
    const dir = collector("pack-bad");
    write(dir, "src/model/records/r-0001.json", record("r-0001", { subtype: "card", fields: { current_value: 48000 } }));
    write(dir, "src/model/records/r-0002.json", record("r-0002", { subtype: "card", fields: { colour: "red" } }));
    write(dir, "src/model/records/r-0003.json", record("r-0003", { subtype: "card", fields: { year: "1952" } }));
    write(dir, "src/model/records/r-0004.json", record("r-0004", { subtype: "wine" }));
    const out = check(dir).out;
    assert.match(out, /r-0001: field current_value is private: it belongs in private\/fields/);
    assert.match(out, /r-0002: field colour isn't declared for card/);
    assert.match(out, /r-0003: field year should be a number/);
    assert.match(out, /r-0004: subtype "wine" isn't declared/);
  });

  it("refuses a subtype when the museum names no pack, and a pack that isn't there", () => {
    const dir = freshMuseum("pack-none");
    write(dir, "src/model/records/r-0001.json", record("r-0001", { subtype: "card" }));
    assert.match(check(dir).out, /names no pack/);
    write(dir, "src/model/museum.json", { ...JSON.parse(readFileSync(join(dir, "src/model/museum.json"), "utf8")), pack: "ghost" });
    assert.match(check(dir).out, /packs\/ghost\.json isn't there/);
  });

  it("the slice drops a private field even if one is committed by mistake", () => {
    const dir = collector("pack-slice");
    write(dir, "src/model/records/r-0001.json", record("r-0001", { subtype: "card", fields: { player: "Babe Ruth", current_value: 48000, location: "safe 2" } }));
    assert.equal(run(dir, "scripts/build-public.ts").code, 0);
    const out = readFileSync(join(dir, "public/data/museum.json"), "utf8");
    assert.match(out, /Babe Ruth/);
    assert.doesNotMatch(out, /48000|safe 2|current_value/);
  });
});
