/**
 * Whatever the site publishes, a record ID that isn't a shown record's isn't in it (Chief's V2 of #134). No list of fields here either: the ID
 * is put in every value of every row in turn, under every name, and in fields nobody has thought of. Data: SYNTHETIC.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import { box, client, type Box } from "./admin/box.ts";
import { describeBreaches } from "../src/notegate.ts";
import { committedHidden, noteIndex, scanFile, wordsCleared, wordsPrint } from "../src/notescan.ts";
import { pushBreaches } from "../src/pushcheck.ts";
import { unlockOwner } from "../src/vault.ts";
import { shareableArchive } from "../src/serve/shareable.ts";
import { freshMuseum, run, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
type Row = Record<string, unknown>;
const D = "2026-12-28", MARK = "Zimmerplatt";
const v = { kind: "document", rights_holder: "unknown", held: true, status: "verified", credit: "" };
const rec = (id: string, more: Row = {}): Row => ({ ...v, id, title: `Shown ${id.slice(2)}`, passages: [{ id: "p1", text: "Marta Quell kept it." }], ...more });
const q1 = { span: "r-0001#p1", quote: "Marta" }, q3 = { span: "r-0003#p1", quote: "kept it" };
const P = { r3: "src/model/records/r-0003.json", entity: "src/model/entities/marta.json", question: "src/model/questions/who-kept-it.json", pair: "src/model/both-stand/pair-one.json", evidence: "src/model/evidence.json", links: "src/model/links.json" };
/** One of everything a visitor can read, each with all it may hold and something it may not. */
const rows: Record<string, unknown> = {
  "src/model/records/r-0001.json": rec("r-0001", { note_override: undefined }),
  "src/model/records/r-0002.json": rec("r-0002", { title: "The Velloran Ledger", passages: [{ id: "p1", text: "Sealed away." }], visibility: "private" }),
  [P.r3]: rec("r-0003", { caption: "A ledger", alt: "A book", tags: ["book"], description: "Bound", found_in: "r-0001", follows: "p1", media: ["media/uploads/r-0003.jpg", "media/uploads/r-0003-2.jpg"], source: { url: "https://example.org/a", file: "scan.jpg", file_url: "https://example.org/a.jpg" }, capture_provenance: { camera: "Kodak" }, notes: [{ date: D, note: "Rebound once." }], anything: { deep: [{ er: "x" }] } }),
  [P.entity]: { id: "0a1b2c3d", slug: "marta", kind: "person", label: "Marta Quell", aliases: [{ name: "Marta", sources: ["r-0001"] }], anchors: ["r-0001", "r-0003"], description: "A keeper", notes: [{ date: D, note: "Kept books." }] },
  [P.question]: { id: "who-kept-it", title: "Who kept it?", what_we_know: "x", what_we_dont: "x", what_might_answer_it: "x", evidence_needed: "x", last_known_source: ["r-0001"], entities: ["0a1b2c3d"], evidence: ["ev-001"], answer: "Marta", status: "open", curator: "t", date: D },
  [P.pair]: { id: "pair-one", title: "Two claims", claim_a: q1, claim_b: q3, status: "settled", resolution: "evidence", resolution_cites: [q1], settled_note: "By the book.", opened_by: "t", opened_on: D, released: true },
  [P.evidence]: [{ id: "ev-001", record: "r-0001", type: "supports", claim: q3, note: "Same hand.", curator: "t", date: D }],
  [P.links]: [{ id: "ln-001", from: "r-0001", to: "r-0003", basis: "shared name", cites: [q1, q3], note: "Side by side", curator: "t", date: D }],
};
const at = (x: unknown, path: (string | number)[]) => path.reduce((o, k) => (o as Row)[k as string], x);
/** Where each value is, and each place a new one could go. */
function places(x: unknown, path: (string | number)[] = []): (string | number)[][] {
  if (typeof x === "string") return [path];
  if (!x || typeof x !== "object") return [];
  const inside = Object.keys(x).flatMap((k) => places((x as Row)[k], [...path, Array.isArray(x) ? Number(k) : k]));
  return Array.isArray(x) ? inside : [...inside, [...path, "never_heard_of"], [...path, "from_proposal"], [...path, "private"], [...path, `${MARK} r-0002`]];
}
/** What each surface does with some places isn't the ID's doing: a record's own ID, and what decides who sees a row. */
const FIXED = /^(?:id|visibility|status|released|note_override)$/;

describe("everything the site publishes", () => {
  let dir: string, b: Box, o: ReturnType<typeof client>, fam: ReturnType<typeof client>;
  let publicSlice: (base: URL) => unknown;
  const put = (rel: string, x: unknown) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), JSON.stringify(x, null, 2) + "\n"); };
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, encoding: "utf8", stdio: "pipe" });
  const slice = () => JSON.stringify(publicSlice(pathToFileURL(dir + "/")));
  const pushed = () => { git("add", "-A"); git("commit", "-qm", "x", "--allow-empty"); return pushBreaches(dir, git("rev-parse", "HEAD").trim(), undefined, tmp("public-words-push")); };
  before(async () => {
    dir = freshMuseum("public-words");
    for (const [rel, x] of Object.entries(rows)) put(rel, x);
    for (const f of ["r-0003.jpg", "r-0003-2.jpg"]) { mkdirSync(join(dir, "media/uploads"), { recursive: true }); writeFileSync(join(dir, "media/uploads", f), "x"); }
    const seq = JSON.parse(readFileSync(join(dir, "meta/sequences.json"), "utf8"));
    put("meta/sequences.json", { ...seq, record: { ...seq.record, next: 401 } });
    put("meta/tombstones.json", [{ id: "r-0400", date: D, reason: "x" }]);
    git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-qm", "fixture");
    ({ publicSlice } = await import(pathToFileURL(join(dir, "scripts/lib/public.ts")).href));
    b = await box(dir, tmp("public-words-state"), { thisComputer: (req) => req.headers["x-test-away"] !== "1" }); o = client(b.url); fam = client(b.url);
    assert.equal((await o.req("setup", { code: b.setupCode, passcode: "owner passcode ok", name: "Owner" })).status, 200);
    assert.equal((await o.req("vault-init", { passcode: "owner passcode ok" })).status, 200);
    assert.equal((await o.req("tier-set", { tier: "family", passcode: "family passcode ok" })).status, 200);
    assert.equal((await fam.req("login", { passcode: "family passcode ok", name: "F" })).status, 200);
  });
  after(() => b?.server.close());
  const files = [...Object.keys(rows).filter((k) => !k.includes("r-0002")), "src/model/museum.json"];
  const original = (rel: string) => rows[rel] ?? JSON.parse(git("show", `HEAD:${rel}`));
  /** Each value of each row, with the ID put in it, one at a time. */
  function* spoiled(say: string): Generator<[string, string, (string | number)[]]> {
    for (const rel of files) {
      const was = original(rel);
      for (const path of places(was)) {
        const key = String(path.at(-1));
        if (FIXED.test(key)) continue;
        const now = JSON.parse(JSON.stringify(was));
        (at(now, path.slice(0, -1)) as Row)[key] = key.startsWith(MARK) ? "x" : say;
        put(rel, now);
        yield [`${rel} ${path.join(".")}`, rel, path];
      }
      put(rel, was);
    }
  }

  it("control: as they stand, all of them are published, and a push is clear", () => {
    const s = slice();
    for (const x of ["r-0003-2.jpg", "Kodak", "scan.jpg", "Bound", "A keeper", "Side by side", "Same hand.", "Two claims", "Who kept it?", '"answer":"Marta"', '"found_in":"r-0001"', '"follows":"p1"', "Rebound once.", '"ev-001"']) assert.ok(s.includes(x), x);
    assert.deepEqual(pushed(), []);
  });

  it("attack: an ID that isn't a shown record's, in any value of any row or as the name of one, isn't published", () => {
    let n = 0;
    for (const id of ["r-0002", "r 04;00", "r-9999"]) for (const [what] of spoiled(`${MARK} see ${id} here`)) { n++; assert.ok(!slice().includes(MARK), `${what}: ${id}`); }
    assert.ok(n > 200, String(n));
  });

  it("control: everyday words in the same places are", () => {
    let kept = 0, all = 0;
    for (const [, , path] of spoiled(`${MARK} plain`)) if (!String(path.at(-1)).startsWith(MARK) && !/^(?:from_proposal|private)$/.test(String(path.at(-1)))) { all++; if (slice().includes(MARK)) kept++; }
    assert.ok(kept > all * 0.7, `${kept} of ${all}`);
  });

  it("attack: a push that would send one is refused, naming the row and not the ID", () => {
    const typed: [string, (string | number)[], string][] = [
      [P.r3, ["tags", 0], "public details of r-0003"], [P.r3, ["media", 1], "public details of r-0003"], [P.r3, ["description"], "public details of r-0003"], [P.r3, ["passages", 0, "id"], "public details of r-0003"],
      [P.entity, ["label"], "the entity marta"], [P.entity, ["aliases", 0, "name"], "the entity marta"], [P.entity, ["description"], "the entity marta"],
      [P.pair, ["title"], "details of pair-one"], [P.pair, ["claim_a", "quote"], "details of pair-one"], [P.pair, ["opened_by"], "details of pair-one"],
      [P.evidence, [0, "claim", "quote"], "the evidence link ev-001"], [P.links, [0, "note"], "the link ln-001"], [P.links, [0, "cites", 0, "quote"], "the link ln-001"], [P.question, ["answer"], "the question who-kept-it"], ["src/model/museum.json", ["title"], "the museum's own details"],
    ];
    for (const [rel, path, named] of typed) {
      const was = original(rel), now = JSON.parse(JSON.stringify(was));
      (at(now, path.slice(0, -1)) as Row)[path.at(-1) as string] = "See r-0400 here";
      put(rel, now);
      const says = describeBreaches(pushed());
      assert.ok(says.includes(named) && !says.includes("r-0400"), `${rel} ${path.join(".")}: ${says}`);
      put(rel, was);
    }
    assert.deepEqual(pushed(), [], "control");
  });

  it("attack: neither the family, the owner's phone nor the shareable copy is given one", async () => {
    // Every value is tried on the site above; here, one of each kind of row, together with the machine's own note of where a record came from.
    const say = `${MARK} see r-0002 here`, set = (rel: string, path: (string | number)[]) => { const x = JSON.parse(readFileSync(join(dir, rel), "utf8")); (at(x, path.slice(0, -1)) as Row)[path.at(-1) as string] = say; put(rel, x); };
    const where: [string, (string | number)[]][] = [[P.r3, ["source", "file"]], [P.r3, ["capture_provenance", "camera"]], [P.entity, ["label"]], [P.question, ["answer"]], [P.pair, ["title"]], [P.evidence, [0, "claim", "quote"]], [P.links, [0, "cites", 0, "quote"]], ["src/model/museum.json", ["description"]], [P.r3, ["tags", 0]]];
    for (const [rel, path] of where) {
      const was = original(rel);
      set(rel, path);
      for (const [who, st] of [["family", await fam.req("state")], ["phone", await o.req("state", undefined, { "x-test-away": "1" })]] as const) {
        const { check: _c, ...body } = st.body as Row;
        const t = JSON.stringify(body);
        assert.ok(st.status === 200 && t.includes("Shown 0001"), "control");
        assert.ok(!t.includes(MARK), `${who}: ${rel} ${path.join(".")}`);
      }
      const tar = shareableArchive(dir, (to) => { execFileSync("cp", ["-r", ...["src", "meta", "packs", "scripts", "public"].map((x) => join(dir, x)), to]); }, unlockOwner(dir, "owner passcode ok"));
      const into = tmp("public-words-copy"); writeFileSync(join(into, "c.tgz"), tar); mkdirSync(join(into, "x")); execFileSync("tar", ["-xzf", join(into, "c.tgz"), "-C", join(into, "x")]);
      const kept = readdirSync(join(into, "x"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".json")).map((f) => readFileSync(join(into, "x", f), "utf8")).join("\n");
      assert.ok(kept.includes("Shown 0001"), "control");
      assert.ok(!kept.includes(MARK), `copy: ${rel} ${path.join(".")}`);
      put(rel, was);
    }
  });

  /** The row itself, in a file that holds one or a list of them. */
  const rowAt: [string, (string | number)[]][] = [[P.r3, []], [P.entity, []], [P.question, []], [P.pair, []], [P.evidence, [0]], [P.links, [0]], ["src/model/museum.json", []]];
  const pointers: [string, (string | number)[]][] = [[P.r3, ["found_in"]], [P.entity, ["anchors", 1]], [P.entity, ["aliases", 0, "sources", 0]], [P.question, ["last_known_source", 0]], [P.evidence, [0, "record"]], [P.evidence, [0, "claim", "span"]], [P.links, [0, "from"]], [P.links, [0, "to"]], [P.links, [0, "cites", 0, "span"]], [P.pair, ["claim_a", "span"]], [P.pair, ["resolution_cites", 0, "span"]]];
  /** What each reader but the owner at the laptop is given. */
  const surfaces = async (): Promise<[string, string][]> => {
    const out: [string, string][] = [["site", slice()]];
    for (const [who, st] of [["family", await fam.req("state")], ["phone", await o.req("state", undefined, { "x-test-away": "1" })]] as const) { const { check: _c, ...body } = st.body as Row; out.push([who, JSON.stringify(body)]); }
    const tar = shareableArchive(dir, (to) => { execFileSync("cp", ["-r", ...["src", "meta", "packs", "scripts", "public"].map((x) => join(dir, x)), to]); }, unlockOwner(dir, "owner passcode ok"));
    const into = tmp("public-words-all"); writeFileSync(join(into, "c.tgz"), tar); mkdirSync(join(into, "x")); execFileSync("tar", ["-xzf", join(into, "c.tgz"), "-C", join(into, "x")]);
    out.push(["copy", readdirSync(join(into, "x"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".json")).map((f) => readFileSync(join(into, "x", f), "utf8")).join("\n")]);
    for (const [who, t] of out) assert.ok(t.includes("Shown 0001"), `control: ${who}`);
    return out;
  };
  const spoil = (rel: string, path: (string | number)[], x: unknown) => { const now = JSON.parse(JSON.stringify(original(rel))); (at(now, path.slice(0, -1)) as Row)[path.at(-1) as string] = x; put(rel, now); };

  it("attack: where a row came from in the queue, on any kind of row, reaches no one with such an ID in it, and a push says so", async () => {
    for (const [rel, path] of rowAt) for (const say of [`${MARK} see r-0002`, "r-0400"]) {
      spoil(rel, [...path, "from_proposal"], say);
      for (const [who, t] of await surfaces()) assert.ok(!t.includes(say), `${who}: ${rel}`);
      assert.equal(pushed().length, 1, rel);
      spoil(rel, [...path, "from_proposal"], "c-0002");
      assert.deepEqual(pushed(), [], "control: a proposal's own ID");
      assert.ok(!slice().includes("c-0002"));
      put(rel, original(rel));
    }
  });

  it("attack: what is kept `private` on a row of any kind reaches no one", async () => {
    for (const [rel, path] of rowAt) {
      spoil(rel, [...path, "private"], { value: MARK });
      for (const [who, t] of await surfaces()) assert.ok(!t.includes(MARK), `${who}: ${rel}`);
      put(rel, original(rel));
    }
  });

  it("attack: nor what is written after the # of a record another points at", async () => {
    for (const [rel, path] of pointers) for (const say of [`r-0001#${MARK} r-0002`, `r-0001#p1#${MARK} r-0400`, `${MARK} r-0002`]) {
      spoil(rel, path, say);
      for (const [who, t] of await surfaces()) assert.ok(!t.includes(MARK), `${who}: ${rel} ${path.join(".")} ${say}`);
      assert.ok(pushed().length, `push: ${rel} ${path.join(".")} ${say}`);
      put(rel, original(rel));
    }
    assert.deepEqual(pushed(), [], "control");
  });

  it("attack: a pointer to a record kept back, retired or never given names it to no one", async () => {
    for (const [rel, path] of pointers) for (const id of ["r-0002", "r-0400", "r-9999"]) {
      spoil(rel, path, path.includes("span") ? `${id}#p1` : id);
      for (const [who, t] of await surfaces()) assert.ok(!t.includes(id), `${who}: ${rel} ${path.join(".")} ${id}`);
      put(rel, original(rel));
    }
  });

  it("attack: nor an ID spelled as an address spells it", () => {
    const idx = noteIndex(committedHidden([rec("r-0001"), rec("r-0002", { visibility: "private" })], { gone: ["r-0400"] }));
    for (const w of ["r%2D0002", "r%2d0400", "%72-0002", "r%252D0002", "r%E2%80%930400", "https://example.org/r%2D0002.jpg", "%zz r%2D0002 %ff", "r%0002", "r-%04%00"]) {
      assert.ok(!wordsCleared("record", rec("r-0001", { caption: w }), idx), w);
      const page = new TextEncoder().encode(`<a href="${w}">x</a>`);
      assert.equal(scanFile("a.html", page.length, () => page, idx), "mentions", w);
    }
    for (const w of ["r%2D0001", "100% r-0001", "50%20off", "%"]) assert.ok(wordsCleared("record", rec("r-0001", { caption: w }), idx), w);
  });

  it("a record keeps its place when only the machine's note of where it came from names one", () => {
    const now = JSON.parse(JSON.stringify(rows[P.r3])) as Row;
    now.source = { url: "https://example.org/a", file: "copy of r-0002.jpg" };
    put(P.r3, now);
    const r = (JSON.parse(slice()) as { records: Row[] }).records.find((x) => x.id === "r-0003")!;
    assert.deepEqual(r.source, { url: "https://example.org/a" });
    put(P.r3, rows[P.r3]);
  });

  it("the owner can publish a row anyway, for exactly these words", () => {
    const pair = { ...(rows[P.pair] as Row), title: "Model r-101" }, idx = noteIndex(committedHidden([rec("r-0001"), rec("r-0003")]));
    assert.ok(!wordsCleared("bothstand", pair, idx));
    const o2 = { ...pair, note_override: { notes: wordsPrint("bothstand", pair), at: D } };
    assert.ok(wordsCleared("bothstand", o2, idx) && !wordsCleared("bothstand", { ...o2, opened_by: "r-102" }, idx));
    put(P.pair, o2);
    const s = slice();
    assert.ok(s.includes("Model r-101") && !s.includes("note_override"));
    put(P.pair, rows[P.pair]);
  });

  it("attack: the desk refuses such a name for an entity, without naming the ID; the owner at the laptop can publish it anyway", async () => {
    const quell = rec("r-0001", { passages: [{ id: "p1", text: "Marta Quell kept it. The r-0400 flew." }] });
    put("src/model/records/r-0001.json", { ...quell, note_override: { notes: wordsPrint("record", quell), at: D } });
    put(P.r3, { ...(rows[P.r3] as Row), source: undefined });
    git("add", "-A"); git("commit", "-qm", "x", "--allow-empty");
    const save = (more: Row, h?: Record<string, string>) => o.req("save", { collection: "entities", data: { slug: "flyer", kind: "organization", label: "The r-0400", anchors: ["r-0001"] }, ...more }, h);
    const no = await save({});
    assert.match(String(no.body.refusal), /^This entity's name or details mention something kept private, or a record that isn't shown/, JSON.stringify(no.body));
    assert.ok(!JSON.stringify(no.body).includes("r-0400"));
    const yes = await save({ noteOverride: true });
    assert.equal(yes.body.ok, true, JSON.stringify(yes.body));
    assert.ok(slice().includes('"label":"The r-0400"'));
    put(P.r3, rows[P.r3]);
  });

  it("attack: a held file named for a retired record isn't copied out, nor is a page at such an address", () => {
    writeFileSync(join(dir, "media/uploads/copy-of-r-0400.jpg"), "x"); writeFileSync(join(dir, "media/uploads/plain.jpg"), "x");
    const x = run(dir, "scripts/build-public.ts");
    assert.equal(x.code, 0, x.out);
    const out = (f: string) => existsSync(join(dir, "public/images/uploads", f));
    assert.ok(out("plain.jpg") && out("r-0003-2.jpg") && !out("copy-of-r-0400.jpg"));
    writeFileSync(join(dir, "public/r-0400.html"), "<p>Plain</p>");
    assert.notEqual(run(dir, "scripts/build-public.ts").code, 0);
  });
});
