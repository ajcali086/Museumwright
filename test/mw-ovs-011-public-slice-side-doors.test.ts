/**
 * MW-OVS-011 probe: the public slice drops a hidden record (private, or
 * unverified and so held off by default), but three places that quote or name
 * a record by span or id are not filtered: a link's extra citations, a settled
 * Both Stand pair's closing evidence (resolution_cites), and an entity alias's
 * sources. Each carries a hidden record's words or id to visitors, the static
 * cite.json and the box's /api/cite.
 *
 * Fails before a fix, passes after.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { before, describe, it } from "node:test";
import { freshMuseum, run } from "./helpers.ts";

const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const v = { rights_holder: "unknown", held: true, status: "verified", credit: "" };

function museum(hiddenAs: "private" | "unverified") {
  const dir = freshMuseum(`side-doors-${hiddenAs}`);
  const hidden = hiddenAs === "private" ? { ...v, visibility: "private" } : { rights_holder: "unknown", held: true, credit: "", status: "unverified" };
  write(dir, "src/model/records/r-0001.json", { ...v, id: "r-0001", kind: "document", title: "Letter one", passages: [{ id: "p1", text: "Sam flew out of Martinez in 1941." }] });
  write(dir, "src/model/records/r-0002.json", { ...v, id: "r-0002", kind: "document", title: "Letter two", passages: [{ id: "p1", text: "Sam landed at Martinez that spring." }] });
  write(dir, "src/model/records/r-0003.json", { ...hidden, id: "r-0003", kind: "document", title: "Sealed diary", passages: [{ id: "p1", text: "Uncle Zebulon Quarrytown hid the deed in 1941." }] });
  write(dir, "src/model/links.json", [
    { id: "ln-001", from: "r-0001", to: "r-0002", basis: "shared place", curator: "t", date: "2026-12-20", cites: [
      { span: "r-0001#p1", quote: "Martinez" },
      { span: "r-0002#p1", quote: "Martinez" },
      { span: "r-0003#p1", quote: "Zebulon Quarrytown hid the deed" },
    ] },
  ]);
  write(dir, "src/model/both-stand/year.json", {
    id: "year", title: "Which year", status: "settled", settled_note: "The diary settles it.", resolution: "evidence", released: true,
    claim_a: { span: "r-0001#p1", quote: "1941" }, claim_b: { span: "r-0002#p1", quote: "spring" },
    resolution_cites: [{ span: "r-0003#p1", quote: "hid the deed in 1941" }], opened_by: "t", opened_on: "2026-12-20",
  });
  write(dir, "src/model/entities/sam.json", { id: "5a3c0001", slug: "sam", kind: "person", label: "Sam", anchors: ["r-0001"], aliases: [{ name: "Zebulon Quarrytown", sources: ["r-0003"] }] });
  return dir;
}

for (const hiddenAs of ["private", "unverified"] as const) {
  describe(`MW-OVS-011 a ${hiddenAs} record reaches the public slice through a side door`, () => {
    let dir: string;
    let checked: { code: number | null; out: string };
    before(() => {
      dir = museum(hiddenAs);
      checked = run(dir, "scripts/check-model.ts");
      run(dir, "scripts/build-public.ts");
    });

    it("the model is one the check accepts, or refuses only for the leak itself", () => {
      // If the check refuses, it must be because the slice would carry the hidden record, not for a shape fault in this fixture.
      if (checked.code !== 0) assert.match(checked.out, /r-0003: private, and in the public slice/, checked.out);
    });

    for (const f of ["public/data/museum.json", "public/data/cite.json"]) {
      it(`${f} carries none of the hidden record's words, name or id`, () => {
        const out = readFileSync(join(dir, f), "utf8");
        assert.doesNotMatch(out, /Zebulon|Quarrytown|hid the deed|r-0003/, f);
      });
    }

    it("the public pair, link and entity survive without the hidden side", () => {
      const slice = JSON.parse(readFileSync(join(dir, "public/data/museum.json"), "utf8"));
      assert.deepEqual(slice.records.map((r: { id: string }) => r.id), ["r-0001", "r-0002"]);
      assert.equal(slice.entities.find((e: { slug: string }) => e.slug === "sam")?.label, "Sam");
    });
  });
}
