/**
 * The notes S1 gate, to the scope Andrew ruled in (2026-12-21, 17:23 PT, relayed through the designers):
 *   - a capital makes a short single-word title distinctive;
 *   - sealed words are checked beyond the desk, so a hand edit made outside the desk is caught (the desk's push, `mw sync`, a phone's or
 *     the family's read when it holds the key, the shareable copy);
 *   - the names of the people in photographs (face matches) are in the scan;
 *   - hand-written pages placed straight into public/ are scanned (the build, the box, the push);
 *   - question fields, Both Stand history notes and evidence notes are gated the same way as a record's notes.
 * Each attack is named. Data: SYNTHETIC (made-up names, words and values).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { writeState } from "../src/faces.ts";
import { noteIndex, overlaps, rowPrint } from "../src/notescan.ts";
import { sealOcr } from "../src/ocrstore.ts";
import { unlockOwner, writeRegister } from "../src/vault.ts";
import { box, client, type Box, handleIn } from "./admin/box.ts";
import { freshMuseum, MW, run, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const TITLE = "The Quillfeather Letters";
const BODY = "Hesper Quillfeather buried the strongbox beneath the third willow by the old mill race in the winter of 1931.";
const OCR = "Certificate number ZR4418 issued to the bearer at the Pellingham assay office on the ninth of March.";
const FACE = "Thaddeus Wrenfield";
const SERIAL = "QX-77341";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const read = (dir: string, path: string) => JSON.parse(readFileSync(join(dir, path), "utf8"));
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });
const v = { rights_holder: "unknown", held: true, status: "verified", credit: "" };
const nothingOf = (label: string, text: string, words = ["Quillfeather", "third willow", "ZR4418", "Pellingham", FACE, SERIAL]) => {
  for (const w of words) assert.ok(!text.includes(w), `${label} carries "${w}"`);
};
// The family holds the key and is shown the words read off a shown item's photographs (as before the gate): those aren't a note's leak.
const NOT_OCR = ["Quillfeather", "third willow", FACE, SERIAL];

describe("notes S1 scope: a capital makes a short title distinctive (Andrew, 2026-12-21)", () => {
  it("a three-letter title written with a capital blocks; the same word in lower case, or a common word, doesn't", () => {
    assert.equal(overlaps("Ida came to tea.", noteIndex({ titles: ["Ida"], texts: [] })), true);
    assert.equal(overlaps("ida came to tea.", noteIndex({ titles: ["Ida"], texts: [] })), true, "the note's case never matters");
    assert.equal(overlaps("The ida bush.", noteIndex({ titles: ["ida"], texts: [] })), false, "a short title with no capital or digit doesn't block alone");
    assert.equal(overlaps("A Box of plates.", noteIndex({ titles: ["Box"], texts: [] })), false, "a common word doesn't block, capital or not");
  });
});

describe("notes S1 scope: sealed words, face names, pages, questions, evidence and Both Stand history", () => {
  let b: Box;
  let owner: ReturnType<typeof client>;
  let family: ReturnType<typeof client>;
  let dir: string;
  let bare: string;
  const commit = (msg: string) => { git(dir, "add", "-A"); git(dir, "commit", "-qm", msg); };
  const shown = () => read(dir, "src/model/records/r-0001.json");
  const handNote = (note: string) => { write(dir, "src/model/records/r-0001.json", { ...shown(), notes: [{ date: "2026-12-21", note }] }); commit("a hand edit"); };
  const clean = () => { const { notes: _n, note_override: _o, ...r } = shown(); write(dir, "src/model/records/r-0001.json", r); commit("clean"); };
  const copy = async () => {
    const r = await owner.req("export?shareable=1");
    assert.equal(r.status, 200);
    const at = tmp("notes-scope-copy");
    writeFileSync(join(at, "x.tar.gz"), Buffer.from(r.body as ArrayBuffer));
    mkdirSync(join(at, "out"));
    execFileSync("tar", ["-xzf", join(at, "x.tar.gz"), "-C", join(at, "out")]);
    return join(at, "out");
  };
  const refused = (r: { status: number; body: Record<string, unknown> }, re = /mentions something kept private/) => {
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.match(String(r.body.refusal), re);
    nothingOf("the refusal", JSON.stringify(r.body));
  };

  before(async () => {
    dir = freshMuseum("notes-scope");
    write(dir, "src/model/records/r-0001.json", { ...v, id: "r-0001", kind: "document", title: "Mill ledger", passages: [{ id: "p1", text: "Wages paid in 1931." }] });
    write(dir, "src/model/records/r-0002.json", { ...v, id: "r-0002", kind: "document", title: "Mill photograph", passages: [{ id: "p1", text: "The mill in snow." }] });
    write(dir, "src/model/records/r-0003.json", { id: "r-0003", kind: "object", title: "Assay slab", credit: "", rights_holder: "unknown", held: false, status: "not-held", source: { file: "slab.jpg", input_hash: "aa11", bytes_hashes: ["aa11"], extracted_at: "2026-12-01T00:00:00Z" } });
    const seq = read(dir, "meta/sequences.json");
    write(dir, "meta/sequences.json", { ...seq, record: { ...seq.record, next: 10 }, claims: { ...seq.claims, aa11: "r-0003" } });
    write(dir, "src/model/records/r-0009.json", { ...v, id: "r-0009", kind: "document", title: TITLE, visibility: "private", passages: [{ id: "p1", text: BODY }] });
    mkdirSync(join(dir, "src/model/both-stand"), { recursive: true });
    write(dir, "src/model/both-stand/bs-pub.json", { id: "bs-pub", title: "When the mill opened", claim_a: { span: "r-0001#p1", quote: "Wages" }, claim_b: { span: "r-0002#p1", quote: "snow" }, status: "settled", settled_note: "Both are right.", opened_by: "A", opened_on: "2026-12-16", released: true, history: [{ on: "2026-12-16", by: "A", change: "opened", note: "Opened." }] });
    git(dir, "init", "-q", "-b", "main"); commit("fixture");
    bare = join(tmp("notes-scope-remote"), "remote.git");
    mkdirSync(bare, { recursive: true });
    git(bare, "init", "-q", "--bare", "-b", "main");
    b = await box(dir, tmp("notes-scope-state"), { repoVisibility: async () => "private" });
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    assert.equal((await owner.req("remote", { repo: bare })).body.ok, true);
    // The sealed words: an item's photograph read (OCR), a person in the photographs (face match), a private register value.
    sealOcr(dir, "aa11", "ocr", OCR);
    writeState(dir, { v: 1, threshold: 0.5, people: [{ id: "p-1", name: FACE }], assigned: {}, apart: [], dismissed: [], decisions: [], tunedAt: 0, log: [] });
    writeRegister(dir, unlockOwner(dir, OWNER), "r-0003", { fields: { serial: SERIAL }, provenance: [], condition: [], values: [] });
    assert.equal((await owner.req("tier-set", { tier: "family", passcode: "family passcode ok" })).status, 200);
    family = client(b.url);
    assert.equal((await family.req("login", { passcode: "family passcode ok", name: "F" })).status, 200);
  });
  after(() => b?.server.close());

  for (const [what, note] of [["8 words read off a photograph (sealed OCR)", "the label says issued to the bearer at the Pellingham assay office on the ninth"], ["a person named in the photographs (face match)", `That is ${FACE} by the gate.`], ["a private register value", `Serial ${SERIAL} on the back.`]] as const) {
    it(`attack: a note at the desk quoting ${what} is refused`, async () => {
      refused(await owner.req("note", { id: "r-0001", note }));
    });
  }

  it("attack: a hand edit outside the desk naming a person in the photographs: the desk's push is refused, nothing reaches the remote", async () => {
    handNote(`${FACE} built the mill.`);
    const r = await owner.req("sync", { action: "push" });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.match(r.body.refusal, /the notes of r-0001/);
    nothingOf("the push refusal", JSON.stringify(r.body));
    assert.throws(() => git(bare, "rev-parse", "--verify", "main"), "nothing reached the remote");
  });

  it("attack: the same hand edit: `mw sync` (with the owner passcode) refuses too; with a wrong passcode it sends nothing", () => {
    const r = spawnSync(process.execPath, [MW, "sync", "--museum", dir], { encoding: "utf8", env: { ...process.env, MW_PASSCODE: OWNER } });
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /the notes of r-0001/);
    nothingOf("mw sync's refusal", r.stdout + r.stderr);
    const w = spawnSync(process.execPath, [MW, "sync", "--museum", dir], { encoding: "utf8", env: { ...process.env, MW_PASSCODE: "not the passcode" } });
    assert.notEqual(w.status, 0);
    assert.throws(() => git(bare, "rev-parse", "--verify", "main"));
  });

  it("attack: the same hand edit: the family (holding the key) gets the record without the note; the owner at the laptop keeps it", async () => {
    const fam = JSON.stringify((await family.req("state")).body);
    assert.ok(fam.includes(await handleIn(b, "r-0001")), "under its handle (Shuck, 2026-12-21)");
    nothingOf("the family's read", fam, NOT_OCR);
    assert.ok(JSON.stringify((await owner.req("state")).body).includes(FACE));
  });

  it("attack: the same hand edit: the shareable copy carries no person named in the photographs", async () => {
    const r = await owner.req("export?shareable=1");
    const at = tmp("notes-scope-x");
    writeFileSync(join(at, "x.tar.gz"), Buffer.from(r.body as ArrayBuffer));
    mkdirSync(join(at, "out"));
    execFileSync("tar", ["-xzf", join(at, "x.tar.gz"), "-C", join(at, "out")]);
    assert.equal(read(join(at, "out"), `src/model/records/r-${(await handleIn(b, "r-0001")).slice(2)}.json`).notes, undefined); // renamed in the copy
    const g = spawnSync("grep", ["-r", "-l", "-F", FACE, join(at, "out")], { encoding: "utf8" });
    assert.equal(g.stdout.trim(), "", `named in the copy: ${g.stdout}`);
  });

  it("control: once the note is clean, the push goes", async () => {
    clean();
    const r = await owner.req("sync", { action: "push" });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
  });

  it("attack: a page put by hand into public/ naming a private record: the build stops (naming the page, not what it matched), the box answers 404, the push is refused", async () => {
    mkdirSync(join(dir, "public"), { recursive: true });
    writeFileSync(join(dir, "public/family-notes.html"), `<p>Ask about ${TITLE}.</p>`);
    writeFileSync(join(dir, "public/about.html"), "<p>About the mill.</p>");
    commit("pages");
    const built = run(dir, "scripts/build-public.ts");
    assert.notEqual(built.code, 0);
    assert.match(built.out, /public\/family-notes\.html mentions something kept private/);
    assert.ok(!built.out.includes("Quillfeather"));
    assert.equal((await fetch(`${b.url}/family-notes.html`)).status, 404);
    assert.equal((await fetch(`${b.url}/about.html`)).status, 200, "a clean page is served");
    const r = await owner.req("sync", { action: "push" });
    assert.equal(r.status, 409);
    assert.match(r.body.refusal, /the page public\/family-notes\.html/);
    execFileSync("git", ["rm", "-q", "public/family-notes.html"], { cwd: dir }); commit("page out");
    assert.equal(run(dir, "scripts/build-public.ts").code, 0, "and the build goes once it is out");
  });

  it("attack: a question naming a private record: refused at the desk in the question's words; the owner at the laptop may publish it anyway (logged)", async () => {
    const q = { title: `Where are ${TITLE}?`, what_we_know: "Little.", what_we_dont: "Much.", what_might_answer_it: "A search.", evidence_needed: "A letter." };
    refused(await owner.req("save", { collection: "questions", data: q }), /This question mentions something kept private/);
    const r = await owner.req("save", { collection: "questions", data: q, noteOverride: true });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    const audit = (await owner.req("audit")).body.entries as { action: string }[];
    assert.ok(audit.some((e) => e.action === "note-override"));
  });

  it("attack: a question hand-written without the override: the build leaves it out, and so do the family's read and the shareable copy", async () => {
    write(dir, "src/model/questions/q-hand.json", { id: "q-hand", title: "Who wrote it?", what_we_know: BODY, what_we_dont: "x", what_might_answer_it: "x", evidence_needed: "x", status: "open", curator: "t", date: "2026-12-21" });
    commit("hand question");
    assert.equal(run(dir, "scripts/build-public.ts").code, 0);
    const slice = readFileSync(join(dir, "public/data/museum.json"), "utf8");
    assert.ok(!JSON.parse(slice).questions.some((x: { id: string }) => x.id === "q-hand"));
    nothingOf("the slice", slice.replace(/Quillfeather Letters\?/g, "")); // the overridden question is the owner's choice
    assert.ok(!JSON.stringify((await family.req("state")).body).includes("q-hand"));
    const out = await copy();
    assert.throws(() => readFileSync(join(out, "src/model/questions/q-hand.json")), "not in the shareable copy");
  });

  it("attack: an evidence note quoting a private record: refused at the desk; hand-written, the build leaves the link out", async () => {
    refused(await owner.req("save", { collection: "evidence", data: { span: "r-0001#p1", quote: "Wages", record: "r-0002", type: "supports", note: `As ${TITLE} say.` } }), /This evidence note mentions/);
    write(dir, "src/model/evidence.json", [{ id: "ev-hand", claim: { span: "r-0001#p1", quote: "Wages" }, record: "r-0002", type: "supports", note: `As ${TITLE} say.`, curator: "t", date: "2026-12-21" }]);
    commit("hand evidence");
    assert.equal(run(dir, "scripts/build-public.ts").code, 0);
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "public/data/museum.json"), "utf8")).evidence, []);
  });

  it("attack: a Both Stand history note naming a private record: refused at the desk; hand-written, the family's read and the shareable copy carry the entry without its history", async () => {
    refused(await owner.req("both-stand-reopen", { id: "bs-pub", note: `Because of ${TITLE}.` }), /This history note mentions/);
    const e = read(dir, "src/model/both-stand/bs-pub.json");
    write(dir, "src/model/both-stand/bs-pub.json", { ...e, history: [...e.history, { on: "2026-12-21", by: "A", change: "note", note: `Because of ${TITLE}.` }] });
    commit("hand history");
    const fam = (await family.req("state")).body as { bothStand: { id: string; history?: unknown }[] };
    const pair = fam.bothStand.find((x) => x.id === "bs-pub");
    assert.ok(pair, "the released entry still reaches the family");
    assert.equal(pair.history, undefined);
    nothingOf("the family's read", JSON.stringify(fam).replace(/Quillfeather Letters\?/g, ""), NOT_OCR);
    assert.equal(read(await copy(), "src/model/both-stand/bs-pub.json").history, undefined, "the shareable copy has the entry without its history");
  });

  it("an override holds for exactly the text it was made for", () => {
    const q = { title: "a", what_we_know: "b" };
    assert.notEqual(rowPrint("question", q), rowPrint("question", { ...q, what_we_know: "b!" }));
  });
});
