/**
 * The Queue by name (Shuck's ruling, 2026-12-19): one decision per name, nothing decided for the owner, undo exact.
 * Fixtures are synthetic. They stand for the shape of the real queue, not for it.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const queuePath = "../desk/queue-groups.js"; // a browser script that attaches to globalThis when imported here
await import(queuePath);
const Q = (globalThis as any).MWQueue;

const q = (id: string, text: string, span: string, kind = "person") => ({ id, kind: "name", status: "proposed", proposed_text: text, entity_kind: kind, span: { record: "r-1", text: span }, reason: "" });

describe("grouping names (the logic the desk uses)", () => {
  const crowd = [
    ...Array.from({ length: 30 }, (_, i) => q(`f${i}`, "Frank", `Frank said ${i}`)),
    ...Array.from({ length: 8 }, (_, i) => q(`F${i}`, "FRANK", `FRANK said ${i}`)),
    ...Array.from({ length: 4 }, (_, i) => q(`d${i}`, "Frank.", `Frank. went ${i}`)),
    q("jr", "Frank Jr", "Frank Jr came"),
    q("b1", "Beattie", "Mr Beattie"),
    q("m1", "Martinez", "the Martinez aircraft crew flight"),
    q("m2", "Martinez", "in the town of Martinez, California"),
    q("m3", "Martinez", "Martinez"),
    q("s1", "Sam", "Sam Calicura and Sam Rodia"),
    q("s2", "Sam", "Sam Beattie said"),
    q("sr", "Sabato Rodia", "Sabato Rodia built"),
    q("r1", "Rodia", "Rodia"),
  ];
  const groups = Q.groupNames(crowd);
  const find = (label: string) => groups.find((g: any) => g.label === label);

  it("puts Frank, FRANK and Frank. in one group of 42, and keeps Frank Jr apart and flagged", () => {
    const frank = find("Frank");
    assert.equal(frank.members.length, 42);
    assert.equal(frank.variants.length, 3);
    assert.ok(!frank.members.some((m: any) => m.id === "jr"), "Frank Jr is not folded in");
    const jr = find("Frank Jr");
    assert.ok(jr, "Frank Jr stands on its own");
    assert.ok([...frank.flags, ...jr.flags].some((f: any) => /Jr/.test(f.why + f.other)), "and the two are flagged as near names");
  });

  it("splits Martinez into the place and the aircraft, each mention with its reason, and leaves the unclear one unsure", () => {
    const m = find("Martinez");
    const parts = Q.splitByMeaning(m, {});
    const by = Object.fromEntries(parts.map((p: any) => [p.meaning, p]));
    assert.equal(by.place.mentions.length, 1);
    assert.equal(by.aircraft.mentions.length, 1);
    assert.equal(by.unsure.mentions.length, 1);
    assert.ok(by.place.mentions[0].why && by.aircraft.mentions[0].why, "every sorted mention says why");
  });

  it("a mention the owner moves goes where the owner says, and says so", () => {
    const m = find("Martinez");
    const parts = Q.splitByMeaning(m, { m3: "aircraft" });
    const air = parts.find((p: any) => p.meaning === "aircraft");
    assert.ok(air.mentions.some((x: any) => x.q.id === "m3" && /moved by you/.test(x.why)));
  });

  it("flags Sam as possibly more than one man, and Rodia against Sabato Rodia", () => {
    assert.ok(find("Sam").flags.length >= 1, "Sam is flagged");
    assert.ok([...find("Rodia").flags, ...find("Sabato Rodia").flags].length >= 1, "Rodia and Sabato Rodia are flagged, not folded");
  });

  it("finds “Beattie” when searching “Beatie”, and nothing for a word that isn't there", () => {
    assert.equal(Q.matches(find("Beattie"), "Beatie"), true);
    assert.equal(Q.matches(find("Beattie"), "zzzzqq"), false);
  });

  it("says why a headline or a fragment probably isn't a name", () => {
    assert.ok(Q.notNameReasons("The mayor was seen in the town,").length >= 1);
    assert.equal(Q.notNameReasons("Frank").length, 0);
  });

  it("counts honestly: waiting, different spellings, repeats", () => {
    const s = Q.summary(crowd);
    assert.equal(s.waiting, crowd.length);
    assert.ok(s.repeats > 0 && s.repeatPercent > 0 && s.repeatPercent < 100);
  });
});

describe("keeping a name once, and putting a batch back exactly", () => {
  let dir: string;
  let b: Box;
  let owner: ReturnType<typeof client>;
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe", encoding: "utf8" }).trim();
  const write = (path: string, data: unknown) => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
  };
  const tree = () => git("rev-parse", "HEAD^{tree}");

  before(async () => {
    dir = freshMuseum("queue-groups");
    const source = (h: string) => ({ url: "https://example.org/post", extracted_at: "2026-10-04T12:00:00Z", input_hash: h, tool: "mw 0.1.0" });
    write("src/model/records/r-0001.json", {
      id: "r-0001", kind: "document", title: "A post", credit: "", rights_holder: "unknown", held: true, status: "unverified",
      passages: [{ id: "p1", text: "Frank met Ada in London." }, { id: "p2", text: "Then FRANK waved." }, { id: "p3", text: "Frank again, later." }], media: [], source: source("sha256:a"), notes: [],
    });
    const c = (n: number, text: string, p: string) => ({ id: `c-000${n}`, kind: "name", target: `r-0001#${p}`, proposed_text: text, entity_kind: "person", reason: "Noticed.", proposed_by: "mw", date: "2026-10-04", status: "proposed" });
    write("src/data/corrections/c-0001.json", c(1, "Frank", "p1"));
    write("src/data/corrections/c-0002.json", c(2, "FRANK", "p2"));
    write("src/data/corrections/c-0003.json", c(3, "Frank", "p3")); 
    write("meta/sequences.json", { record: { prefix: "r-", width: 4, next: 2 }, correction: { prefix: "c-", width: 4, next: 4 }, claims: { "sha256:a": "r-0001" } });
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "seed");
    b = await box(dir, tmp("queue-groups-state"));
    owner = client(b.url);
    assert.equal((await owner.req("setup", { code: b.setupCode, passcode: "owner passcode ok", name: "Owner" })).status, 200);
  });
  after(() => b?.server.close());

  it("refuses the whole group, and writes nothing, when one of its mentions isn't in the queue", async () => {
    const head = git("rev-parse", "HEAD");
    const r = await owner.req("keep-group", { ids: ["c-0001", "c-0002", "c-9999"], as: { mode: "new", label: "Frank", kind: "person" } });
    assert.notEqual(r.status, 200, JSON.stringify(r.body));
    assert.equal(git("rev-parse", "HEAD"), head, "no commit");
    assert.equal(git("status", "--porcelain"), "", "nothing left on disk");
  });

  it("keeps two spellings as one entity, one commit; the other spelling becomes an alias, and the record is its anchor", async () => {
    const before = git("rev-parse", "HEAD");
    const r = await owner.req("keep-group", { ids: ["c-0001", "c-0002"], as: { mode: "new", label: "Frank", kind: "person" } });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    assert.equal(git("rev-list", "--count", `${before}..HEAD`), "1", "one commit");
    const files = readdirSync(join(dir, "src/model/entities")).filter((f) => f.endsWith(".json"));
    assert.equal(files.length, 1, "one entity");
    const e = JSON.parse(readFileSync(join(dir, "src/model/entities", files[0]), "utf8"));
    assert.equal(e.label, "Frank");
    assert.deepEqual(e.anchors, ["r-0001"]);
    assert.ok(JSON.stringify(e.aliases).includes("FRANK"));
    for (const id of ["c-0001", "c-0002"]) assert.equal(JSON.parse(readFileSync(join(dir, `src/data/corrections/${id}.json`), "utf8")).status, "accepted");
    assert.equal(JSON.parse(readFileSync(join(dir, "src/data/corrections/c-0003.json"), "utf8")).status, "proposed", "the one not in the batch is untouched");
  });

  it("undo puts the museum back exactly: the same tree as before the batch", async () => {
    const log = git("log", "--format=%H", "-2").split("\n");
    const [decided, before] = log;
    assert.ok(before, "there is a commit before the batch");
    assert.notEqual(decided, before);
    const treeBefore = git("rev-parse", `${before}^{tree}`);
    const r = await owner.req("queue-undo", { before });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    assert.equal(tree(), treeBefore, "exactly the earlier tree");
    assert.equal(git("status", "--porcelain"), "");
    assert.equal(readdirSync(join(dir, "src/model")).includes("entities") ? readdirSync(join(dir, "src/model/entities")).filter((f) => f.endsWith(".json")).length : 0, 0, "the entity is gone");
    assert.equal(JSON.parse(readFileSync(join(dir, "src/data/corrections/c-0001.json"), "utf8")).status, "proposed");
  });

  it("undo refuses a point that isn't a commit in this museum's history, and anything that isn't a plain hash", async () => {
    const head = git("rev-parse", "HEAD");
    for (const bad of ["not-a-sha", "--hard", "HEAD~1; rm -rf", "0000000000000000000000000000000000000000"]) {
      const r = await owner.req("queue-undo", { before: bad });
      assert.notEqual(r.status, 200, bad);
    }
    assert.equal(git("rev-parse", "HEAD"), head);
  });

  it("undo refuses to touch anything that isn't a decision: a change to the tools in between", async () => {
    const before = git("rev-parse", "HEAD");
    mkdirSync(join(dir, "scripts"), { recursive: true });
    writeFileSync(join(dir, "scripts/x.ts"), "// not a decision\n");
    git("add", "-A");
    git("commit", "-qm", "tools");
    const head = git("rev-parse", "HEAD");
    const r = await owner.req("queue-undo", { before });
    assert.notEqual(r.status, 200, JSON.stringify(r.body));
    assert.equal(git("rev-parse", "HEAD"), head, "nothing was reverted");
  });
});

describe("the two-men flag when the name is in capitals (overseer gate recheck L15)", () => {
  it("flags SAM followed by two different surnames just as it does Sam", () => {
    const g = Q.groupNames([q("a", "SAM", "SAM CALICURA signed it"), q("b", "SAM", "SAM RODIA wrote back"), q("c", "SAM", "then said")]);
    assert.ok(g.find((x: any) => x.label.toUpperCase() === "SAM").flags.length >= 1);
  });

  it("keeps a 1969 football man and a 1939 aviator under one name apart (the Sam queue conflated them)", async () => {
    await import(queuePath);
    const Q = (globalThis as any).MWQueue;
    const p = (id: string, text: string) => ({ id, kind: "name", proposed_text: "Sam", span: { text, record: `r-${id}` } });
    const g = Q.groupNames([p("a", "Sam, quarterback, led the varsity to the 1969 title"), p("b", "Sam, pilot, flew the squadron in 1939"), p("c", "Sam was there")])[0];
    const by = Object.fromEntries(g.parts.map((x: any) => [x.meaning, x]));
    assert.equal(by.sport.mentions[0].q.id, "a");
    assert.equal(by.aircraft.mentions[0].q.id, "b");
    assert.match(by.sport.mentions[0].why, /1969/);
    assert.equal(by.unsure.mentions[0].q.id, "c", "an undated, cueless mention is not guessed");
  });

  it("with no cue words, passages decades apart still split by era, each saying why", async () => {
    await import(queuePath);
    const Q = (globalThis as any).MWQueue;
    const p = (id: string, text: string) => ({ id, kind: "name", proposed_text: "Sam", span: { text, record: `r-${id}` } });
    const g = Q.groupNames([p("a", "Sam wrote in 1969"), p("b", "Sam married in 1939"), p("c", "Sam in 1941"), p("d", "no date")])[0];
    assert.deepEqual(g.parts.map((x: any) => [x.meaning, x.mentions.length]), [["the 1930s–1940s", 2], ["the 1960s", 1], ["unsure", 1]]);
    const one = Q.groupNames([p("a", "Sam in 1939"), p("b", "Sam in 1941")])[0];
    assert.equal(one.parts.length, 1, "close dates stay together");
  });

  it("duplicate detection: a bare title, or one title on two different photographs, is not a duplicate (the false positives)", async () => {
    await import(queuePath);
    const Q = (globalThis as any).MWQueue;
    const r = (id: string, title: string, hashes: string[] = []) => ({ id, title, source: { bytes_hashes: hashes } });
    const t = Q.twinsOf([
      r("a", "Letter", []), r("b", "Letter", []),
      r("c", "IMG_0412"), r("d", "IMG_0412"),
      r("e", "Wedding portrait of the Calicura family", ["h1"]), r("f", "Wedding portrait of the Calicura family", ["h2"]),
      r("g", "Mill ledger, 1921"), r("h", "Mill ledger, 1921"),
      r("i", "Back of a card", ["h9"]), r("j", "Something else entirely", ["h9"]),
    ]);
    assert.deepEqual(Object.keys(t).sort(), ["g", "h", "i", "j"], JSON.stringify(t));
    assert.equal(Q.genericTitle("Photograph 3"), true);
    assert.equal(Q.genericTitle("Mill ledger, 1921"), false);
  });
});
