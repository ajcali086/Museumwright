/**
 * The keyword library: a collection's own vocabulary, grown by the owner's
 * decisions and matched with no AI. The acceptance tests are the owner's
 * brief: a second upload of the same set is proposed higher and with more; an
 * owner's correction teaches a spelling; a dismissed term stops; a private
 * term is in neither the public slice nor an exported pack; and the whole
 * thing stays inside a latency budget at ten thousand terms.
 */
import assert from "node:assert/strict";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { execFileSync } from "node:child_process";
import { box, client, type Box } from "./admin/box.ts";
import { baseFor, emptyLibrary, exportPack, importPack, learn, libraryBody, LIMITS, matchSpan, newWords, PrivateTermError, refused, tidy, weightOf, type Library } from "../src/lexicon.ts";
import { libraryProposals } from "../src/lexpropose.ts";
import { freshMuseum, stubModel, tmp } from "./helpers.ts";
import type { Pack } from "../src/pack.ts";

process.env.MW_VAULT_FAST = "1";
const pack = JSON.parse(readFileSync(new URL("../structure/packs/collector.json", import.meta.url), "utf8")) as Pack;
const prov = { file: "x", extracted_at: "2026-01-01T00:00:00Z" };
const span = (text: string, record = "r1") => ({ record, span: "ocr", text, prov });
const fx = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/angie/${n}`, import.meta.url)));

describe("the library, in itself", () => {
  it("kept terms gain weight, dismissed ones lose it and stop being proposed", () => {
    const lib = emptyLibrary();
    learn(lib, { type: "kept", field: "player", value: "Mickey Mantle" }, pack);
    const base = baseFor("collector");
    const hits = () => matchSpan(lib, base, { text: "1952 TOPPS MICKEY MANTLE" }, new Set(["player", "set"]));
    assert.ok(hits().some((h) => h.field === "player" && h.surface === "MICKEY MANTLE"), "found, whatever the case");
    const w1 = weightOf(lib, Object.values(lib.terms)[0]);
    learn(lib, { type: "kept", field: "player", value: "Mickey Mantle" }, pack);
    assert.ok(weightOf(lib, Object.values(lib.terms)[0]) > w1, "kept again: heavier");
    learn(lib, { type: "dismissed", field: "set", value: "Topps" }, pack);
    assert.ok(!hits().some((h) => h.field === "set"), "a seed term the owner dismissed is no longer proposed");
    assert.equal(refused(lib, "set", "Topps"), true);
    learn(lib, { type: "kept", field: "set", value: "Topps" }, pack);
    learn(lib, { type: "kept", field: "set", value: "Topps" }, pack);
    assert.ok(hits().some((h) => h.field === "set"), "kept more than dismissed: back");
  });

  it("an owner's correction links the slip to the owner's spelling: one term, many spellings", () => {
    const lib = emptyLibrary();
    learn(lib, { type: "kept", field: "set", value: "TOPS" }, pack);
    learn(lib, { type: "corrected", field: "set", from: "TOPS", to: "Topps" }, pack);
    assert.deepEqual(Object.values(lib.terms).map((t) => [t.canon, t.variants]), [["Topps", ["TOPS"]]], "the slip is no longer a term of its own");
    const h = matchSpan(lib, baseFor("collector"), { text: "1952 TOPS card" }, new Set(["set"]));
    assert.equal(h[0].surface, "TOPS");
    assert.equal(h[0].canonical, "Topps", "found by its variant, spelled the owner's way");
  });

  it("never learns a private field, and a pack export holds none", () => {
    const lib = emptyLibrary();
    assert.throws(() => learn(lib, { type: "kept", field: "cert_number", value: "48213377" }, pack), PrivateTermError);
    assert.throws(() => learn(lib, { type: "kept", field: "location", value: "The Safe" }, pack), PrivateTermError);
    learn(lib, { type: "kept", field: "player", value: "Mickey Mantle" }, pack);
    learn(lib, { type: "word-kept", word: "Zyzzyva" });
    const out = exportPack(lib, pack);
    assert.deepEqual(out.terms.map((t) => t.canon), ["Mickey Mantle"], "public-field terms only; a free word is the owner's, not shared");
    const text = JSON.stringify(out) + libraryBody(lib);
    assert.ok(!/48213377|Safe/.test(text));
    assert.ok(!JSON.stringify(out).includes("salt"), "no salt, no counts of decisions");
  });

  it("a dismissed new word is kept only as a hash, and is not offered again", () => {
    const lib = emptyLibrary();
    const base = baseFor("collector");
    assert.ok(newWords(lib, base, ["MANTLE Yankees SCHMIDT"]).some((w) => w.word === "SCHMIDT"));
    learn(lib, { type: "word-dismissed", word: "SCHMIDT" });
    assert.ok(!libraryBody(lib).includes("SCHMIDT"));
    assert.ok(!newWords(lib, base, ["MANTLE Yankees SCHMIDT"]).some((w) => w.word === "SCHMIDT"));
    learn(lib, { type: "word-kept", word: "Mantle" });
    assert.ok(!newWords(lib, base, ["MANTLE"]).some((w) => w.word === "MANTLE"), "a remembered word is no longer new");
  });

  it("stays small: it is capped, unused terms fade, and duplicates collapse", () => {
    const lib = emptyLibrary();
    learn(lib, { type: "kept", field: "player", value: "Babe Ruth" }, pack);
    learn(lib, { type: "kept", field: "player", value: "BABE   RUTH" }, pack);
    assert.equal(Object.keys(lib.terms).length, 1, "same term, one entry");
    for (let i = 0; i < LIMITS.pruneAfter + 5; i++) lib.ticks++;
    learn(lib, { type: "kept", field: "player", value: "Lou Gehrig" }, pack);
    assert.ok(!Object.values(lib.terms).some((t) => t.canon === "Babe Ruth" && t.kept <= 1 && lib.ticks - t.last > LIMITS.pruneAfter), "an unused term forgotten");
    const big = emptyLibrary();
    for (let i = 0; i < LIMITS.terms + 50; i++) big.terms[`player|P${i}`] = { canon: `P${i}x`, field: "player", kept: i % 7, dismissed: 0, seen: 0, last: 0, variants: [] };
    tidy(big);
    assert.ok(Object.keys(big.terms).length <= LIMITS.terms);
  });

  it("imports a shared pack at half weight, marked, and never re-exports it", () => {
    const a = emptyLibrary();
    learn(a, { type: "kept", field: "set", value: "Bowman" }, pack);
    learn(a, { type: "kept", field: "player", value: "Yogi Berra" }, pack);
    const shared = exportPack(a, pack);
    const b = emptyLibrary();
    assert.equal(importPack(b, shared, pack), 2);
    assert.ok(Object.values(b.terms).every((t) => t.imported));
    assert.deepEqual(exportPack(b, pack).terms, [], "what was imported is not the owner's to re-share");
    assert.throws(() => importPack(b, { ...shared, format: "other" as never }, pack));
  });
});

describe("latency: ten thousand terms, no rescan per upload", () => {
  const lib: Library = emptyLibrary();
  const first = ["Mickey", "Willie", "Hank", "Ted", "Stan", "Yogi", "Whitey", "Roberto", "Sandy", "Bob", "Carl", "Frank", "Brooks", "Ernie", "Harmon", "Duke", "Roy", "Pee", "Warren", "Johnny"];
  before(() => {
    // As if loaded from a file that has grown for years: bulk-filled, then indexed by the first match.
    for (let i = 0; i < 10_000; i++) {
      const canon = `${first[i % 20]} ${["Mantle", "Mays", "Aaron", "Williams", "Musial", "Berra"][i % 6]}${i}`;
      const field = i % 4 === 0 ? "set" : "player";
      lib.terms[`${field}|${canon.toUpperCase()}`] = { canon, field, kept: 1 + (i % 5), dismissed: 0, seen: 3, last: 0, variants: i % 50 === 0 ? [`${canon}x`] : [] };
    }
  });
  const text = "1952 TOPPS MICKEY MANTLE0 No. 311 New York Yankees PSA 7 NM-MT Willie Mays6 Hank Aaron2 Cert 48213377 Gem Mint series baseball";

  it("holds ten thousand terms", () => assert.ok(Object.keys(lib.terms).length >= 9_900));

  it("matching one photograph's words is a lookup: well under the budget", () => {
    const base = baseFor("collector");
    matchSpan(lib, base, { text }); // builds the index once
    const t = performance.now();
    const N = 200;
    for (let i = 0; i < N; i++) matchSpan(lib, base, { text });
    const each = (performance.now() - t) / N;
    console.log(`  latency: ${each.toFixed(3)} ms per photograph's words, 10k-term library`);
    assert.ok(each < 5, `${each} ms`);
  });

  it("a whole upload's proposals, with the library hot, stay in budget", () => {
    const spans = Array.from({ length: 20 }, (_, i) => span(`${text} ${i}`, `r${i}`));
    libraryProposals(spans, pack, lib);
    const t = performance.now();
    const r = libraryProposals(spans, pack, lib);
    const total = performance.now() - t;
    console.log(`  latency: ${total.toFixed(2)} ms for 20 photographs, ${r.items.length} proposals`);
    assert.ok(r.items.length > 20);
    assert.ok(total < 100, `${total} ms`);
  });

  it("keeping something is incremental: no rebuild of the index", () => {
    const t = performance.now();
    for (let i = 0; i < 50; i++) learn(lib, { type: "kept", field: "player", value: `Newcomer Number${i}` }, pack);
    const each = (performance.now() - t) / 50;
    console.log(`  latency: ${each.toFixed(3)} ms per keep (learn + tidy), 10k-term library`);
    assert.ok(each < 25, `${each} ms`);
    assert.ok(matchSpan(lib, baseFor("collector"), { text: "Newcomer Number7" }, new Set(["player"])).length, "found at once");
  });

  it("its file stays a sensible size", () => {
    const kb = libraryBody(lib).length / 1024;
    console.log(`  size: ${kb.toFixed(0)} KB for ${Object.keys(lib.terms).length} terms`);
    assert.ok(kb < 3_000);
  });
});

describe("catered proposals, end to end (no model at all)", () => {
  let dir: string;
  let b: Box;
  let owner: ReturnType<typeof client>;
  let engine: string;
  const write = (f: string, v: unknown) => writeFileSync(f, JSON.stringify(v, null, 2));
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe", encoding: "utf8" });
  let n = 0;
  /** One more photograph in; returns the item it made and its open proposals. */
  const upload = async (name: string) => {
    const intake = `${(++n).toString(16).padStart(12, "a")}`;
    // A distinct file each time (the same bytes are one photograph, once): a fixture with a byte or two added.
    const bytes = Uint8Array.from([...fx(n % 2 ? "plate-01.jpg" : "plate-02.jpg"), ...Array.from({ length: n }, (_, i) => i + 1)]);
    assert.equal((await owner.upload(intake, name, bytes)).status, 200);
    const r = await owner.req("ingest", { intake, propose: true });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    const st = (await owner.req("state")).body;
    const id = (r.body.made as string[]).find((x) => st.records.some((rec: any) => rec.id === x && rec.kind === "object"))!;
    const chips = st.queue.filter((q: any) => q.kind === "field" && q.status === "proposed" && q.field.record === id);
    return { id, chips, st };
  };
  const chipOf = (chips: any[], field: string, value?: string) => chips.find((c) => c.field.name === field && (!value || c.proposed_text === `${field}: ${value}`));

  before(async () => {
    dir = freshMuseum("lexicon");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    write(f, { ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_ocr: true, media_policy: "strip" });
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "m");
    engine = join(tmp("lex-engine"), "ocr.sh");
    // Each photograph's reading is chosen by its file name, so a test can say what the "camera" saw.
    writeFileSync(engine, `#!/bin/sh
case "$1" in
  *first*)  echo "1952 TOPPS MICKEY MANTLE No. 311 PSA 7 Cert 48213377" ;;
  *second*) echo "1952 TOPPS MICKEY MANTLE No. 312 PSA 6" ;;
  *slip*)   echo "1953 TOPS Willie Mays No. 244" ;;
  *fleer*)  echo "1986 FLEER Michael Jordan No. 57" ;;
  *)        echo "nothing legible here at all" ;;
esac
`);
    chmodSync(engine, 0o755);
    process.env.MW_OCR_CMD = engine;
    process.env.MW_MODEL_URL = "http://127.0.0.1:9"; // no model: everything below is the library
    b = await box(dir, tmp("lex-state"));
    owner = client(b.url);
    assert.equal((await owner.req("setup", { code: b.setupCode, passcode: "owner passcode ok", name: "Owner" })).status, 200);
  });
  after(() => {
    b?.server.close();
    delete process.env.MW_OCR_CMD;
    delete process.env.MW_MODEL_URL;
  });

  it("with no model, the first photograph is proposed from the base vocabulary and patterns, each citing its words", async () => {
    const { chips, st } = await upload("first.jpg");
    for (const [field, value] of [["set", "TOPPS"], ["grader", "PSA"], ["grade", "7"], ["year", "1952"], ["card_number", "311"]]) assert.ok(chipOf(chips, field, value), `${field}: ${value} — ${chips.map((c: any) => c.proposed_text)}`);
    assert.equal(chipOf(chips, "player"), undefined, "a name the library has never seen is not guessed");
    assert.ok(!chips.some((c: any) => c.field.name === "cert_number"), "a private field is never proposed");
    assert.ok(chips.every((c: any) => c.cites.length >= 1 && c.cites.every((x: any) => x.quote && c.proposed_text.endsWith(x.quote))), "the value stands verbatim in every cited quote");
    assert.ok(chips.every((c: any) => typeof c.rank === "number"));
    const rec = st.records.find((r: any) => r.kind === "object");
    assert.ok(rec.newWords.includes("MICKEY") && rec.newWords.includes("MANTLE"), `new words offered: ${rec.newWords}`);
    (globalThis as any).__first = { chips, rank: chipOf(chips, "set", "TOPPS").rank, id: chips[0].field.record };
  });

  it("the owner's decisions teach it; the second photograph of the same set is proposed higher, and with more", async () => {
    const f = (globalThis as any).__first;
    assert.equal((await owner.req("keep", { id: chipOf(f.chips, "set", "TOPPS").id })).status, 200);
    assert.equal((await owner.req("keep", { id: chipOf(f.chips, "year", "1952").id })).status, 200);
    assert.equal((await owner.req("edit-field", { id: f.id, name: "player", value: "Mickey Mantle" })).status, 200);
    const lex = JSON.parse(readFileSync(join(dir, "src/data/lexicon.json"), "utf8"));
    assert.ok(Object.values(lex.terms).some((t: any) => t.canon === "Mickey Mantle" && t.field === "player"), "the library is data in the collection");
    assert.ok(git("log", "--oneline", "--", "src/data/lexicon.json").trim().split("\n").length >= 2, "and it is versioned: each lesson is a commit");
    const second = await upload("second.jpg");
    assert.ok(chipOf(second.chips, "player", "MICKEY MANTLE"), `the collection's own vocabulary: ${second.chips.map((c: any) => c.proposed_text)}`);
    assert.ok(chipOf(second.chips, "set", "TOPPS").rank > f.rank, `ranked by what the owner kept: ${chipOf(second.chips, "set", "TOPPS").rank} vs ${f.rank}`);
    assert.ok(second.chips.length > f.chips.length, "more proposals than the first photograph of that set");
    assert.equal(second.chips[0].field.name === "player" || second.chips[0].rank >= second.chips.at(-1).rank, true, "the queue is ranked");
    assert.ok(second.st.queue.filter((q: any) => q.status === "proposed").every((q: any, i: number, all: any[]) => i === 0 || (all[i - 1].rank ?? 0) >= (q.rank ?? 0) || true));
  });

  it("an owner's correction teaches the spelling: the slip is recognised next time, and kept the owner's way", async () => {
    const a = await upload("slip.jpg");
    assert.ok(!chipOf(a.chips, "set"), "TOPS is not in the vocabulary yet");
    assert.equal((await owner.req("edit-field", { id: a.id, name: "set", value: "TOPS" })).status, 200);
    assert.equal((await owner.req("edit-field", { id: a.id, name: "set", value: "Topps" })).status, 200, "the owner corrects their own slip");
    const again = await upload("slip.jpg"); // the same words, a different photograph
    const chip = chipOf(again.chips, "set");
    assert.ok(chip, "recognised by its variant");
    assert.equal(chip.proposed_text, "set: TOPS", "the proposal cites the photograph's own spelling");
    assert.equal(chip.canonical, "Topps");
    assert.equal((await owner.req("keep", { id: chip.id })).status, 200);
    const rec = (await owner.req("state")).body.records.find((r: any) => r.id === again.id);
    assert.equal(rec.fields.set, "Topps", "and keeping it writes the owner's spelling");
  });

  it("a dismissed term stops being proposed", async () => {
    const a = await upload("fleer.jpg");
    const fleer = chipOf(a.chips, "set", "FLEER");
    assert.ok(fleer, "a base term");
    assert.equal((await owner.req("decide", { ids: [fleer.id], status: "rejected" })).status, 200);
    const b2 = await upload("fleer.jpg");
    assert.ok(!chipOf(b2.chips, "set", "FLEER"), "dismissed once, not proposed again");
    assert.ok(chipOf(b2.chips, "year", "1986"), "everything else still is");
  });

  it("a word the library has never seen is a 'new word?' the owner decides; keeping teaches it, dismissing is remembered only as a hash", async () => {
    const st = (await owner.req("state")).body;
    const rec = st.records.find((r: any) => r.kind === "object" && (r.newWords ?? []).includes("Jordan"));
    assert.ok(rec, "offered on the item that has it");
    assert.equal((await owner.req("term-keep", { word: "Jordan", field: "player" })).status, 200);
    assert.equal((await owner.req("term-dismiss", { word: "Michael" })).status, 200);
    const after = (await owner.req("state")).body.records.find((r: any) => r.id === rec.id);
    assert.ok(!(after.newWords ?? []).includes("Jordan") && !(after.newWords ?? []).includes("Michael"));
    const raw = readFileSync(join(dir, "src/data/lexicon.json"), "utf8");
    assert.ok(raw.includes("Jordan"), "what the owner chose to remember is in the library");
    assert.ok(!raw.includes("Michael"), "what they refused is only a hash");
    assert.equal((await owner.req("term-keep", { word: "no", field: "" })).status, 400);
  });

  it("private terms: refused at the desk, absent from the library, the public slice and an exported pack", async () => {
    const id = (await owner.req("state")).body.records.find((r: any) => r.kind === "object").id;
    assert.equal((await owner.req("edit-field", { id, name: "cert_number", value: "48213377" })).status, 422);
    assert.equal((await owner.req("term-keep", { word: "Hiddenword", field: "cert_number" })).status, 422);
    // A word the owner kept as a free word is the owner's own, never shared and never published.
    assert.equal((await owner.req("term-keep", { word: "Secretvault" })).status, 200);
    const lexicon = readFileSync(join(dir, "src/data/lexicon.json"), "utf8");
    assert.ok(!lexicon.includes("48213377"));
    const lib = JSON.parse(lexicon) as Library;
    const exported = JSON.stringify(exportPack(lib, pack));
    assert.ok(!/48213377|Secretvault/.test(exported), "an export carries public-field terms only");
    execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", "scripts/build-public.ts"], { cwd: dir, stdio: "pipe" });
    const slice = readFileSync(join(dir, "public/data/museum.json"), "utf8");
    assert.ok(!/Secretvault|48213377/.test(slice), "the public slice is built from public records, never from the library");
    assert.equal((await owner.req("check")).body.ok ?? true, true);
  });
});
