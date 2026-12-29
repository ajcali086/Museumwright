/** MW-OVS-048: a note naming any ID that isn't a shown record's is held back, so the answer never says which are private. Data: SYNTHETIC. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { after, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { committedHidden, noteIndex, overlaps, rowCleared, scanFile } from "../src/notescan.ts";
import { committedHiddenIn, museumIndex } from "../src/notegate.ts";
import { pushBreaches } from "../src/pushcheck.ts";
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

  // Chief's V2 of 5171ee6 (2026-12-28).
  it("attack: a number broken up by any punctuation or spacing, however long; one never given gets the same answer", () => {
    const signs = [" -- ", " \u2014\u2014 ", "    ", ";", "'", "|", " -  ", "\u2019", "\"", "*", "~", "+", "=", "(", ") (", "#", "\\", "\u2026", "\n\n\n\n", " . . . . . . ", "\u3000\u3000\u3000\u3000", "\u2122", " \u24e7 ", "\u0302", "\u0301-", "-".repeat(500)];
    for (const s of signs) for (const t of [`r${s}0002`, `r-00${s}02`, `r-0${s}002`, `r-0001${s}2`, `r${s}00${s}0${s}2`]) for (const x of [t, t.replace(/2$/, "3")]) assert.ok(overlaps(says(x), wide), JSON.stringify(x.slice(0, 40)));
    for (const t of ["r-0002a", "r-0002and", "r-00 02a", "0001r-0002", "r-0001r-0002", "r-0001r0002"]) for (const x of [t, t.replace("0002", "0003").replace("02a", "03a")]) assert.ok(overlaps(says(x), wide), x);
    const digits = [{ ...v, id: "r-1234abcd", title: "One" }, { ...v, id: "r-ab2r1234", title: "Two" }];
    for (const x of ["r-1234abcd", "r-ab2r1234", "r-1234abcd, r-ab2r1234"]) assert.ok(!overlaps(says(x), noteIndex(committedHidden(digits))), `${x} is a shown one`);
    const t0 = Date.now();
    for (const t of ["r".repeat(4e5), "r ".repeat(2e5), `r${"-".repeat(4e5)}`, `r-0${" 0".repeat(2e5)}`, `r-0001${"; 1912".repeat(6e4)}`, "r-1;".repeat(1e5)]) overlaps(t, wide);
    assert.ok(Date.now() - t0 < 15_000, "read in one pass, however long");
  });

  it("attack: on a hand-written page, a retired number and a random ID with long gaps", () => {
    const old = noteIndex(committedHidden(more, { gone: ["r-gegangen", "r-0400", "r-0001"] }));
    const page = (t: string) => scanFile("a.html", t.length, () => new TextEncoder().encode(t), old);
    for (const t of ["r-0400", "r 0400", "r -- 04;00", "rgegangen", "r-gega ---- ngen", "r\u21220400", "r\u03020400", "\u0159-0400", "r\u2122gegangen", "r-abcd      efgh"]) assert.equal(page(`<p>See ${t} here.</p>`), "mentions", t);
    for (const t of ["r-0401", "r-0001"]) assert.equal(page(`<p>See ${t} here.</p>`), "clean", t);
  });

  it("attack: a retired ID in anything the site publishes is held back by the build and stops a push", () => {
    const dir = freshMuseum("gone-id"), put = (rel: string, x: unknown) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), typeof x === "string" ? x : JSON.stringify(x, null, 2) + "\n"); };
    const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, encoding: "utf8", stdio: "pipe" });
    for (const [id, text] of [["r-0001", "Marta Quell was born in 1901."], ["r-0002", "Marta Quell was born in 1902."]]) put(`src/model/records/${id}.json`, { ...v, id, title: `A letter ${id.slice(-1)}`, passages: [{ id: "p1", text }] });
    put("meta/tombstones.json", [{ id: "r-gegangen", date: "2026-12-28", reason: "twice" }, { id: "r-0400", date: "2026-12-28", reason: "twice" }]);
    git("init", "-q", "-b", "main");
    const claim = (n: number) => ({ span: `r-000${n}#p1`, quote: `born in 190${n}`, says: `190${n}` });
    const rows: Record<string, (t: string) => void> = {
      record: (t) => put("src/model/records/r-0001.json", { ...v, id: "r-0001", title: "A letter 1", passages: [{ id: "p1", text: "Marta Quell was born in 1901." }], notes: [{ date: "2026-12-28", note: t }] }),
      entity: (t) => put("src/model/entities/marta-quell.json", { id: "0a1b2c3d", slug: "marta-quell", kind: "person", label: "Marta Quell", aliases: [], anchors: ["r-0001"], notes: [{ date: "2026-12-28", note: t }] }),
      bothstand: (t) => put("src/model/both-stand/bs-0001.json", { id: "bs-0001", title: "Two years", released: true, claim_a: claim(1), claim_b: claim(2), settled_note: t }),
      question: (t) => put("src/model/questions/q-0001.json", { id: "q-0001", title: "When?", what_we_know: t }),
      evidence: (t) => put("src/model/evidence.json", [{ id: "e-0001", record: "r-0001", claim: claim(2), note: t }]),
    };
    // The build itself, as a host runs it: the slice it writes, and the pages it finds.
    const slice = () => execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", `const { publicSlice } = await import(${JSON.stringify(pathToFileURL(join(dir, "scripts/lib/public.ts")).href)}); console.log(JSON.stringify(publicSlice(new URL(${JSON.stringify(pathToFileURL(`${dir}/`).href)}))))`], { encoding: "utf8" });
    const pushed = () => { git("add", "-A"); git("commit", "-qm", "x", "--allow-empty"); return pushBreaches(dir, git("rev-parse", "HEAD").trim(), undefined, tmp("gone-id-work")); };
    for (const [kind, write] of Object.entries(rows)) {
      write("An ordinary remark.");
      assert.ok(slice().includes("An ordinary remark."), `${kind}: control`);
      for (const x of ["rgegangen", "r gega ngen", "r-0400"]) {
        write(`See ${x} here.`);
        assert.ok(!slice().includes(`See ${x}`), `${kind}: ${x} is not in the site`);
        assert.ok(pushed().some((p) => p.kind === kind), `${kind}: ${x} stops the push`);
      }
      write("An ordinary remark.");
      assert.deepEqual(pushed(), [], `${kind}: control, a push`);
    }
    for (const x of ["rgegangen", "r-0400"]) {
      put("public/about.html", `<p>See ${x} here.</p>`);
      const built = run(dir, "scripts/build-public.ts");
      assert.notEqual(built.code, 0, `a page naming ${x} stops the build`);
      assert.match(built.out, /public\/about\.html/);
      assert.ok(pushed().some((p) => p.kind === "page"));
    }
    // As it was committed counts too: the list on disk may have lost it since.
    put("meta/tombstones.json", []);
    assert.ok(pushBreaches(dir, git("rev-parse", "HEAD").trim(), undefined, tmp("gone-id-work2")).some((p) => p.kind === "page"));
    // A list that can't be read never counts as an empty one.
    put("meta/tombstones.json", "{ not a list");
    assert.throws(() => slice());
    assert.throws(() => museumIndex(dir));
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
    for (const x of ["r-0001", "R 0001", "r-0001, 1912", "r-0001#p1", "r-7kq2m9xd", "r-0001 r-7kq2m9xd", "the reverends", "J. R. 1912", "R. Schwartz", "Mr 1912", "R 12", "car-1923", "c-section"]) assert.ok(!overlaps(says(x), idx), x);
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
