/** "Show it, no values" leaves out more than "Show it" (Andrew, 2026-12-29), and "Show it" publishes what it always did. Data: SYNTHETIC. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { lessWorth, tellsWorth } from "../src/notescan.ts";
import { unlockOwner } from "../src/vault.ts";
import { shareableArchive } from "../src/serve/shareable.ts";
import { anyWithheld, describeWithheld, withheldToSend } from "../src/serve/withheld.ts";
import { freshMuseum, run, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const git = (dir: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" }).toString().trim();

describe("what says what a thing is worth", () => {
  it("sums of money and slab grades, however they are written", () => {
    for (const t of ["Paid $48,000.", "paid 48k", "$48K", "48 thousand", "forty-eight thousand", "cost fifty", "worth about 500", "€300", "300 EUR", "５００ dollars", "Bought from a dealer for 7,321", "sold it for about 90", "Insured at 1200", "٤٨k", "PSA 7", "a psa-10", "BGS 9.5", "PSA GEM MT 10", "PSA/DNA 9", "SGC graded 8", "pa\u200bid 900", "Asking price: 40", "psa_7_front.jpg", "PSA%207.jpg", "paid_900.png"])
      assert.ok(tellsWorth(t), t);
  });
  it("control: ordinary words, years and card numbers aren't", () => {
    for (const t of ["1952 Topps #311", "Mickey Mantle, New York Yankees", "Bought in 1991 from a dealer in Ohio", "A gift from my uncle", "14k gold ring", "Scanned at 600 dpi", "Number 48 of the set", "Wins 20 games for the Yankees", "Grand Canyon, 1933", "She went to school in 1920", "Two boys on a porch"])
      assert.ok(!tellsWorth(t), t);
  });
  it("attack: everyday wording, grades either way round, and file names with any sign in them (Duet's V2 of #136)", () => {
    for (const t of ["graded 8 by PSA", "Came back an 8 from the graders", "an eight from PSA", "Gem Mint 10", "graded 10", "grade: 9", "Beckett 9.5", "PCGS MS65", "NGC MS 63", "ANACS 40", "picked up for 40", "it fetched 900 at auction", "cost me a grand", "two grand", "got it at 40", "brought 900", "PSA <b>8</b>", "\u0420SA 8", "beckett-9.jpg", "gem-mint-10.jpg", "graded10.jpg", "pcgs-ms65.jpg", "ngc_ms63.jpg", "sold-for-900.jpg", "fetched900.jpg", "SoldFor900.jpg", "psa.7.jpg", "psa(7).jpg", "psa+7.jpg", "psa=7.jpg", "psa~7.jpg", "PSA%5F7.jpg", "psa%2E7.jpg", "PSA%255F7.jpg", "PSA came back with a 7", "BGS Black Label 10", "sealed in a 9 holder", "a gem ten", "asked 40 for it", "spent 900 on it", "set me back 900", "shelled out 900", "five figures", "comped at 900", "2.5M sale"]) assert.ok(tellsWorth(t), t);
    for (const t of ["A grand piano in the parlor", "Brought back from France in 1944", "Made in 1931", "Listed in the 1920 census", "Their house at 12 Main Street", "Hit 60 home runs", "photo_1952_porch.jpg", "IMG_2041.jpg", "Player: Willie Mays, card 261", "Received in 1944", "He dropped 2 passes", "Upgraded in 1990", "It took 3 days", "5 figures in the photograph"]) assert.ok(!tellsWorth(t), t);
    const left = (caption: string) => lessWorth({ id: "r-0001", kind: "object", visibility: "public-no-value", title: "x", caption, fields: { grader: "PSA", grade: "8", condition_note: "Light crease top left" } }).left.includes("caption");
    for (const t of ["Came back an 8", "It got an eight", "8, says PSA", "A light crease on the top left corner", "8/10", "An honest 8 / 10.", "eight out of ten", "8 out of 10", "8 grade", "card-8-10.jpg", "It was 8 when I got it"]) assert.ok(left(t), t);
    for (const t of ["8 players on the field", "Top row, left to right", "Card 8 of the set", "It is 8 inches tall", "Taken at 8 in the morning", "Opened at 8 p.m.", "Dated 8/10/1952", "An album of 8 x 10 prints", "He is 8 years old"]) assert.ok(!left(t), t);
    const named = lessWorth({ id: "r-0001", kind: "object", visibility: "public-no-value", title: "x", fields: { "PSA 8": "yes", paid_usd: 500, card_number: 311 } });
    assert.deepEqual(named.row.fields, { card_number: 311 });
    assert.ok(lessWorth({ id: "r-0001", kind: "object", visibility: "public-no-value", title: "x", fields: { grading: { by: "PSA", num: 8 } } }).left.includes("fields.grading"), "written in parts");
    assert.ok(lessWorth({ id: "r-0001", kind: "object", visibility: "public-no-value", title: "x", caption: "came back eight and a half", fields: { grade: "8.5" } }).left.includes("caption"), "a half");
    const at = performance.now();
    for (const u of ["sold for ", "psa gem ", "9 a ", "graded a ", "<", "%25"]) tellsWorth(u.repeat(200_000 / u.length));
    assert.ok(performance.now() - at < 10_000, "seconds, not minutes");
  });
  it("its own grade and condition note are found in its other words; a title that tells is replaced; nothing is taken from any other record", () => {
    const r = { id: "r-abcd2345", kind: "object", subtype: "card", title: "Mantle, Beckett 9", caption: "Soft corners all round", credit: "", notes: [{ date: "2026-01-01", note: "Beckett: 9" }, { date: "2026-01-01", note: "From the attic." }], fields: { player: "M. Mantle", grader: "Beckett", grade: "9", condition_note: "soft corners" }, source: { file: "a.jpg", url: "https://example.org/sold-for-90", input_hash: "48000" } };
    const { row, left } = lessWorth({ ...r, visibility: "public-no-value" });
    assert.deepEqual([...left].sort(), ["caption", "fields.condition_note", "fields.grade", "fields.grader", "notes", "source.url", "title"]);
    assert.deepEqual([row.title, row.caption, row.fields, row.notes], ["Card", "", { player: "M. Mantle" }, [r.notes[1]]]);
    const named = lessWorth({ ...r, visibility: "public-no-value", source: { file: "beckett-9.jpg" }, media: ["media/uploads/Beckett_9.jpg", "media/uploads/r-abcd2345-2.jpg", "media/uploads/porch.jpg"] });
    assert.deepEqual([named.row.source, named.row.media], [{}, ["media/uploads/r-abcd2345-2.jpg", "media/uploads/porch.jpg"]]);
    for (const visibility of ["public", "private", undefined]) { const x = { ...r, visibility }; assert.equal(lessWorth(x).row, x); }
  });
});

describe("a museum with one item shown and one shown with no values", () => {
  let dir: string, b: Box, c: ReturnType<typeof client>;
  const SECRET = /ZQGRADER|ZQCOND|61\.5|9,123|8,234|7,345|6,456|5,567|4,678|4,679|2,789|3,789|PSA 8/;
  const slice = () => { const r = run(dir, "scripts/build-public.ts"); assert.equal(r.code, 0, r.out); return ["data/museum.json", "data/cite.json", "archive.html"].map((f) => readFileSync(join(dir, "public", f), "utf8")).join("\n"); };
  const set = (visibility: string) => { for (const id of ["r-abcd2345", "r-abcd2346"]) write(dir, `src/model/records/${id}.json`, { ...JSON.parse(readFileSync(join(dir, `src/model/records/${id}.json`), "utf8")), visibility }); };

  before(async () => {
    dir = freshMuseum("no-values");
    mkdirSync(join(dir, "packs"), { recursive: true });
    for (const d of ["entities", "questions", "both-stand"]) mkdirSync(join(dir, "src/model", d), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_policy: "strip" }, null, 2) + "\n");
    const base = { rights_holder: "unknown", held: true, status: "verified", credit: "" };
    write(dir, "src/model/records/r-abcd2345.json", { ...base, held: false, status: "not-held", id: "r-abcd2345", kind: "object", subtype: "card", title: "A card", caption: "Paid $9,123", visibility: "public-no-value", fields: { player: "Shown Player", grader: "ZQGRADER", grade: "61.5", condition_note: "ZQCOND" }, notes: [{ date: "2026-01-01", note: "Worth 8,234 now." }, { date: "2026-01-01", note: "Found in the attic." }] });
    write(dir, "src/model/records/r-abcd2346.json", { ...base, id: "r-abcd2346", kind: "document", title: "A bill", visibility: "public-no-value", passages: [{ id: "p1", text: "Total paid 7,345 in all." }, { id: "p2", text: "Delivered on a Tuesday." }, { id: "p3", text: "Mr PSA 8 signed for it." }] });
    write(dir, "src/model/records/r-abcd2347.json", { ...base, id: "r-abcd2347", kind: "document", title: "A letter", visibility: "public", passages: [{ id: "p1", text: "The other letter cost $5." }] });
    const ev = { record: "r-abcd2347", type: "supports", curator: "t", date: "2026-12-15" };
    write(dir, "src/model/evidence.json", [
      { ...ev, id: "ev-001", claim: { span: "r-abcd2346#p1", quote: "7,345" } },
      { ...ev, id: "ev-002", claim: { span: "r-abcd2346#p2", quote: "Tuesday" } },
      { ...ev, id: "ev-003", claim: { span: "r-abcd2346#p2", quote: "Delivered" }, note: "Sold for 6,456." },
    ]);
    write(dir, "src/model/questions/q-0001.json", { id: "q-0001", title: "When was it delivered?", what_we_know: "A weekday.", what_we_dont: "Which one.", what_might_answer_it: "A diary.", evidence_needed: "A diary.", last_known_source: ["r-abcd2347"], status: "open", evidence: ["ev-001", "ev-002", "ev-003"], curator: "t", date: "2026-12-15" });
    write(dir, "src/model/both-stand/which.json", { id: "which", title: "Was it $5,567", claim_a: { span: "r-abcd2346#p2", quote: "Tuesday" }, claim_b: { span: "r-abcd2347#p1", quote: "letter" }, status: "standing", opened_by: "t", opened_on: "2026-12-15", released: true });
    write(dir, "src/model/entities/a-shop.json", { id: "0a1b2c3d", slug: "a-shop", kind: "place", label: "Delivered", anchors: ["r-abcd2346"], aliases: ["The $4,679 shop"], description: "His PSA 8 rookie sold for 2,789 dollars", notes: [{ date: "2026-01-01", note: "Charged me $4,678." }] });
    write(dir, "src/model/entities/a-grade.json", { id: "0a1b2c3e", slug: "a-grade", kind: "person", label: "Mr PSA 8", aliases: [], anchors: ["r-abcd2346"] });
    write(dir, "src/data/corrections/c-0001.json", { id: "c-0001", target: "r-abcd2346#p2", kind: "name", proposed_text: "Tuesday", reason: "Sold for 3,789", proposed_by: "machine", date: "2026-12-16", status: "proposed" });
    git(dir, "init", "-q"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "fixture");
    b = await box(dir, tmp("no-values-state"));
    c = client(b.url);
    await c.req("setup", { code: b.setupCode, passcode: "owner passcode ok", name: "Owner" });
  });
  after(() => b.server.close());

  it("attack: no grade, condition, sum of money, or anything resting on it that tells one, is on the site; the rest is", () => {
    const out = slice();
    assert.doesNotMatch(out, SECRET);
    for (const w of ["Shown Player", "Found in the attic.", "Delivered on a Tuesday.", "ev-002", "The other letter cost $5."]) assert.ok(out.includes(w), w);
  });

  it("the shareable copy holds no more than the site", () => {
    const tar = shareableArchive(dir, (into) => { execFileSync("sh", ["-c", `git archive HEAD | tar -x -C "${into}"`], { cwd: dir }); }, unlockOwner(dir, "owner passcode ok"));
    const at = mkdtempSync(join(tmp("no-values-copy"), "x-"));
    execFileSync("tar", ["-xzf", "-", "-C", at], { input: tar });
    const all = execFileSync("sh", ["-c", "cat $(find src public meta -type f -name '*.json')"], { cwd: at, maxBuffer: 1 << 28 }).toString();
    assert.doesNotMatch(all, SECRET);
    assert.ok(all.includes("Shown Player"));
    // Its question lists the evidence that is in it, and none that was left out, as on the site.
    assert.deepEqual(JSON.parse(readFileSync(join(at, "src/model/questions/q-0001.json"), "utf8")).evidence, ["ev-002"]);
    assert.doesNotMatch(all, /ev-00[13]/);
  });

  it("a public repository would hold what the site leaves out, so it counts as held back there", () => {
    const w = withheldToSend(dir, git(dir, "rev-parse", "HEAD"));
    assert.equal(w.partly.length, 2);
    assert.match(describeWithheld(w), /2 items shown with no values/);
  });

  it("control: \"Show it\" publishes them all, as before", () => {
    set("public");
    const out = slice();
    for (const w of ["ZQGRADER", "ZQCOND", "61.5", "9,123", "8,234", "7,345", "6,456", "5,567", "4,678"]) assert.ok(out.includes(w), w);
    set("public-no-value");
    assert.equal(git(dir, "status", "--porcelain", "src"), "");
  });

  it("attack: a photograph's own file name that gives the grade or a price: a neutral name from the desk, and left out where it still has one", async () => {
    const jpg = readFileSync(new URL("./fixtures/angie/plate-01.jpg", import.meta.url));
    const base = { rights_holder: "unknown", held: true, status: "verified", credit: "", kind: "image", caption: "", visibility: "public" };
    const files = ["psa_7-front.jpg", "SGC 9.jpg", "paid-900.jpg", "plain.jpg"];
    mkdirSync(join(dir, "media/uploads"), { recursive: true });
    for (const f of files) writeFileSync(join(dir, "media/uploads", f), jpg);
    const at = (f: string) => `media/uploads/${f}`;
    write(dir, "src/model/records/r-0048.json", { ...base, id: "r-0048", title: "A PSA 7 card", alt: "It says PSA 7", media: files.map(at) });
    write(dir, "src/model/records/r-0049.json", { ...base, id: "r-0049", title: "Another card", media: [at("paid-900.jpg")] });
    git(dir, "add", "-A"); git(dir, "commit", "-qm", "named by hand");
    const rec = () => JSON.parse(readFileSync(join(dir, "src/model/records/r-0048.json"), "utf8"));
    const names = /psa|sgc/i;

    // Set by hand, or by an older desk: the names aren't published, nor are the files under them.
    write(dir, "src/model/records/r-0048.json", { ...rec(), visibility: "public-no-value" });
    git(dir, "commit", "-qam", "by hand");
    let out = slice();
    assert.doesNotMatch(out, names);
    let sent = readdirSync(join(dir, "public/images/uploads"));
    assert.ok(!sent.some((f) => names.test(f)) && sent.includes("plain.jpg") && sent.includes("paid-900.jpg"), sent.join());
    await new Promise((r) => setTimeout(r, 1100));
    for (const [f, status] of [["psa_7-front.jpg", 404], ["SGC%209.jpg", 404], ["paid-900.jpg", 200], ["plain.jpg", 200]] as const) assert.equal((await fetch(`${b.url}/images/uploads/${f}`)).status, status, f);
    const tar = shareableArchive(dir, (into) => { execFileSync("sh", ["-c", `git archive HEAD | tar -x -C "${into}"`], { cwd: dir }); }, unlockOwner(dir, "owner passcode ok"));
    const inCopy = execFileSync("tar", ["-tzf", "-"], { input: tar }).toString();
    assert.ok(!names.test(inCopy) && inCopy.includes("plain.jpg"), inCopy);
    write(dir, "src/model/records/r-0048.json", { ...rec(), visibility: "public" });
    git(dir, "commit", "-qam", "back");

    const told = (await c.req("state")).body.records.find((x: { id: string }) => x.id === "r-0048");
    assert.equal(told.noValuesTitle, "Image");
    assert.ok(told.noValues.includes("media") && told.noValues.includes("alt"));
    const done = await c.req("visibility-many", { ids: ["r-0048"], visibility: "public-no-value" });
    assert.equal(done.body.ok, true, JSON.stringify(done.body));
    assert.deepEqual(rec().media, [at("r-0048-1.jpg"), at("r-0048-2.jpg"), at("r-0048-3.jpg"), at("plain.jpg")]);
    for (const f of ["psa_7-front.jpg", "SGC 9.jpg"]) assert.ok(!existsSync(join(dir, at(f))), f);
    assert.ok(existsSync(join(dir, at("paid-900.jpg"))), "another record's own photograph keeps its name");
    for (const n of [1, 2, 3]) assert.ok(readFileSync(join(dir, at(`r-0048-${n}.jpg`))).equals(jpg));
    out = slice();
    assert.doesNotMatch(out, names);
    sent = readdirSync(join(dir, "public/images/uploads"));
    for (const n of [1, 2, 3]) assert.ok(sent.includes(`r-0048-${n}.jpg`) && out.includes(`r-0048-${n}.jpg`));
    assert.ok(!sent.some((f) => names.test(f)), sent.join());
  });

  it("the desk is told what would be left out, and a museum whose own build doesn't know it is refused, with nothing changed", async () => {
    const r = (await c.req("state")).body.records.find((x: { id: string }) => x.id === "r-abcd2345");
    assert.deepEqual([...r.noValues].sort(), ["caption", "fields.condition_note", "fields.grade", "fields.grader", "notes"]);
    const f = join(dir, "scripts/lib/public.ts"), was = readFileSync(f, "utf8");
    writeFileSync(f, was.replaceAll("lessWorth", "asBefore"));
    git(dir, "add", "-A"); git(dir, "commit", "-qm", "older tools");
    const head = git(dir, "rev-parse", "HEAD");
    for (const [path, body] of [["visibility", { id: "r-abcd2345", visibility: "public-no-value" }], ["visibility-many", { ids: ["r-abcd2347"], visibility: "public-no-value" }]] as const) {
      const x = await c.req(path, body);
      assert.equal(x.status, 409);
      assert.match(String(x.body.refusal ?? x.body.error), /Update the museum's tools first/);
    }
    assert.equal(git(dir, "rev-parse", "HEAD"), head);
    writeFileSync(f, was);
    git(dir, "commit", "-qam", "tools");
    const done = await c.req("visibility-many", { ids: ["r-abcd2347"], visibility: "public-no-value" });
    assert.equal(done.body.ok, true, JSON.stringify(done.body));
    assert.ok(!slice().includes("cost $5"));
  });
});

describe("public-repository push check for items shown with no values (SYNTHETIC)", () => {
  const base = { rights_holder: "unknown", held: true, status: "verified", credit: "" };
  const init = (name: string) => {
    const d = freshMuseum(name);
    mkdirSync(join(d, "packs"), { recursive: true });
    for (const sub of ["entities", "questions", "both-stand"]) mkdirSync(join(d, "src/model", sub), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(d, "packs/collector.json"));
    const mf = join(d, "src/model/museum.json");
    writeFileSync(mf, JSON.stringify({ ...JSON.parse(readFileSync(mf, "utf8")), pack: "collector", media_policy: "strip" }, null, 2) + "\n");
    return d;
  };

  it("attack: refuses a public push when a no-values record has no values itself, but linked evidence gives a price", () => {
    const d = init("nv-push-evidence");
    write(d, "src/model/records/r-0001.json", { ...base, id: "r-0001", kind: "document", title: "Plain receipt", visibility: "public-no-value", passages: [{ id: "p1", text: "Delivered Tuesday." }] });
    write(d, "src/model/records/r-0002.json", { ...base, id: "r-0002", kind: "document", title: "Note", visibility: "public", passages: [{ id: "p1", text: "Ordinary." }] });
    write(d, "src/model/evidence.json", [{ id: "ev-1", record: "r-0002", type: "supports", curator: "t", date: "2026-01-01", claim: { span: "r-0001#p1", quote: "Delivered" }, note: "Paid $9,876." }]);
    git(d, "init", "-q"); git(d, "add", "-A"); git(d, "commit", "-qm", "init");
    const w = withheldToSend(d, git(d, "rev-parse", "HEAD"));
    assert.equal(anyWithheld(w), true);
    assert.deepEqual(w.partly, ["src/model/records/r-0001.json"]);
  });

  it("attack: refuses a public push when a grade was removed from a no-values record, or the record was deleted, and stays in git history", () => {
    const d = init("nv-push-history");
    write(d, "src/model/records/r-0001.json", { ...base, id: "r-0001", kind: "object", subtype: "card", title: "Plain card", visibility: "public-no-value", fields: { player: "Alex Test", grader: "PSA", grade: "9" } });
    git(d, "init", "-q"); git(d, "add", "-A"); git(d, "commit", "-qm", "with grade");
    assert.equal(anyWithheld(withheldToSend(d, git(d, "rev-parse", "HEAD"))), true, "control: grade on current record is refused");
    write(d, "src/model/records/r-0001.json", { ...base, id: "r-0001", kind: "object", subtype: "card", title: "Plain card", visibility: "public-no-value", fields: { player: "Alex Test" } });
    git(d, "commit", "-qam", "grade removed");
    assert.equal(anyWithheld(withheldToSend(d, git(d, "rev-parse", "HEAD"))), true, "removed grade still in git history");
    rmSync(join(d, "src/model/records/r-0001.json"));
    git(d, "add", "-A"); git(d, "commit", "-qm", "deleted");
    assert.equal(anyWithheld(withheldToSend(d, git(d, "rev-parse", "HEAD"))), true, "deleted no-values record still in git history");
  });

  it("attack: refuses a public push after neutralNames renames a grade-named photograph whose old name stays in git history", async () => {
    const d = init("nv-push-renamed");
    const jpg = readFileSync(new URL("./fixtures/angie/plate-01.jpg", import.meta.url));
    mkdirSync(join(d, "media/uploads"), { recursive: true });
    writeFileSync(join(d, "media/uploads/psa_7-front.jpg"), jpg);
    write(d, "src/model/records/r-0001.json", { ...base, id: "r-0001", kind: "image", title: "Plain card", caption: "", visibility: "public", media: ["media/uploads/psa_7-front.jpg"] });
    git(d, "init", "-q"); git(d, "add", "-A"); git(d, "commit", "-qm", "with grade photo");
    const srv = await box(d, tmp("nv-push-renamed-state"));
    try {
      const cli = client(srv.url);
      await cli.req("setup", { code: srv.setupCode, passcode: "owner passcode ok", name: "Owner" });
      const res = await cli.req("visibility-many", { ids: ["r-0001"], visibility: "public-no-value" });
      assert.equal(res.body.ok, true);
    } finally { srv.server.close(); }
    assert.equal(anyWithheld(withheldToSend(d, git(d, "rev-parse", "HEAD"))), true);
  });

  it("attack: refuses a public push when an item is set to no values on disk and not saved yet, or was shown with no values once; and says so", () => {
    const d = init("nv-push-disk"), rec = (visibility: string) => write(d, "src/model/records/r-0001.json", { ...base, id: "r-0001", kind: "object", subtype: "card", title: "Plain card", visibility, fields: { grade: "9" } });
    rec("public"); git(d, "init", "-q"); git(d, "add", "-A"); git(d, "commit", "-qm", "shown");
    const held = () => withheldToSend(d, git(d, "rev-parse", "HEAD"));
    assert.equal(anyWithheld(held()), false, "control: shown with its grade");
    rec("public-no-value");
    assert.equal(anyWithheld(held()), true, "on disk only");
    git(d, "commit", "-qam", "no values"); rec("public"); git(d, "commit", "-qam", "shown again");
    assert.deepEqual(held().partly, ["src/model/records/r-0001.json"]);
    assert.match(describeWithheld(held()), /^1 item shown with no values, now or before, whose grade or worth may still be in/);
  });

  it("control: a museum with only public records (never private, never public-no-value) is still allowed to push", () => {
    const d = init("nv-push-control");
    write(d, "src/model/records/r-0001.json", { ...base, id: "r-0001", kind: "object", subtype: "card", title: "Plain card", visibility: "public", fields: { player: "Alex Test" } });
    git(d, "init", "-q"); git(d, "add", "-A"); git(d, "commit", "-qm", "init");
    assert.equal(anyWithheld(withheldToSend(d, git(d, "rev-parse", "HEAD"))), false);
  });
});
