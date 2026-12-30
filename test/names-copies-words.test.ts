/** What a second audit of the private-sums work found: everyday words held as names, files a shareable copy passed on unread, and private sums in a shown record's own words. Data: SYNTHETIC. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { crc32, deflateSync, gunzipSync, gzipSync } from "node:zlib";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { onlyPicture } from "../src/media.ts";
import { breaches, museumIndex } from "../src/notegate.ts";
import { givesValue, noteIndex, overlaps } from "../src/notescan.ts";
import { shareableArchive } from "../src/serve/shareable.ts";
import { createVault, emptyRegister, writeLocations, writeRegister } from "../src/vault.ts";
import { freshMuseum, run } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const shown = { kind: "object", title: "A slab", status: "verified", visibility: "public", held: false, credit: "", rights_holder: "unknown" };
const put = (dir: string, f: string, x: unknown) => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), typeof x === "string" || x instanceof Uint8Array ? x : JSON.stringify(x)); };

describe("a seller whose name is made of everyday words", () => {
  const dir = freshMuseum("everyday-names");
  put(dir, "src/model/records/r-0001.json", { id: "r-0001", ...shown });
  mkdirSync(join(dir, "private/register"), { recursive: true });
  const { key } = createVault(dir, OWNER);
  const from = ["Mark Brown", "Grace Hall", "Will Park", "Frank Rose", "Marcus Vellacott"];
  writeRegister(dir, key, "r-0001", { ...emptyRegister(), provenance: from.map((counterparty, i) => ({ id: `p${i}`, date: "2001-01-01", counterparty })) });
  const idx = museumIndex(dir, key);
  it("control: the words on their own", () => {
    for (const t of ["A brown leather case", "Shown at the town hall", "In the park", "To be frank, it is worn", "A rose on the label", "Mark the date", "By the grace of God", "It will do", "Mark your calendars: a brown-bag talk at the town hall."]) assert.ok(!overlaps(t, idx), t);
  });
  it("attack: the whole name, and a part that is only a name", () => {
    for (const t of [...from.map((n) => `Bought from ${n} in spring.`), "From MARK BROWN", "Vellacott had it", "Marcus's card"]) assert.ok(overlaps(t, idx), t);
  });
});

describe("a private sum or serial number in a shown record's own words", () => {
  const dir = freshMuseum("words-give-sums");
  const rec = (n: number, o: object) => put(dir, `src/model/records/r-000${n}.json`, { id: `r-000${n}`, ...shown, ...o });
  rec(1, {});
  rec(2, { caption: "Bought for 7,321." });
  rec(3, { title: "A slab, 7321 paid" });
  rec(4, { fields: { remark: "Serial 82746193" } });
  rec(5, { title: "Paid 48k" });
  rec(6, { title: "1975 Topps #75", caption: "One of 350 made, card 50 of 660" });
  rec(7, { condition_note: "Bought for 7,321." });
  rec(8, { fields: { remark: "350 paid" } });
  rec(9, { condition_note: "Bought in 1975" });
  mkdirSync(join(dir, "private/register"), { recursive: true });
  const { key } = createVault(dir, OWNER);
  writeRegister(dir, key, "r-0001", { ...emptyRegister(), fields: { cert_number: "82746193", price: "7321", worth: "48000", low: "50", other: "350", year: "1975" } } as never);
  const idx = museumIndex(dir, key);
  it("attack: a title, a caption and a public detail; control: a card's own numbers and year", () => {
    assert.deepEqual(breaches(dir, idx).filter((b) => b.kind === "record").map((b) => b.id).sort(), ["r-0002", "r-0003", "r-0004", "r-0005", "r-0007", "r-0008"]);
  });
  it("attack: who an item came from, or where it is kept, in a shown record's words; control: an everyday word, a room, and a name visitors know", () => {
    const at = freshMuseum("words-give-names"), one = (n: number, caption: string) => put(at, `src/model/records/r-000${n}.json`, { id: `r-000${n}`, ...shown, caption });
    ["Plain", "From Zebulon Quartermaine.", "From Quartermaine's sale.", "ZEBULON  QUARTERMAINE", "In the Pellworth vault", "A brown case, in the town hall", "Kept on the top shelf in the living room", "Teodora Vell at the fair"].forEach((t, i) => one(i + 1, t));
    put(at, "src/model/entities/known.json", { id: "0a1b2c3d", slug: "known", kind: "person", label: "Teodora Vell", anchors: ["r-0001"] });
    mkdirSync(join(at, "private/register"), { recursive: true });
    const made = createVault(at, OWNER);
    writeRegister(at, made.key, "r-0001", { ...emptyRegister(), provenance: ["Zebulon Quartermaine", "Mark Brown", "Teodora Vell"].map((counterparty, i) => ({ id: `p${i}`, date: "2001-01-01", counterparty })) });
    writeLocations(at, made.key, [{ id: "l1", name: "Pellworth vault" }, { id: "l2", name: "Living room", detail: "Top shelf" }] as never);
    assert.deepEqual(breaches(at, museumIndex(at, made.key)).map((b) => b.id).sort(), ["r-0002", "r-0003", "r-0004", "r-0005"]);
  });
  it("control: without the key nothing is known, so nothing is held", () => {
    assert.ok(!givesValue("Bought for 7,321.", noteIndex({ titles: [], texts: [] })));
  });
});

/** A PNG, one dot by one, with a chunk of words in it, packed or not. */
const chunk = (type: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(type), data]), len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(body)); return Buffer.concat([len, body, crc]); };
const png = (...extra: Buffer[]) => Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0])), ...extra, chunk("IDAT", deflateSync(Buffer.from([0, 0]))), chunk("IEND", Buffer.alloc(0))]);

it("attack: words packed inside a photograph, and short ones in its details, don't outlive it in a copy", () => {
  const words = Buffer.from("7321"), jpg = readFileSync(new URL("./fixtures/angie/plate-01.jpg", import.meta.url));
  const comment = Buffer.concat([jpg.subarray(0, 2), Buffer.from([0xff, 0xfe, 0, 6]), words, jpg.subarray(2)]);
  assert.ok(comment.includes(words) && !Buffer.from(onlyPicture(comment, "jpg")!).equals(comment));
  assert.deepEqual(Buffer.from(onlyPicture(comment, "jpg")!), Buffer.from(onlyPicture(jpg, "jpg")!));
  const packed = [chunk("zTXt", Buffer.concat([Buffer.from("Comment\0\0"), deflateSync(words)])), chunk("iTXt", Buffer.concat([Buffer.from("Comment\0\x01\0\0\0"), deflateSync(words)])), chunk("tEXt", Buffer.from("Comment\x007321"))];
  assert.deepEqual(Buffer.from(onlyPicture(png(...packed), "png")!), png());
});

describe("a shareable copy", () => {
  const SERIAL = "82746193", T = `Our slab, serial ${SERIAL}.`;
  const jpg = readFileSync(new URL("./fixtures/angie/plate-01.jpg", import.meta.url));
  const dir = freshMuseum("copy-every-kind");
  put(dir, "src/model/records/r-0001.json", { id: "r-0001", ...shown, held: true, shelf_mark: "Upstairs, left", media: ["media/uploads/porch.jpg", "media/uploads/tail.jpg"] });
  put(dir, "media/uploads/porch.jpg", jpg);
  put(dir, "media/uploads/tail.jpg", Buffer.concat([jpg, Buffer.from(T)]));
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")), seq = JSON.parse(readFileSync(join(dir, "meta/sequences.json"), "utf8"));
  const files: Record<string, unknown> = {
    "scripts/notes.md": T, ".notes.md": T, ".github/ABOUT.md": T, "packs/my-notes.json": { x: T }, "docs/appraisal.pdf": `%PDF-1.4\n${T}`, "media/uploads/notes.jpg": Buffer.concat([jpg.subarray(0, 3), Buffer.from(T)]),
    "package.json": { ...pkg, description: T }, "vercel.json": { x: T }, "src/data/corrections/c-0001.json": { id: "c-0001", kind: "text", target: "r-0001", proposed_text: T, cites: [], reason: "", status: "proposed" },
    "src/data/triage.json": { schema: 1, cutoffs: { stage: 1, review: 2, reshoot: 3 }, log: [], note: T }, "src/model/sealed-kept.json": [T], "meta/sequences.json": { ...seq, note: T }, "public/data/museum.json": { x: T }, [`docs/${SERIAL}-appraisal.txt`]: "x", [`public/${SERIAL}/page.html`]: "x", [`docs/${SERIAL}/.gitkeep`]: "", [`media/${SERIAL}/.gitkeep`]: "",
    // Packed, so nobody can read the words in them without opening them: never in a copy, wherever they are.
    ...Object.fromEntries(["docs", "public", "media/uploads"].flatMap((d) => [[`${d}/packed.pdf`, Buffer.concat([Buffer.from("%PDF-1.4\n"), deflateSync(T)])], [`${d}/packed.docx`, gzipSync(T)], [`${d}/packed.tar.gz`, gzipSync(T)], [`${d}/packed.html`, gzipSync(T)], [`${d}/packed.gif`, Buffer.concat([Buffer.from("GIF89a\0"), deflateSync(T)])]])),
  };
  for (const [f, x] of Object.entries(files)) put(dir, f, x);
  for (const a of [["init", "-q"], ["add", "-A", "-f"], ["commit", "-qm", "x"]]) execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir });
  mkdirSync(join(dir, "private/register"), { recursive: true });
  const { key } = createVault(dir, OWNER);
  writeRegister(dir, key, "r-0001", { ...emptyRegister(), fields: { cert_number: SERIAL } });
  const copy = (k?: Buffer) => {
    const at = mkdtempSync(join(tmpdir(), "copy-"));
    execFileSync("tar", ["-xzf", "-", "-C", at], { input: shareableArchive(dir, (into) => { execFileSync("sh", ["-c", `git archive HEAD | tar -x -C "${into}"`], { cwd: dir }); }, k) });
    const list = execFileSync("sh", ["-c", "find . -mindepth 1"], { cwd: at, encoding: "utf8" }).trim().split("\n").map((f) => f.slice(2));
    return { at, list, hits: list.filter((f) => f.includes(SERIAL) || (lstatSync(join(at, f)).isFile() && readFileSync(join(at, f), "latin1").includes(SERIAL))) };
  };
  it("attack: every kind of file; control: the photographs and the tools stay, and still work", () => {
    const { at, list, hits } = copy(key);
    assert.deepEqual(hits, []);
    for (const f of ["src/model/records/r-0001.json", "media/uploads/porch.jpg", "media/uploads/tail.jpg", "scripts/build-public.ts", "package.json", "vercel.json", "src/model/museum.json", "meta/sequences.json", "src/data/triage.json"]) assert.ok(list.includes(f), f);
    assert.equal(JSON.parse(readFileSync(join(at, "package.json"), "utf8")).name, pkg.name);
    assert.deepEqual(JSON.parse(readFileSync(join(at, "src/data/triage.json"), "utf8")).cutoffs, { stage: 1, review: 2, reshoot: 3 });
    const kept = JSON.parse(readFileSync(join(at, "src/model/records/r-0001.json"), "utf8"));
    assert.ok(!("shelf_mark" in kept) && kept.title === "A slab", "a field the program doesn't know stays behind");
    assert.equal(run(at, "scripts/check-model.ts").code, 0, run(at, "scripts/check-model.ts").out);
    assert.equal(run(at, "scripts/build-public.ts").code, 0, run(at, "scripts/build-public.ts").out);
  });
  it("attack: words a machine read off a photograph, and what quotes them; a pack of the owner's own that says something private; the account's name in the archive", () => {
    const at = freshMuseum("copy-machine-words"), READ = "WHISPERED ON THE LABEL";
    const own = { name: "mine", types: { slab: { label: `Slab ${SERIAL}`, fields: { grade: { type: "string" }, [`lot_${SERIAL}`]: { type: "string" } } }, [`from-${SERIAL}`]: { fields: {} } } };
    put(at, "packs/mine.json", own);
    const museum = JSON.parse(readFileSync(join(at, "src/model/museum.json"), "utf8")); put(at, "src/model/museum.json", { ...museum, pack: "mine" });
    const passages = [{ id: "p1", text: "Typed by hand." }, { id: "p2", text: READ, machine_read: true }];
    put(at, "src/model/records/r-0001.json", { id: "r-0001", ...shown, held: true, subtype: "slab", fields: { grade: "Fine" }, passages });
    put(at, "src/model/records/r-0002.json", { id: "r-0002", ...shown, held: true, passages: [passages[1]] });
    put(at, "src/model/records/r-0003.json", { id: "r-0003", ...shown, subtype: `from-${SERIAL}` });
    put(at, "src/model/records/r-0004.json", { id: "r-0004", ...shown, status: "not-held", kind: "image", found_in: "r-0001", follows: "p2" });
    const ev = { record: "r-0004", type: "supports", curator: "t", date: "2026-12-15" };
    put(at, "src/model/evidence.json", [{ ...ev, id: "ev-001", claim: { span: "r-0001#p2", quote: "WHISPERED" } }, { ...ev, id: "ev-002", claim: { span: "r-0001#p1", quote: "Typed" } }]);
    for (const a of [["init", "-q"], ["add", "-A", "-f"], ["commit", "-qm", "x"]]) execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: at });
    mkdirSync(join(at, "private/register"), { recursive: true });
    const made = createVault(at, OWNER);
    writeRegister(at, made.key, "r-0004", { ...emptyRegister(), fields: { cert_number: SERIAL } });
    const tar = shareableArchive(at, (into) => { execFileSync("sh", ["-c", `git archive HEAD | tar -x -C "${into}"`], { cwd: at }); }, made.key);
    const out = mkdtempSync(join(tmpdir(), "copy-")); execFileSync("tar", ["-xzf", "-", "-C", out], { input: tar });
    const raw = gunzipSync(tar).toString("latin1");
    for (const w of [SERIAL, "WHISPERED", "records/r-0002.json", "records/r-0003.json", '"r-0002', '"r-0003', '"ev-001"']) assert.ok(!raw.includes(w), w);
    for (const w of ["Typed by hand.", "ev-002", '"grade": "Fine"', "r-0004"]) assert.ok(raw.includes(w), w);
    for (let i = 0; i + 512 <= gunzipSync(tar).length && raw[i] !== "\0"; ) { assert.equal(raw.slice(i + 265, i + 329).replace(/\0/g, ""), "", raw.slice(i, i + 60)); i += 512 + Math.ceil(parseInt(raw.slice(i + 124, i + 135), 8) / 512) * 512; }
    assert.equal(run(out, "scripts/check-model.ts").code, 0, run(out, "scripts/check-model.ts").out);
    assert.equal(run(out, "scripts/build-public.ts").code, 0, run(out, "scripts/build-public.ts").out);
  });
  it("a photograph cleaned is the picture alone, and one that can't be followed to its end is refused", () => {
    const clean = onlyPicture(Buffer.concat([jpg, Buffer.from(T)]), "jpg")!;
    assert.deepEqual([...clean.subarray(-2)], [0xff, 0xd9]);
    assert.deepEqual(Buffer.from(onlyPicture(clean, "jpg")!), Buffer.from(clean), "cleaning again changes nothing");
    assert.equal(onlyPicture(Buffer.concat([jpg.subarray(0, 3), Buffer.from(T)]), "jpg"), undefined);
    assert.deepEqual([...onlyPicture(jpg.subarray(0, jpg.length - 200), "jpg")!.subarray(-2)], [0xff, 0xd9], "one cut off goes as far as it goes, with an end");
    assert.equal(onlyPicture(jpg.subarray(0, 60), "jpg"), undefined, "nothing of the picture is there");
    assert.ok(existsSync(dir));
  });
});
