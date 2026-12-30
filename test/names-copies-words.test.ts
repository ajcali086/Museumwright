/** What a second audit of the private-sums work found: everyday words held as names, files a shareable copy passed on unread, and private sums in a shown record's own words. Data: SYNTHETIC. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { onlyPicture } from "../src/media.ts";
import { breaches, museumIndex } from "../src/notegate.ts";
import { givesValue, noteIndex, overlaps, wordsInside } from "../src/notescan.ts";
import { shareableArchive } from "../src/serve/shareable.ts";
import { createVault, emptyRegister, writeRegister } from "../src/vault.ts";
import { freshMuseum } from "./helpers.ts";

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
  it("control: without the key nothing is known, so nothing is held", () => {
    assert.ok(!givesValue("Bought for 7,321.", noteIndex({ titles: [], texts: [] })));
  });
});

describe("a shareable copy", () => {
  const SERIAL = "82746193", T = `Our slab, serial ${SERIAL}.`;
  const jpg = readFileSync(new URL("./fixtures/angie/plate-01.jpg", import.meta.url));
  const dir = freshMuseum("copy-every-kind");
  put(dir, "src/model/records/r-0001.json", { id: "r-0001", ...shown, media: ["media/uploads/porch.jpg", "media/uploads/tail.jpg"] });
  put(dir, "media/uploads/porch.jpg", jpg);
  put(dir, "media/uploads/tail.jpg", Buffer.concat([jpg, Buffer.from(T)]));
  const pkg = JSON.parse(readFileSync(join(dir, "package.json"), "utf8")), seq = JSON.parse(readFileSync(join(dir, "meta/sequences.json"), "utf8"));
  const files: Record<string, unknown> = {
    "scripts/notes.md": T, ".notes.md": T, ".github/ABOUT.md": T, "packs/my-notes.json": { x: T }, "docs/appraisal.pdf": `%PDF-1.4\n${T}`, "media/uploads/notes.jpg": Buffer.concat([jpg.subarray(0, 3), Buffer.from(T)]),
    "package.json": { ...pkg, description: T }, "vercel.json": { x: T }, "src/data/corrections/c-0001.json": { id: "c-0001", kind: "text", target: "r-0001", proposed_text: T, cites: [], reason: "", status: "proposed" },
    "src/data/triage.json": { schema: 1, cutoffs: { stage: 1, review: 2, reshoot: 3 }, log: [], note: T }, "src/model/sealed-kept.json": [T], "meta/sequences.json": { ...seq, note: T }, "public/data/museum.json": { x: T }, [`docs/${SERIAL}-appraisal.txt`]: "x",
  };
  for (const [f, x] of Object.entries(files)) put(dir, f, x);
  for (const a of [["init", "-q"], ["add", "-A", "-f"], ["commit", "-qm", "x"]]) execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir });
  mkdirSync(join(dir, "private/register"), { recursive: true });
  const { key } = createVault(dir, OWNER);
  writeRegister(dir, key, "r-0001", { ...emptyRegister(), fields: { cert_number: SERIAL } });
  const copy = (k?: Buffer) => {
    const at = mkdtempSync(join(tmpdir(), "copy-"));
    execFileSync("tar", ["-xzf", "-", "-C", at], { input: shareableArchive(dir, (into) => { execFileSync("sh", ["-c", `git archive HEAD | tar -x -C "${into}"`], { cwd: dir }); }, k) });
    const list = execFileSync("sh", ["-c", "find . -type f"], { cwd: at, encoding: "utf8" }).trim().split("\n").map((f) => f.slice(2));
    return { at, list, hits: list.filter((f) => f.includes(SERIAL) || readFileSync(join(at, f), "latin1").includes(SERIAL)) };
  };
  for (const [name, k] of [["without the passcode", undefined], ["with it", key]] as const) {
    it(`attack: every kind of file, ${name}; control: the photograph and the tools stay, and still work`, () => {
      const { at, list, hits } = copy(k);
      assert.deepEqual(hits, []);
      for (const f of ["src/model/records/r-0001.json", "media/uploads/porch.jpg", "media/uploads/tail.jpg", "scripts/build-public.ts", "package.json", "vercel.json", "src/model/museum.json", "meta/sequences.json", "src/data/triage.json"]) assert.ok(list.includes(f), f);
      assert.equal(JSON.parse(readFileSync(join(at, "package.json"), "utf8")).name, pkg.name);
      assert.deepEqual(JSON.parse(readFileSync(join(at, "src/data/triage.json"), "utf8")).cutoffs, { stage: 1, review: 2, reshoot: 3 });
    });
  }
  it("a photograph cleaned is the picture alone, and one that can't be followed to its end is refused", () => {
    const clean = onlyPicture(Buffer.concat([jpg, Buffer.from(T)]), "jpg")!;
    assert.deepEqual([...clean.subarray(-2)], [0xff, 0xd9]);
    assert.deepEqual(Buffer.from(onlyPicture(clean, "jpg")!), Buffer.from(clean), "cleaning again changes nothing");
    assert.equal(onlyPicture(Buffer.concat([jpg.subarray(0, 3), Buffer.from(T)]), "jpg"), undefined);
    assert.equal(onlyPicture(jpg.subarray(0, jpg.length - 200), "jpg"), undefined);
    assert.ok(existsSync(dir));
  });
  it("words in a photograph are read however long it is, one byte or two to a letter", () => {
    const wide = Buffer.from(T, "utf16le"), big = Buffer.alloc(9 << 20, 0x41);
    for (const t of [Buffer.from(T), wide]) for (const before of [Buffer.from([0xff, 0]), Buffer.from("a"), Buffer.alloc(0)]) assert.ok(wordsInside(Buffer.concat([before, t, Buffer.from([0xff])])).includes(SERIAL), before.toString("hex"));
    for (let i = 1; i < big.length; i += 2) big[i] = 0;
    assert.ok(wordsInside(big).length > 1000 && wordsInside(Buffer.alloc(9 << 20, 0x41)).length > 1000);
  });
});
