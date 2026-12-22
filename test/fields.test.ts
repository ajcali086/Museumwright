/**
 * Step 2 of the collector archive: words read from a photograph are a
 * machine-read span; the machine proposes values for the pack's public
 * fields, each in the words of a span, cited; it never proposes a private
 * field; keeping one writes the field on the record from the span's own
 * words; and "keep what the machine can vouch for" keeps only a value that
 * stands in two spans with no rival.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { createVault, unlockOwner } from "../src/vault.ts";
import { ocrSpansOf, readOcr } from "../src/ocrstore.ts";
import { freshMuseum, jsonIn, mw, run, stubModel, tmp, claimedIds } from "./helpers.ts";

const CARD = "1952 TOPPS MICKEY MANTLE No. 311 PSA 7 NM Cert 12345678";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");

function collector(name: string) {
  const dir = freshMuseum(name);
  mkdirSync(join(dir, "packs"), { recursive: true });
  copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
  const f = join(dir, "src/model/museum.json");
  write(dir, "src/model/museum.json", { ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_ocr: true });
  createVault(dir, "a passcode for the vault"); // photographs are sealed from the first one
  return dir;
}

process.env.MW_VAULT_FAST = "1";
process.env.MW_LIBRARY = "off"; // this file is about what the model proposes; the keyword library has its own tests (lexicon.test.ts)

describe("OCR spans and field proposals", () => {
  let dir: string;
  let model: Awaited<ReturnType<typeof stubModel>>;
  let out: { code: number | null; out: string };
  const queue = () => jsonIn(join(dir, "src/data/corrections")).filter((c) => c.kind === "field");

  before(async () => {
    // An OCR engine that "reads" the same card from any photograph.
    const engine = join(tmp("ocr"), "ocr.sh");
    writeFileSync(engine, `#!/bin/sh\necho "${CARD}"\necho "~"\n`);
    chmodSync(engine, 0o755);
    model = await stubModel([], (task) =>
      task === "fields"
        ? {
            fields: [
              { field: "player", value: "MICKEY MANTLE" },
              { field: "year", value: "1952" },
              { field: "grader", value: "PSA" },
              { field: "player", value: "Willie Mays" }, // not in the words
              { field: "current_value", value: "48000" }, // private: never proposed
              { field: "cert_number", value: "12345678" }, // private too, in the collector pack
              { field: "year", value: "nineteen" }, // not a number, not in the words
            ],
          }
        : { pairs: [], questions: [], gaps: [], links: [] },
    );
    dir = collector("fields");
    const intake = join(tmp("fields-in"), "in");
    mkdirSync(intake, { recursive: true });
    copyFileSync(new URL("./fixtures/angie/plate-01.jpg", import.meta.url), join(intake, "card.jpg"));
    out = await mw(["add", intake, "--museum", dir], { MW_MODEL_URL: model.url, MW_OCR_CMD: engine });
  });
  after(() => model.server.close());

  it("seals the words read as a machine-read span, outside the record, and the check passes", () => {
    assert.equal(out.code, 0, out.out);
    const r = jsonIn(join(dir, "src/model/records")).find((x) => x.kind === "object");
    assert.equal(r.passages, undefined, "the record in git holds no OCR");
    assert.deepEqual(ocrSpansOf(dir, r.source.input_hash), ["ocr"]);
    assert.deepEqual(readOcr(dir, unlockOwner(dir, "a passcode for the vault"), r.source.input_hash), [{ span: "ocr", text: CARD }]);
    assert.equal(run(dir, "scripts/check-model.ts").code, 0, run(dir, "scripts/check-model.ts").out);
  });

  it("proposes only values the words hold, for public fields, each cited", () => {
    const got = queue().map((c) => [c.field.name, c.proposed_text]).sort();
    assert.deepEqual(got, [["grader", "grader: PSA"], ["player", "player: MICKEY MANTLE"], ["year", "year: 1952"]]);
    for (const c of queue()) {
      assert.equal(c.status, "proposed");
      assert.equal(c.cites[0].span, `${claimedIds(dir)[0]}#ocr`); // the one item added
      assert.equal(c.field.subtype, "card");
    }
    assert.match(out.out, /dropped by the span rule/);
  });

  describe("at the desk", () => {
    let b: Box;
    let c: ReturnType<typeof client>;
    const commit = (m: string) => {
      const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
      g("add", "-A");
      g("commit", "-qm", m);
    };
    before(async () => {
      execFileSync("git", ["init", "-q"], { cwd: dir });
      commit("the museum, with the card added");
      b = await box(dir, tmp("fields-state"));
      c = client(b.url);
      await c.req("setup", { code: b.setupCode, passcode: "a passcode for the vault", name: "T" });
    });
    after(() => b.server.close());

    it("keeps one proposal, which sets the field from the span's own words, typed by the pack", async () => {
      const year = queue().find((x) => x.field.name === "year");
      const r = await c.req("keep", { id: year.id });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const rec = jsonIn(join(dir, "src/model/records")).find((x) => x.id === claimedIds(dir)[0]);
      assert.equal(rec.subtype, "card");
      assert.deepEqual(rec.fields, { year: 1952 });
      assert.equal(run(dir, "scripts/check-model.ts").code, 0, run(dir, "scripts/check-model.ts").out);
    });

    it("will not keep in bulk what stands in one span only", async () => {
      const r = await c.req("keep-confirmed", {});
      assert.equal(r.status, 409);
      assert.match(JSON.stringify(r.body), /two spans/);
    });

    it("keeps in bulk what stands in two spans with no rival, and leaves a rival for a person", async () => {
      write(dir, "src/model/records/r-0009.json", { id: "r-0009", kind: "object", title: "Back and front", credit: "", rights_holder: "unknown", held: false, status: "not-held", passages: [{ id: "front", text: "BABE RUTH 1933 Goudey" }, { id: "back", text: "Babe Ruth, Goudey Gum, 1933" }, { id: "stamp", text: "Copyright 1932" }] });
      const prop = (id: string, field: string, value: string, spans: [string, string][]) =>
        write(dir, `src/data/corrections/${id}.json`, { id, kind: "field", target: `r-0009#${spans[0][0]}`, proposed_text: `${field}: ${value}`, cites: spans.map(([s, q]) => ({ span: `r-0009#${s}`, quote: q })), field: { record: "r-0009", name: field, subtype: "card" }, reason: "Noticed by the local model.", proposed_by: "mw", date: "2026-12-15", status: "proposed" });
      prop("c-0901", "set", "Goudey", [["front", "Goudey"], ["back", "Goudey"]]);
      prop("c-0902", "year", "1933", [["front", "1933"], ["back", "1933"]]);
      prop("c-0903", "year", "1932", [["stamp", "1932"]]); // a rival value for year, from a third span
      commit("two hand-written spans");
      const r = await c.req("keep-confirmed", {});
      assert.equal(r.status, 200, JSON.stringify(r.body));
      const rec = jsonIn(join(dir, "src/model/records")).find((x) => x.id === "r-0009");
      assert.equal(rec.fields.set, "Goudey");
      assert.equal(rec.fields.year, undefined, "a value with a rival is left for a person");
      assert.equal(jsonIn(join(dir, "src/data/corrections")).find((x) => x.id === "c-0902").status, "proposed");
    });
  });
});
