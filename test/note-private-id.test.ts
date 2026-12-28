/** MW-OVS-048: a note naming any ID that isn't a shown record's is held back, so the answer never says which are private. Data: SYNTHETIC. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { committedHidden, noteIndex, overlaps, rowCleared, scanFile } from "../src/notescan.ts";
import { freshMuseum, run, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const v = { kind: "document", rights_holder: "unknown", held: true, status: "verified", credit: "" };
let b: Box | undefined;
after(() => b?.server.close());

describe("a record ID in free text", () => {
  const rows = [{ ...v, id: "r-0001", title: "A shown letter" }, { ...v, id: "r-7kq2m9xd", title: "Another one shown" }, { ...v, id: "r-0002", title: "The Velloran Ledger", visibility: "private" }, { ...v, id: "r-abcdefgh", title: "The Quombat Papers", visibility: "private" }];
  const idx = noteIndex(committedHidden(rows));
  const says = (id: string) => `The rest of this story is in ${id} here.`;

  it("attack: any spelling of any ID that isn't a shown record's, private or never given, is held back alike", () => {
    const spellings = [(p: string) => `r-${p}`, (p: string) => `R-${p.toUpperCase()}`, (p: string) => `r\u2011${p}`, (p: string) => `r\u200b-${p}`, (p: string) => `r_${p}`, (p: string) => `r&#45;${p}`, (p: string) => `(r-${p})`, (p: string) => `r-${p}#p1`, (p: string) => `r-0001 and r-${p}`];
    for (const say of spellings) for (const [kept, never] of [["0002", "0003"], ["abcdefgh", "zyxwvtsr"]]) for (const p of [kept, never]) assert.ok(overlaps(says(say(p)), idx), JSON.stringify(say(p)));
    for (const say of [(p: string) => `r ${p}`, (p: string) => `r${p}`, (p: string) => `r-${p.slice(0, 2)} ${p.slice(2)}`]) for (const p of ["0002", "0003"]) assert.ok(overlaps(says(say(p)), idx), JSON.stringify(say(p)));
    assert.ok(overlaps(says("r-00019"), idx), "a shown ID with more after it is another ID");
    // Whatever the spelling, a private one and one never given get the same answer.
    assert.equal(overlaps(says("r abcdefgh"), idx), overlaps(says("r zyxwvtsr"), idx));
  });

  it("control: a shown record's ID, initials, dates and ordinary words pass", () => {
    for (const x of ["r-0001", "R 0001", "r-0001, 1912", "r-0001#p1", "r-7kq2m9xd", "r-0001 r-7kq2m9xd", "the reverends", "J. R. 1912", "R. Schwartz", "Mr 1912", "R 12", "car-0002", "c-section"]) assert.ok(!overlaps(says(x), idx), x);
  });

  it("attack: a private record's ID on a hand-written page; the page's own code passes", () => {
    const page = (t: string) => scanFile("a.html", t.length, () => new TextEncoder().encode(t), idx);
    for (const x of ["r-0002", "R-0002", "r-abcdefgh"]) assert.equal(page(`<a href="/x?id=${x}">more</a>`), "mentions", x);
    assert.equal(page('<a href="/x?id=r-0001">more</a><script>x = r-100;</script>'), "clean");
  });

  it("a merge's own note, which no page is given, doesn't stop the merge; one with anything added does", () => {
    const note = "r-0002 merged into this record: the same thing twice (c-0001).";
    assert.ok(rowCleared("record", { ...rows[0], notes: [{ note }] }, idx));
    assert.ok(!rowCleared("record", { ...rows[0], notes: [{ note: `${note} See r-0002.` }] }, idx));
  });

  it("attack: a note at the desk is refused, and hand-written the build leaves it out; once the record is shown it may be named", async () => {
    const dir = freshMuseum("note-id"), at = (id: string) => join(dir, `src/model/records/${id}.json`);
    const write = (id: string, more: object) => writeFileSync(at(id), JSON.stringify({ ...v, id, title: id === "r-0001" ? "A shown letter" : "The Velloran Ledger", passages: [{ id: "p1", text: id === "r-0001" ? "Shown words." : "Kept words." }], ...more }, null, 2) + "\n");
    write("r-0001", {}); write("r-0002", { visibility: "private" });
    const seqAt = join(dir, "meta/sequences.json"), seq = JSON.parse(readFileSync(seqAt, "utf8"));
    writeFileSync(seqAt, JSON.stringify({ ...seq, record: { ...seq.record, next: 3 } }, null, 2) + "\n");
    const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-qm", "fixture");
    b = await box(dir, tmp("note-id-state"));
    const o = client(b.url);
    assert.equal((await o.req("setup", { code: b.setupCode, passcode: "owner passcode ok", name: "Owner" })).status, 200);
    const note = "The rest of this story is in r-0002.";
    const r = await o.req("note", { id: "r-0001", note });
    assert.notEqual(r.body.ok, true);
    assert.ok(!JSON.stringify(r.body).includes("r-0002"), "the refusal doesn't name it");
    assert.equal(r.body.refusal, "This note mentions something kept private, or a record that isn't shown, so this record can't be published yet. Edit the note, or keep this record private.");
    const never = await o.req("note", { id: "r-0001", note: note.replace("r-0002", "r-9999") });
    assert.deepEqual([never.status, never.body], [r.status, r.body], "one never given gets the same answer");
    const built = () => { const x = run(dir, "scripts/build-public.ts"); assert.equal(x.code, 0, x.out); return readFileSync(join(dir, "public/data/museum.json"), "utf8"); };
    write("r-0001", { notes: [{ date: "2026-12-28", note }] });
    assert.ok(!built().includes("r-0002"));
    write("r-0002", {});
    assert.ok(built().includes(note));
  });
});
