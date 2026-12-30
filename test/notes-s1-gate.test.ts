/**
 * The notes S1 gate (Shuck's ruling, 2026-12-21 16:31 PT; Andrew's build word, 15:51 PT). A note the owner writes on a shown record could
 * quote or name a hidden record, and notes (Markdown and other non-JSON text among them) weren't checked anywhere, so it was published to
 * visitors and copied to phones and the family. Now:
 *   - the publish gate refuses: a record whose note overlaps a hidden or sealed record isn't published ("This note mentions something kept
 *     private…"), never naming or quoting what matched;
 *   - only the owner at the laptop may publish anyway, by asking for it; that is logged with the time and the record id, and any edit or
 *     re-publish voids it;
 *   - only cleared notes reach phones, the family and visitors.
 * Each attack is named. Data: SYNTHETIC (made-up names and words).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { NOTE_OVERRIDE_LABEL, NOTE_REFUSAL, noteIndex, recordCleared, notesPrint, overlaps } from "../src/notescan.ts";
import { box, client, type Box, handleIn } from "./admin/box.ts";
import { freshMuseum, run, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const TITLE = "The Quillfeather Letters";
const BODY = "Hesper Quillfeather buried the strongbox beneath the third willow by the old mill race in the winter of 1931.";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const read = (dir: string, path: string) => JSON.parse(readFileSync(join(dir, path), "utf8"));
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });
const v = { rights_holder: "unknown", held: true, status: "verified", credit: "" };
const allText = (root: string): string => {
  let out = "";
  const walk = (d: string) => { for (const f of readdirSync(d)) { const p = join(d, f); if (statSync(p).isDirectory()) walk(p); else out += `\n--- ${p}\n` + readFileSync(p, "utf8"); } };
  walk(root);
  return out;
};
/** No hidden title, and no run of the hidden words, in this text. */
const carriesNothing = (label: string, text: string) => {
  assert.ok(!text.toLowerCase().includes("quillfeather"), `${label}: the hidden name is there`);
  assert.ok(!text.includes("third willow"), `${label}: the hidden words are there`);
};

describe("notes S1: the overlap rule, as ruled", () => {
  const idx = noteIndex({ titles: [TITLE, "Portrait", "Brannagh"], texts: [BODY, "a second hidden record about the orchard"] });
  it("a hidden title of two or more words, whatever the case, punctuation or spacing", () => {
    assert.equal(overlaps("Found more of the quillfeather   LETTERS today.", idx), true);
    assert.equal(overlaps("the Quill-feather letters", idx), false, "a word split in two is not the title");
  });
  it("one distinctive word as a whole title blocks; a common one doesn't", () => {
    assert.equal(overlaps("Brannagh came by.", idx), true);
    assert.equal(overlaps("A portrait of the mill.", idx), false, "\"Portrait\" alone is a common word");
  });
  it("a run of 8 words from a hidden record's text blocks; 7 don't", () => {
    assert.equal(overlaps("someone said the strongbox beneath the third willow by the old mill, maybe", idx), true);
    assert.equal(overlaps("beneath the third willow by the old", idx), false, "7 words, 35 characters");
  });
  it("a run of 40 characters blocks; 39 don't", () => {
    const run40 = normalSlice(BODY, 30, 40);
    const run39 = normalSlice(BODY, 30, 39);
    assert.equal(overlaps(`x ${run40} y`, idx), true);
    assert.equal(overlaps(`${run39}`, idx), false);
  });
  it("a run isn't matched across two hidden records' texts", () => {
    assert.equal(overlaps("in the winter of 1931 a second hidden record about the", idx), false);
  });
  it("an override holds for exactly the notes it was made for: any edit voids it", () => {
    const notes = [{ date: "2026-12-21", note: "About the Quillfeather letters." }];
    const r = { id: "r-1", notes, note_override: { notes: notesPrint(notes), at: "2026-12-21T00:00:00Z" } };
    assert.equal(recordCleared(r, idx), true);
    assert.equal(recordCleared({ ...r, notes: [...notes, { date: "2026-12-22", note: "more" }] }, idx), false);
    assert.equal(recordCleared({ ...r, notes: [{ date: "2026-12-21", note: "About the Quillfeather letters!" }] }, idx), false);
  });
  it("the museum's copy of the gate is the program's, byte for byte", () => {
    assert.equal(readFileSync(new URL("../structure/scripts/lib/notescan.ts", import.meta.url), "utf8"), readFileSync(new URL("../src/notescan.ts", import.meta.url), "utf8"));
  });
});
function normalSlice(s: string, from: number, n: number) {
  return s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().slice(from, from + n);
}

describe("notes S1: the published site (the build is the publish gate)", () => {
  let dir: string;
  before(() => {
    dir = freshMuseum("notes-build");
    write(dir, "src/model/records/r-0001.json", { ...v, id: "r-0001", kind: "document", title: "Mill ledger", passages: [{ id: "p1", text: "Wages paid in 1931." }] });
    write(dir, "src/model/records/r-0009.json", { ...v, id: "r-0009", kind: "document", title: TITLE, visibility: "private", passages: [{ id: "p1", text: BODY }] });
  });
  const slice = () => { const r = run(dir, "scripts/build-public.ts"); assert.equal(r.code, 0, r.out); return readFileSync(join(dir, "public/data/museum.json"), "utf8"); };
  it("attack: a note on a shown record naming a private record's title: the record isn't published, and nothing of the hidden record is", () => {
    write(dir, "src/model/records/r-0001.json", { ...read(dir, "src/model/records/r-0001.json"), notes: [{ date: "2026-12-21", note: `Compare with ${TITLE}.` }] });
    const s = slice();
    assert.ok(!JSON.parse(s).records.some((r: { id: string }) => r.id === "r-0001"), "the record with the note is held back");
    carriesNothing("public/", allText(join(dir, "public")));
  });
  it("attack: a note quoting 8 words of a private record's text", () => {
    write(dir, "src/model/records/r-0001.json", { ...read(dir, "src/model/records/r-0001.json"), notes: [{ date: "2026-12-21", note: "Grandma said: buried the strongbox beneath the third willow by the old mill race." }] });
    assert.ok(!JSON.parse(slice()).records.some((r: { id: string }) => r.id === "r-0001"));
  });
  it("attack: a note on an entity quoting a private record: that note is left out", () => {
    mkdirSync(join(dir, "src/model/entities"), { recursive: true });
    write(dir, "src/model/entities/e-0001.json", { id: "e-0001", slug: "mill", kind: "place", label: "Mill", anchors: ["r-0001"], notes: [{ date: "2026-12-21", note: `Ask about ${TITLE}` }, { date: "2026-12-21", note: "Built 1880." }] });
    const s = JSON.parse(slice());
    const e = s.entities.find((x: { id: string }) => x.id === "e-0001");
    if (e) assert.deepEqual(e.notes.map((n: { note: string }) => n.note), ["Built 1880."]);
    carriesNothing("public/", allText(join(dir, "public")));
  });
  it("the owner's override for exactly these notes publishes the record, without the override itself; an edit voids it", () => {
    const r = read(dir, "src/model/records/r-0001.json");
    write(dir, "src/model/records/r-0001.json", { ...r, note_override: { notes: notesPrint(r.notes), at: "2026-12-21T12:00:00Z" } });
    const s = JSON.parse(slice());
    const shown = s.records.find((x: { id: string }) => x.id === "r-0001");
    assert.ok(shown, "published anyway, as the owner chose");
    assert.equal(shown.note_override, undefined, "the override is the owner's, not the visitor's");
    write(dir, "src/model/records/r-0001.json", { ...read(dir, "src/model/records/r-0001.json"), notes: [...r.notes, { date: "2026-12-22", note: "One more line." }] });
    assert.ok(!JSON.parse(slice()).records.some((x: { id: string }) => x.id === "r-0001"), "the old override doesn't carry to edited notes");
  });
  it("a note that mentions nothing hidden is published as before", () => {
    write(dir, "src/model/records/r-0001.json", { ...v, id: "r-0001", kind: "document", title: "Mill ledger", passages: [{ id: "p1", text: "Wages paid in 1931." }], notes: [{ date: "2026-12-21", note: "Wages rose that winter." }] });
    assert.ok(JSON.parse(slice()).records.some((x: { id: string }) => x.id === "r-0001"));
  });
});

describe("notes S1: the desk, phones, the family and the shareable copy", () => {
  let b: Box;
  let owner: ReturnType<typeof client>;
  let dir: string;
  const away = { "x-test-away": "1" };
  before(async () => {
    dir = freshMuseum("notes-desk");
    write(dir, "src/model/records/r-0001.json", { ...v, id: "r-0001", kind: "document", title: "Mill ledger", passages: [{ id: "p1", text: "Wages paid in 1931." }] });
    write(dir, "src/model/records/r-0002.json", { ...v, id: "r-0002", kind: "document", title: "Mill photograph", visibility: "private", passages: [{ id: "p1", text: "The mill in snow." }] });
    write(dir, "src/model/records/r-0009.json", { ...v, id: "r-0009", kind: "document", title: TITLE, visibility: "private", passages: [{ id: "p1", text: BODY }] });
    writeFileSync(join(dir, "NOTES.md"), `# My notes\n\nRemember ${TITLE} is in the safe.\n`);
    writeFileSync(join(dir, "TODO.md"), "# To do\n\nScan the ledger.\n");
    git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "fixture");
    b = await box(dir, tmp("notes-desk-state"), { thisComputer: (req) => req.headers["x-test-away"] !== "1" });
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    assert.equal((await owner.req("tier-set", { tier: "family", passcode: "family passcode ok" })).status, 200);
  });
  after(() => b?.server.close());
  const refusedAsRuled = (r: { status: number; body: Record<string, unknown> }) => {
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.equal(r.body.refusal, NOTE_REFUSAL);
    assert.equal(r.body.noteGate, true);
    carriesNothing("the refusal", JSON.stringify(r.body));
  };

  it("attack: the owner adds a note to a published record naming a private record: refused in the ruled words, nothing written", async () => {
    const before = readFileSync(join(dir, "src/model/records/r-0001.json"), "utf8");
    const r = await owner.req("note", { id: "r-0001", note: `See ${TITLE}.` });
    refusedAsRuled(r);
    assert.equal(r.body.overrideLabel, NOTE_OVERRIDE_LABEL, "the owner at the laptop is offered the override");
    assert.equal(readFileSync(join(dir, "src/model/records/r-0001.json"), "utf8"), before);
    refusedAsRuled(await owner.req("note", { id: "r-0001", note: `See ${TITLE}.`, preview: true }));
  });

  it("attack: from a phone (the owner's passcode away from the laptop): refused, no override offered, and asking for one is refused", async () => {
    const r = await owner.req("note", { id: "r-0001", note: `See ${TITLE}.` }, away);
    refusedAsRuled(r);
    assert.equal(r.body.overrideLabel, undefined);
    const o = await owner.req("note", { id: "r-0001", note: `See ${TITLE}.`, noteOverride: true }, away);
    assert.ok(o.status === 403, JSON.stringify(o.body));
  });

  it("the owner at the laptop publishes anyway, explicitly: logged with the time and the record id, and no words", async () => {
    const r = await owner.req("note", { id: "r-0001", note: `See ${TITLE}.`, noteOverride: true });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    const rec = read(dir, "src/model/records/r-0001.json");
    assert.equal(rec.note_override.notes, notesPrint(rec.notes));
    assert.match(rec.note_override.at, /^\d{4}-\d\d-\d\dT/);
    const audit = (await owner.req("audit")).body.entries as { action: string; item?: string; t: string }[];
    const line = audit.filter((e) => e.action === "note-override").at(-1);
    assert.ok(line && line.item === "r-0001" && line.t, "the override is on the audit log by record id, with its time");
    carriesNothing("the audit log", readFileSync(join(dir, "private/audit.log"), "latin1"));
  });

  it("attack: the next edit of the notes doesn't carry the old override", async () => {
    refusedAsRuled(await owner.req("note", { id: "r-0001", note: "Another line." }));
  });

  it("attack: a re-publish (private, then public again) voids the override and scans again", async () => {
    assert.equal((await owner.req("visibility-many", { ids: ["r-0001"], visibility: "private" })).body.ok, true);
    assert.equal(read(dir, "src/model/records/r-0001.json").note_override, undefined);
    refusedAsRuled(await owner.req("visibility-many", { ids: ["r-0001"], visibility: "public" }));
    assert.equal(read(dir, "src/model/records/r-0001.json").visibility, "private", "nothing changed");
    assert.equal((await owner.req("visibility-many", { ids: ["r-0001"], visibility: "public", noteOverride: true })).body.ok, true);
  });

  it("attack: making public a private record whose note quotes another private record", async () => {
    write(dir, "src/model/records/r-0002.json", { ...read(dir, "src/model/records/r-0002.json"), notes: [{ date: "2026-12-21", note: "buried the strongbox beneath the third willow by the old mill race" }] });
    git(dir, "add", "-A"); git(dir, "commit", "-qm", "a note on a private record");
    refusedAsRuled(await owner.req("visibility-many", { ids: ["r-0002"], visibility: "public" }));
  });

  it("the family sees the published record without its uncleared note; the owner at the laptop sees the note", async () => {
    // r-0001's override is in place; give r-0001 an uncleared note in git directly (as a hand edit would), so only the gate stands between.
    const rec = read(dir, "src/model/records/r-0001.json");
    write(dir, "src/model/records/r-0001.json", { ...rec, notes: [...rec.notes, { date: "2026-12-22", note: `And ${TITLE} again.` }] });
    git(dir, "add", "-A"); git(dir, "commit", "-qm", "a hand edit");
    const fam = client(b.url);
    assert.equal((await fam.req("login", { passcode: "family passcode ok", name: "F" })).status, 200);
    const st = JSON.stringify((await fam.req("state")).body);
    assert.ok(st.includes(await handleIn(b, "r-0001")), "the family sees the record (under its handle: Shuck, 2026-12-21)");
    carriesNothing("the family's view", st);
    const phone = JSON.stringify((await owner.req("state", undefined, away)).body);
    carriesNothing("a phone's view", phone);
    assert.ok(JSON.stringify((await owner.req("state")).body).includes("Quillfeather"), "the owner's own desk keeps the note");
  });

  it("attack: the shareable copy carries no uncleared note, and no Markdown file that quotes a private record (the original finding)", async () => {
    const r = await owner.req("export?shareable=1");
    assert.equal(r.status, 200);
    const at = tmp("notes-x");
    writeFileSync(join(at, "x.tar.gz"), Buffer.from(r.body as ArrayBuffer));
    const into = join(at, "out");
    mkdirSync(into);
    execFileSync("tar", ["-xzf", join(at, "x.tar.gz"), "-C", into]);
    carriesNothing("the shareable copy", allText(into));
    assert.equal(existsSync(join(into, "NOTES.md")), false, "the Markdown note naming the private record is left out");
    assert.equal(existsSync(join(into, "TODO.md")), false, "nor any other note of the owner's: only what a visitor could see is in the copy (2026-12-30)");
    const named = `src/model/records/r-${(await handleIn(b, "r-0001")).slice(2)}.json`; // the copy renames every ID (Shuck, 2026-12-21)
    assert.ok(existsSync(join(into, named)), "the record stays, without its notes");
    assert.equal(read(into, named).notes, undefined);
  });
});
