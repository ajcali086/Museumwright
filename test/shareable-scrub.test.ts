/** MW-OVS-016's scrubber, case by case: what goes and what stays in a shareable copy when a record is hidden. */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { namesHidden, scrub } from "../src/serve/shareable.ts";

const H = new Set(["r-0003"]);

describe("the shareable copy's scrubber (MW-OVS-016)", () => {
  it("names a hidden record by id, by span and by plate, and nothing else", () => {
    assert.ok(namesHidden("r-0003", H) && namesHidden("r-0003#p1", H) && namesHidden("plate:r-0003", H));
    assert.ok(!namesHidden("r-00031", H) && !namesHidden("r-0001#p1", H) && !namesHidden("Martinez r-0003 text", H));
  });
  it("keeps a link between shown records but drops its citation into a hidden one", () => {
    const links = [{ id: "ln-1", from: "r-0001", to: "r-0002", cites: [{ span: "r-0001#p1" }, { span: "r-0002#p1" }, { span: "r-0003#p1", quote: "secret" }] }];
    assert.deepEqual(scrub(links, H), [{ id: "ln-1", from: "r-0001", to: "r-0002", cites: [{ span: "r-0001#p1" }, { span: "r-0002#p1" }] }]);
  });
  it("drops an evidence row that quotes a hidden record", () => {
    assert.deepEqual(scrub([{ id: "ev-1", claim: { span: "r-0003#p1", quote: "secret" }, record: "r-0001" }, { id: "ev-2", claim: { span: "r-0001#p1" }, record: "r-0002" }], H), [{ id: "ev-2", claim: { span: "r-0001#p1" }, record: "r-0002" }]);
  });
  it("drops a name whose only source is hidden, and keeps one with a shown source too (without the hidden one)", () => {
    const e = { id: "e", anchors: ["r-0001", "r-0003"], aliases: [{ name: "Only Hidden", sources: ["r-0003"] }, { name: "Both", sources: ["r-0001", "r-0003"] }, { name: "No source" }] };
    assert.deepEqual(scrub(e, H), { id: "e", anchors: ["r-0001"], aliases: [{ name: "Both", sources: ["r-0001"] }, { name: "No source" }] });
  });
  it("a settled pair whose closing evidence was all hidden reads as the owner's decision", () => {
    assert.deepEqual(scrub({ id: "y", resolution: "evidence", resolution_cites: [{ span: "r-0003#p1", quote: "secret" }] }, H), { id: "y", resolution: "decision" });
  });
});
