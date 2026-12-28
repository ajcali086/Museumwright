/** MW-OVS-048: a note naming any ID that isn't a shown record's is held back, so the answer never says which are private. Data: SYNTHETIC. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { committedHidden, noteIndex, overlaps, rowCleared, scanFile } from "../src/notescan.ts";
import { committedHiddenIn } from "../src/notegate.ts";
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

  // Chief's V2 of 8ff3784 (2026-12-28).
  const more = [...rows, { ...v, id: "r-abcd3fgh", title: "The Third Quombat", visibility: "private" }, { ...v, id: "r-00012", title: "The Twelfth Quombat", visibility: "private" }];
  const wide = noteIndex(committedHidden(more, { gone: ["r-gegangen", "r-0001"] }));

  it("attack: a random ID with no digit in it, broken up or run together", () => {
    for (const p of ["abcdefgh", "gegangen"]) {
      const [x, y] = [p.slice(0, 4), p.slice(4)];
      for (const t of [`r ${p}`, `r${p}`, `r.${p}`, `R ${p.toUpperCase()}`, `r-${x} ${y}`, `r-${x}-${y}`, `r\u200b${p}`, `r\n${p}`, `r. ${p}`, `r ${x} ${y}`, `r${x} ${y}`, `r${x}  ${y}`, `r - ${x} / ${y}`, `seer-${p}`, `r-${[...p].join(" ")}`, `r&nbsp;${p}`]) assert.ok(overlaps(says(t), wide), JSON.stringify(t));
    }
  });

  it("attack: a random ID with a digit in it, broken up with no dash", () => {
    for (const t of ["r abcd 3fgh", "r abcd3 fgh", "rabcd 3fgh", "r.abcd.3fgh", "R ABCD 3FGH", "r ab cd 3f gh"]) assert.ok(overlaps(says(t), wide), t);
    assert.equal(overlaps(says("r zyxw 3tsr"), wide), true, "one never given gets the same answer");
  });

  it("attack: a shown number with the rest of a longer one after it; one never given gets the same answer", () => {
    for (const t of ["r-0001 2", "r-0001-2", "r-0001.2", "r-0001,2", "r-0001/2", "r 0001 2", "r-0001, 2", "r-0001 - 2", "r. 0002", "r. 10002", "r 00 01 2", "r 0 0 0 1 2"]) for (const x of [t, t.replace(/2$/, "3")]) assert.ok(overlaps(says(x), wide), x);
  });

  it("attack: on a hand-written page, a private random ID run together or broken up", () => {
    const page = (t: string) => scanFile("a.html", t.length, () => new TextEncoder().encode(t), wide);
    for (const t of ["rabcdefgh", "r abcd efgh", "r-<b>abcd</b>efgh", "r abcd 3fgh", "r-0001 2"]) assert.equal(page(`<p>See ${t} here.</p>`), "mentions", t);
    assert.equal(page("<p>The reverends represent R Stephens; see r-0001.</p>"), "clean");
  });

  it("control: a shown record that once had a retired ID, and everyday words, pass", () => {
    for (const x of ["r-0001", "r-0001, 1912", "r-0001 1912", "r-0001 2nd page", "r-0001#p1", "they represent her", "we remembered", "a red garden", "she reached 25 then", "you're the best", "read 1850s"]) assert.ok(!overlaps(says(x), wide), x);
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
    for (const t of ["r 0002", "r-0001 2", "r-0001 3"]) assert.deepEqual((await o.req("note", { id: "r-0001", note: note.replace("r-0002", t) })).body, r.body, t);
    writeFileSync(join(dir, "meta/tombstones.json"), JSON.stringify([{ id: "r-gegangen", date: "2026-12-28", reason: "twice" }], null, 2) + "\n");
    assert.ok(overlaps(says("rgegangen"), noteIndex(committedHiddenIn(dir))), "a retired one is known from the museum's own list");
    const built = () => { const x = run(dir, "scripts/build-public.ts"); assert.equal(x.code, 0, x.out); return readFileSync(join(dir, "public/data/museum.json"), "utf8"); };
    write("r-0001", { notes: [{ date: "2026-12-28", note }] });
    assert.ok(!built().includes("r-0002"));
    write("r-abcdefgh", { visibility: "private" });
    for (const x of ["rabcdefgh", "r abcd efgh", "r-0001 2"]) { write("r-0001", { notes: [{ date: "2026-12-28", note: `See ${x} here.` }] }); assert.ok(!built().includes(x), x); }
    write("r-0001", { notes: [{ date: "2026-12-28", note }] });
    write("r-0002", {});
    assert.ok(built().includes(note));
  });
});
