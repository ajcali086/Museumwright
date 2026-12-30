/** A record's title, text or public details naming an ID that isn't a shown record's is held back as a note is, and so is a record that names one held back. Data: SYNTHETIC. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { describeBreaches } from "../src/notegate.ts";
import { pushBreaches } from "../src/pushcheck.ts";
import { unlockOwner } from "../src/vault.ts";
import { shareableArchive } from "../src/serve/shareable.ts";
import { committedHidden, heldBack, noteIndex, notesPrint, recordCleared, scanFile, wordsPrint, WORDS_REFUSAL } from "../src/notescan.ts";
import { freshMuseum, run, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
type Row = Record<string, unknown>;
const v = { kind: "document", rights_holder: "unknown", held: true, status: "verified", credit: "" };
const rec = (id: string, more: Row = {}): Row => ({ ...v, id, title: `Shown ${id.slice(2)}`, passages: [{ id: "p1", text: "Plain words." }], ...more });
const hid = rec("r-0002", { title: "The Velloran Ledger", visibility: "private" });
const said = "The rest of this story is in r-0002.";
const ways: [string, Row][] = [["caption", { caption: said }], ["alt text", { alt: said }], ["passage", { passages: [{ id: "p1", text: said }] }], ["title", { title: said }], ["credit", { credit: said }], ["rights holder", { rights_holder: said }], ["public field", { fields: { maker: said } }]];

describe("a record's own words", () => {
  const idx = (rows: Row[]) => noteIndex(committedHidden(rows));

  it("attack: a private, or never given, ID in its title, text or details", () => {
    for (const [what, more] of ways) for (const say of [more, JSON.parse(JSON.stringify(more).replace("r-0002", "r-9999"))]) assert.ok(!recordCleared(rec("r-0001", say), idx([rec("r-0001"), hid])), what);
  });

  it("attack: a retired ID, and an ID broken up by any sign, in its title, text or details", () => {
    const i = noteIndex(committedHidden([rec("r-0001"), hid], { gone: ["r-gegangen", "r-0400"] }));
    for (const [what, more] of ways) for (const x of ["rgegangen", "r-0400", "r -- 0002", "r-00;02"]) assert.ok(!recordCleared(rec("r-0001", JSON.parse(JSON.stringify(more).replace("r-0002", x))), i), `${what}: ${x}`);
  });

  it("control: a shown ID, everyday words, and words a machine read, which aren't published", () => {
    for (const more of [{ caption: "See r-0003, 1912." }, { alt: "The reverends" }, { passages: [{ id: "p1", text: said, machine_read: true }] }]) assert.ok(recordCleared(rec("r-0001", more), idx([rec("r-0001"), rec("r-0003"), hid])), JSON.stringify(more));
  });

  it("a private field, never published, doesn't stop the record, and no fingerprint is made of it", () => {
    const r = rec("r-0001", { fields: { paid: "r-0002" } }), secret = new Set(["paid"]);
    assert.ok(recordCleared(r, noteIndex(committedHidden([r, hid], { secret }))));
    assert.equal(wordsPrint("record", r, secret), wordsPrint("record", { ...r, fields: { paid: "something else" } }, secret));
  });

  it("an override made for the notes doesn't clear the words; one made for both does, until either is edited", () => {
    const notes = [{ date: "2026-12-28", note: said }], i = idx([rec("r-0001"), hid]);
    const r = rec("r-0001", { notes, caption: said }), by = (p: string, x = r) => ({ ...x, note_override: { notes: p, at: "2026-12-28" } });
    assert.ok(!recordCleared(by(notesPrint(notes)), i));
    assert.ok(recordCleared(by(wordsPrint("record", r)), i));
    assert.ok(!recordCleared(by(wordsPrint("record", r), { ...r, caption: `${said} And more.` }), i));
    assert.ok(!recordCleared(by(wordsPrint("record", r), { ...r, notes: [{ date: "2026-12-28", note: `${said} And more.` }] }), i));
    assert.ok(recordCleared(by(notesPrint(notes), rec("r-0001", { notes })), i), "one made before this still holds for the notes");
  });

  it("attack: a record that names one held back is held back too, all the way along; an override ends it", () => {
    const n = (id: string, to: string, more: Row = {}) => rec(id, { notes: [{ date: "2026-12-28", note: `See ${to}.` }], ...more });
    const rows = [n("r-0005", "r-0004"), rec("r-0004", { caption: "Beside r-0003." }), n("r-0003", "r-0002"), hid, n("r-0006", "r-0007"), rec("r-0007")];
    assert.deepEqual([...heldBack(rows, idx(rows)).held].sort(), ["r-0003", "r-0004", "r-0005"]);
    // Shown means published (the Chief's ruling, 2026-12-28), so a hand-written page can't name one held back either.
    const page = (id: string) => { const t = `<p>See ${id} here.</p>`; return scanFile("a.html", t.length, () => new TextEncoder().encode(t), heldBack(rows, idx(rows)).idx); };
    for (const id of ["r-0002", "r-0005", "r 00 04"]) assert.equal(page(id), "mentions", id);
    assert.equal(page("r-0007"), "clean");
    const three = rows[2], ok = rows.map((r) => (r === three ? { ...r, note_override: { notes: notesPrint(three.notes), at: "2026-12-28" } } : r));
    assert.deepEqual([...heldBack(ok, idx(ok)).held], []);
  });
});

describe("the same on every surface", () => {
  const away = { "x-test-away": "1" };
  let dir: string, b: Box, o: ReturnType<typeof client>;
  const at = (id: string) => join(dir, `src/model/records/${id}.json`);
  const write = (r: Row) => writeFileSync(at(String(r.id)), JSON.stringify(r, null, 2) + "\n");
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
  before(async () => {
    dir = freshMuseum("words-id");
    for (const r of [rec("r-0001"), hid, rec("r-0003"), rec("r-0004", { title: "Quombat's neighbour", notes: [{ date: "2026-12-28", note: "Hangs beside r-0003." }] })]) write(r);
    const f = join(dir, "meta/sequences.json"), seq = JSON.parse(readFileSync(f, "utf8"));
    writeFileSync(f, JSON.stringify({ ...seq, record: { ...seq.record, next: 5 } }, null, 2) + "\n");
    git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-qm", "fixture");
    b = await box(dir, tmp("words-id-state"), { thisComputer: (req) => req.headers["x-test-away"] !== "1" }); o = client(b.url);
    assert.equal((await o.req("setup", { code: b.setupCode, passcode: "owner passcode ok", name: "Owner" })).status, 200);
    assert.equal((await o.req("vault-init", { passcode: "owner passcode ok" })).status, 200);
    assert.equal((await o.req("tier-set", { tier: "family", passcode: "family passcode ok" })).status, 200);
  });
  after(() => b?.server.close());
  const built = () => { const x = run(dir, "scripts/build-public.ts"); assert.equal(x.code, 0, x.out); return readFileSync(join(dir, "public/data/museum.json"), "utf8"); };

  it("attack: neither the family nor the owner's phone is given the record; the owner's desk keeps it", async () => {
    const fam = client(b.url);
    assert.equal((await fam.req("login", { passcode: "family passcode ok", name: "F" })).status, 200);
    for (const [what, more] of ways) {
      write(rec("r-0003", { title: "Zimmerplatt", ...more }));
      for (const [who, st] of [["family", await fam.req("state")], ["phone", await o.req("state", undefined, away)]] as const) {
        const t = JSON.stringify(st.body);
        assert.equal(st.status, 200); assert.ok(t.includes("Shown 0001"), "control");
        assert.ok(!/Zimmerplatt|rest of this story|Hangs beside/.test(t), `${who}: ${what}`);
      }
      assert.ok(JSON.stringify((await o.req("state")).body).includes("rest of this story"));
    }
    write(rec("r-0003"));
  });

  it("attack: the desk refuses the words, without naming what matched; the owner can publish them anyway", async () => {
    const save = (more: Row) => o.req("save", { collection: "records", data: { id: "r-0001", kind: "document", title: "Shown 0001", rights_holder: "unknown", caption: said }, ...more });
    const r = await save({});
    assert.equal(r.body.refusal, WORDS_REFUSAL, JSON.stringify(r.body));
    assert.ok(!JSON.stringify(r.body).includes("r-0002"));
    const yes = await save({ noteOverride: true });
    assert.equal(yes.body.ok, true, JSON.stringify(yes.body));
    assert.ok(built().includes(said));
    write(rec("r-0001"));
  });

  it("attack: the site leaves the record out, and the one that names it", () => {
    for (const [what, more] of ways) {
      write(rec("r-0003", more));
      const s = built();
      assert.ok(!s.includes("r-0002") && !s.includes('"r-0003"') && !s.includes("r-0004"), what);
      assert.ok(s.includes('"r-0001"'), "control");
    }
    write(rec("r-0003"));
    assert.ok(built().includes("Hangs beside r-0003."), "control");
  });

  it("attack: a push is refused, naming the record to look at and not what matched", () => {
    const pushed = () => { git("add", "-A"); git("commit", "-qm", "x", "--allow-empty"); return pushBreaches(dir, git("rev-parse", "HEAD").toString().trim(), undefined, tmp("words-push")); };
    for (const [what, more] of ways) {
      write(rec("r-0003", more));
      const found = pushed();
      assert.ok(found.some((x) => x.kind === "record" && x.id === "r-0003" && x.words), what);
      const says = describeBreaches(found);
      assert.ok(says.includes("the title, text or public details of r-0003") && !says.includes("r-0002"), says);
    }
    write(rec("r-0003"));
    assert.deepEqual(pushed(), [], "control");
  });

  it("attack: the shareable copy leaves it out, and what the one that names it says", () => {
    for (const [what, more] of ways) {
      write(rec("r-0003", more));
      const into = tmp("words-copy"), tar = shareableArchive(dir, (to) => { execFileSync("cp", ["-r", ...["src", "meta", "packs", "scripts", "public"].map((x) => join(dir, x)), to]); }, unlockOwner(dir, "owner passcode ok"));
      writeFileSync(join(into, "c.tgz"), tar);
      mkdirSync(join(into, "x")); execFileSync("tar", ["-xzf", join(into, "c.tgz"), "-C", join(into, "x")]);
      const recs = readdirSync(join(into, "x"), { recursive: true, encoding: "utf8" }).filter((f) => /src\/model\/.*\.json$/.test(f)).map((f) => readFileSync(join(into, "x", f), "utf8")).join("\n");
      assert.ok(recs.includes("Shown 0001"), "control");
      assert.ok(!/r-0002|Hangs beside|Velloran|Shown 0003/.test(recs), what);
    }
    write(rec("r-0003"));
  });
});
