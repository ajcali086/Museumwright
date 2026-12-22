/**
 * The collector's desk, thin slice: a photograph becomes a private draft
 * item at once; a second photograph attaches to it; the machine's chips are
 * kept, edited or dismissed; nothing reaches the public folder or the slice
 * until the owner shows the item; and what the pack keeps private never does.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
process.env.MW_VAULT_FAST = "1";
process.env.MW_LIBRARY = "off"; // these tests are about what the model proposes; the keyword library has its own (lexicon.test.ts)
import { freshMuseum, jsonIn, run, stubModel, tmp } from "./helpers.ts";
import { ocrSpansOf } from "../src/ocrstore.ts";

const FRONT = "1952 TOPPS MICKEY MANTLE No. 311 PSA 7 Cert 12345678";
const BACK = "TOPPS 1952 Yankees Centerfield";
const fx = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/angie/${n}`, import.meta.url)));
const write = (path: string, data: unknown) => writeFileSync(path, JSON.stringify(data, null, 2) + "\n");

describe("the collector desk: items, chips, nothing public until shown", () => {
  let first = "";
  let dir: string;
  let b: Box;
  let c: ReturnType<typeof client>;
  let model: Awaited<ReturnType<typeof stubModel>>;
  const items = () => jsonIn(join(dir, "src/model/records")).filter((r) => r.kind === "object");
  const proposals = (id: string) => jsonIn(join(dir, "src/data/corrections")).filter((q) => q.kind === "field" && q.status === "proposed" && q.field.record === id);
  const slice = () => readFileSync(join(dir, "public/data/museum.json"), "utf8");
  const uploads = () => (existsSync(join(dir, "media/uploads")) ? readdirSync(join(dir, "media/uploads")).filter((f) => f !== ".gitkeep") : []);
  const take = async (name: string, bytes: Uint8Array, extra: Record<string, unknown> = {}) => {
    const intake = Array.from({ length: 12 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
    const up = await c.upload(intake, name, bytes);
    assert.equal(up.status, 200);
    return c.req("ingest", { intake, propose: true, ...extra });
  };

  before(async () => {
    const engine = join(tmp("items-ocr"), "ocr.sh");
    writeFileSync(engine, `#!/bin/sh\ncase "$1" in *back*) echo "${BACK}";; *front*|*second*) echo "${FRONT}";; esac\n`);
    chmodSync(engine, 0o755);
    process.env.MW_OCR_CMD = engine;
    model = await stubModel([], (task) =>
      task === "fields"
        ? { fields: [{ field: "player", value: "MICKEY MANTLE" }, { field: "year", value: "1952" }, { field: "set", value: "TOPPS" }, { field: "grader", value: "PSA" }, { field: "cert_number", value: "12345678" }, { field: "current_value", value: "48000" }] }
        : { pairs: [], questions: [], gaps: [], links: [] },
    );
    process.env.MW_MODEL_URL = model.url;
    dir = freshMuseum("items");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    write(f, { ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_ocr: true, media_policy: "strip" });
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    g("init", "-q");
    g("add", "-A");
    g("commit", "-qm", "a collector museum");
    b = await box(dir, tmp("items-state"));
    c = client(b.url);
    await c.req("setup", { code: b.setupCode, passcode: "correct horse battery", name: "Owner" });
  });
  after(() => {
    b.server.close();
    model.server.close();
    delete process.env.MW_OCR_CMD;
    delete process.env.MW_MODEL_URL;
  });

  it("a photograph is saved as a private draft item at once, with no form, and private/ is git-ignored", async () => {
    const r = await take("front.jpg", fx("plate-01.jpg"));
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    assert.equal(items().length, 1);
    const item = items()[0];
    first = item.id; // the first item: its ID random (Shuck, 2026-12-21), so read, not assumed
    assert.equal(item.visibility, "private");
    assert.match(item.media[0], /^private\/media\/r-[0-9a-z]{8}\.jpg$/);
    assert.equal(execFileSync("git", ["check-ignore", item.media[0]], { cwd: dir, encoding: "utf8" }).trim(), item.media[0]);
  });

  it("chips: only public fields, each cited, each read in one place so far", () => {
    const got = proposals(first).map((q) => q.field.name).sort();
    assert.deepEqual(got, ["grader", "player", "set", "year"]);
    for (const q of proposals(first)) assert.equal(new Set(q.cites.map((x: { span: string }) => x.span)).size, 1);
  });

  it("the draft is not public: not in the slice, not in public/, and its file is served only to the signed-in desk", async () => {
    assert.ok(!slice().includes(first), "the slice names the draft");
    assert.ok(!slice().includes("MICKEY"), "the slice carries the label's words");
    assert.deepEqual(uploads(), [], "a photograph is in media/uploads");
    const path = items()[0].media[0];
    const anon = await fetch(`${b.url}/desk/api/media?path=${encodeURIComponent(path)}`);
    assert.equal(anon.status, 401);
    const mine = await c.req(`media?path=${encodeURIComponent(path)}`);
    assert.equal(mine.status, 200);
    assert.ok(mine.body.byteLength > 1000);
    assert.equal((await fetch(`${b.url}/${path}`)).status, 404);
    assert.equal((await c.req("media?path=" + encodeURIComponent("src/model/museum.json"))).status, 404);
    assert.equal(run(dir, "scripts/check-model.ts").code, 0);
  });

  it("the same photograph again never makes a second item", async () => {
    const r = await take("front-again.jpg", fx("plate-01.jpg"));
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    assert.equal(items().length, 1);
  });

  it("the back attaches to the item; then a value read in two places says so, and only that is kept in bulk", async () => {
    const r = await take("back.jpg", fx("plate-02.jpg"), { attach: first });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    const item = items().find((x) => x.id === first);
    assert.equal(items().length, 1);
    assert.equal(item.media.length, 2);
    assert.equal(item.passages, undefined, "OCR is not in the record");
    assert.deepEqual(ocrSpansOf(dir, item.source.input_hash).sort(), ["ocr", "ocr-2"]);
    const places = Object.fromEntries(proposals(first).map((q) => [q.field.name, new Set(q.cites.map((x: { span: string }) => x.span)).size]));
    assert.deepEqual(places, { grader: 1, player: 1, set: 2, year: 2 });
    const kept = await c.req("keep-confirmed", {});
    assert.equal(kept.status, 200, JSON.stringify(kept.body));
    assert.deepEqual(items().find((x) => x.id === first).fields, { set: "TOPPS", year: 1952 });
  });

  it("edit and dismiss: the owner's word is written; a private field is refused; a dismissed chip is gone", async () => {
    const edit = await c.req("edit-field", { id: first, name: "player", value: "Mickey Mantle" });
    assert.equal(edit.status, 200, JSON.stringify(edit.body));
    assert.equal(items()[0].fields.player, "Mickey Mantle");
    assert.equal(proposals(first).some((q) => q.field.name === "player"), false);
    const secret = await c.req("edit-field", { id: first, name: "current_value", value: "48000" });
    assert.equal(secret.status, 422);
    assert.match(JSON.stringify(secret.body), /private/);
    const grader = proposals(first).find((q) => q.field.name === "grader");
    const gone = await c.req("decide", { ids: [grader.id], status: "rejected" });
    assert.equal(gone.status, 200, JSON.stringify(gone.body));
    assert.equal(proposals(first).length, 0);
  });

  it("pairing is one tap: another item's photograph joins this one, and the other is retired for good", async () => {
    const r = await take("second.jpg", fx("plate-03.jpg"));
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    assert.equal(items().length, 2);
    const other = items().find((x) => x.id !== first)!.id;
    const p = await c.req("pair", { id: other, into: first });
    assert.equal(p.status, 200, JSON.stringify(p.body));
    assert.equal(items().length, 1);
    assert.equal(items()[0].media.length, 3);
    assert.ok(readFileSync(join(dir, "meta/tombstones.json"), "utf8").includes(other));
  });

  it("showing the item publishes stripped copies and its public fields, and never a private field; hiding it takes them away", async () => {
    // A value the owner holds privately must never travel, even if it somehow lands in the record's `fields`.
    const shown = await c.req("visibility", { id: first, visibility: "public" });
    assert.equal(shown.status, 200, JSON.stringify(shown.body));
    assert.equal(uploads().length, 3);
    assert.ok(slice().includes(first));
    assert.ok(slice().includes("Mickey Mantle"));
    for (const word of ["12345678", "48000", "current_value", "cert_number", "purchase_price", "private/media"]) assert.ok(!slice().includes(word), `the slice carries ${word}`);
    const page = readFileSync(join(dir, "public/archive.html"), "utf8");
    assert.ok(page.includes("Mickey Mantle") && page.includes(`/images/uploads/${first}-2.jpg`), "archive.html shows the item and its photographs");
    for (const word of ["12345678", "48000", "private/media", "<script"]) assert.ok(!page.includes(word), `archive.html carries ${word}`);
    assert.ok(existsSync(join(dir, "public/archive.css")));
    const noValue = await c.req("visibility", { id: first, visibility: "public-no-value" });
    assert.equal(noValue.status, 200);
    const hidden = await c.req("visibility", { id: first, visibility: "private" });
    assert.equal(hidden.status, 200, JSON.stringify(hidden.body));
    assert.deepEqual(uploads(), []);
    assert.ok(!slice().includes(first));
    assert.equal(existsSync(join(dir, "public/archive.html")), false, "hidden, the archive page goes with it");
    assert.ok(existsSync(join(dir, items()[0].media[0])), "the original stays");
    assert.equal(run(dir, "scripts/check-model.ts").code, 0);
  });

  // Held files live in media/uploads (committed) since MW-OVS-018; public/images/uploads is the build's copy, which drops hidden files.
  it("the check refuses a private record whose photograph is in media/uploads, however it got there", () => {
    const f = join(dir, `src/model/records/${first}.json`);
    const was = readFileSync(f, "utf8");
    const rec = JSON.parse(was);
    mkdirSync(join(dir, "media/uploads"), { recursive: true });
    const name = rec.media[0].split("/").pop();
    copyFileSync(join(dir, rec.media[0]), join(dir, "media/uploads", name));
    const out = run(dir, "scripts/check-model.ts");
    assert.notEqual(out.code, 0);
    assert.match(out.out, /private, but a copy of/);
    execFileSync("rm", [join(dir, "media/uploads", name)]);
    writeFileSync(f, was);
  });
});
