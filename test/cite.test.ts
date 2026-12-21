/**
 * Citations that can be checked: the core on a public slice, the static
 * lookup build-public writes, and the box's /api/cite and /api/mcp. The
 * queue has no way in: a proposed correction is never citable.
 */
import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { createCite, fingerprintOf, toKey } from "../src/serve/cite.ts";
import { box, type Box } from "./admin/box.ts";
import { freshMuseum, run, tmp } from "./helpers.ts";

const TEXT = "The crew flew to Chemnitz on the second of April. Weather held.";
const PROPOSED = "The crew flew to Dresden on the second of April. Weather held.";

function write(dir: string, path: string, data: unknown) {
  writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
}

describe("citations (core)", () => {
  const cite = createCite({
    museum: { title: "T" },
    records: [
      { id: "r-0001", kind: "document", title: "Log", passages: [{ id: "p1", text: TEXT }] },
      { id: "r-0002", kind: "image", title: "Plate", caption: "A crew by a wing." },
    ],
    evidence: [{ id: "ev-1", claim: { span: "r-0001#p1", quote: "Chemnitz" }, record: "r-0002", type: "supports" }],
    bothStand: [{ id: "b-1", title: "Date", claim_a: { span: "r-0001#p1", quote: "second of April" }, claim_b: { span: "plate:r-0002", quote: "wing" }, status: "standing" }],
  });

  it("gives a span its words, fingerprint, evidence and the disagreement it stands in", () => {
    const p = cite.get("r-0001#p1")!;
    assert.equal(p.text, TEXT);
    assert.equal(p.fingerprint, fingerprintOf(TEXT));
    assert.equal(p.evidence[0].record.title, "Plate");
    assert.equal(p.disagreements[0].other_claim.span, "plate:r-0002");
    assert.equal(cite.get("plate:r-0002")!.kind, "caption");
    assert.equal(cite.get("r-0001#nope"), null);
  });

  it("verifies exactly, closely, or not at all", () => {
    assert.deepEqual(cite.verify("r-0001#p1", "Chemnitz").span, { start: 17, end: 25 });
    assert.equal(cite.verify("r-0001#p1", "the  crew FLEW").verdict, "close");
    assert.equal(cite.verify("r-0001#p1", "flew to Dresden").verdict, "not-found");
    assert.equal(cite.verify("r-9#p1", "x").verdict, "unknown-passage");
    assert.equal(cite.verify("r-0001#p1", " ").verdict, "not-found");
  });

  it("searches and reads keys in either form", () => {
    assert.equal(cite.search("Chemnitz weather")[0].passage.id, "r-0001#p1");
    assert.deepEqual(cite.search("  "), []);
    assert.equal(toKey("r-0001/p1"), "r-0001#p1");
    assert.equal(toKey("plate:r-0002"), "plate:r-0002");
  });
});

describe("citations (build and box)", () => {
  let dir: string;
  let b: Box;
  before(async () => {
    dir = freshMuseum("cite-museum");
    write(dir, "src/model/records/r-0001.json", { id: "r-0001", kind: "document", title: "Log", held: true, status: "verified", passages: [{ id: "p1", text: TEXT }] });
    write(dir, "src/data/corrections/c-0001.json", { id: "c-0001", target: "r-0001#p1", proposed_text: PROPOSED, reason: "r", proposed_by: "m", date: "2026-10-04", status: "proposed" });
    assert.equal(run(dir, "scripts/build-public.ts").code, 0);
    b = await box(dir, tmp("cite-state"));
  });
  after(() => b.server.close());
  const get = (p: string) => fetch(`${b.url}${p}`);

  it("writes a static lookup, with no trace of the queue", () => {
    const out = readFileSync(join(dir, "public/data/cite.json"), "utf8");
    assert.ok(JSON.parse(out).passages.some((p: { id: string }) => p.id === "r-0001#p1"));
    assert.doesNotMatch(out, /Dresden|c-0001/);
  });

  // MW-OVS-015 (Andrew, 2026-12-21: no accepting a leak): the box's live lookup answers only its own pages; the static cite.json is the open one.
  it("answers lookup, search and verify over HTTP to its own pages, and tells no other site it may read", async () => {
    const p = await (await get("/api/cite/passage/r-0001/p1")).json();
    assert.equal(p.text, TEXT);
    const res = await get("/api/cite/search?q=Chemnitz");
    assert.equal(res.headers.get("access-control-allow-origin"), null);
    assert.equal((await fetch(`${b.url}/api/cite/search?q=Chemnitz`, { headers: { origin: "https://elsewhere.example" } })).status, 403);
    assert.equal((await res.json()).results[0].passage.id, "r-0001#p1");
    assert.equal((await (await get(`/api/cite/verify?passage=r-0001/p1&quote=${encodeURIComponent("Chemnitz")}`)).json()).verdict, "exact");
    assert.equal((await (await get(`/api/cite/verify?passage=r-0001/p1&quote=Dresden`)).json()).verdict, "not-found");
    assert.equal((await get("/api/cite/passage/r-0001/zz")).status, 404);
  });

  it("speaks MCP", async () => {
    const post = (m: unknown) => fetch(`${b.url}/api/mcp`, { method: "POST", body: JSON.stringify(m) });
    assert.deepEqual((await (await post({ jsonrpc: "2.0", id: 1, method: "tools/list" })).json()).result.tools.map((t: { name: string }) => t.name), ["search_passages", "get_passage", "verify_quote"]);
    const call = await (await post({ jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "verify_quote", arguments: { passage: "r-0001#p1", quote: "Weather held" } } })).json();
    assert.equal(JSON.parse(call.result.content[0].text).verdict, "exact");
    assert.equal((await post({ jsonrpc: "2.0", method: "notifications/initialized" })).status, 202);
    assert.equal((await get("/api/mcp")).status, 405);
  });

  it("keeps the box's copy of the core the same as the museum's", () => {
    const a = readFileSync(new URL("../src/serve/cite.ts", import.meta.url), "utf8");
    const s = readFileSync(new URL("../structure/scripts/lib/cite.ts", import.meta.url), "utf8");
    assert.equal(a, s);
  });
});
