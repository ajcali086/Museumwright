/**
 * Both Stand v2, the security base. Each test names the leak it guards:
 * a pair public by default, a sealed side in the public output, history
 * published, a migration done silently, an older tool publishing what the new
 * rule hides.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, run, tmp } from "./helpers.ts";

process.env.MW_NOW = "2026-12-17T12:00:00Z";
const A = "The crew flew to Chemnitz on the second of April. Weather held.";
const B = "A crew by a wing at Dresden, April.";
const MARKER = "ZXQ-SEALED-NAME-4417";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const json = (p: string) => JSON.parse(readFileSync(p, "utf8"));
const base = { status: "standing", opened_by: "Andrew", opened_on: "2026-12-16" };
const claimA = { span: "r-0001#p1", quote: "Chemnitz" };
const claimB = { span: "r-0002#p1", quote: "Dresden" };

/** Every file under public/ as text, so a marker anywhere in the built output is found. */
function everything(dir: string): string {
  const out: string[] = [];
  const walk = (d: string) => {
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(json|html|js|txt|xml|md|css)$/.test(f)) out.push(`${p}\n${readFileSync(p, "utf8")}`);
    }
  };
  walk(join(dir, "public"));
  return out.join("\n");
}

function museum(name: string) {
  const dir = freshMuseum(name);
  write(dir, "src/model/records/r-0001.json", { id: "r-0001", kind: "document", title: "Log", held: true, status: "verified", passages: [{ id: "p1", text: A }] });
  write(dir, "src/model/records/r-0002.json", { id: "r-0002", kind: "document", title: "Note", held: true, status: "verified", passages: [{ id: "p1", text: B }] });
  return dir;
}

describe("Both Stand v2: the publishing rule", () => {
  let dir: string;
  before(() => {
    dir = museum("bs2-rule");
    write(dir, "src/model/both-stand/p1-private.json", { id: "p1-private", title: "P1 unreleased pair", claim_a: claimA, claim_b: claimB, ...base, released: false, history: [{ on: "2026-12-16", by: "Andrew", change: "opened", note: "HISTORYNOTE-9921" }] });
    write(dir, "src/model/both-stand/p2-released.json", { id: "p2-released", title: "P2 released pair", claim_a: claimA, claim_b: claimB, ...base, released: true, leaning: "a", history: [{ on: "2026-12-16", by: "Andrew", change: "released", note: "HISTORYNOTE-9921" }] });
    write(dir, "src/model/both-stand/p3-sealed.json", { id: "p3-sealed", title: `P3 ${MARKER}`, claim_a: claimA, claim_b: { span: "sealed:ref-8f3a2c1d" }, sealed_sides: ["b"], ...base, released: false });
    write(dir, "src/model/both-stand/p4-legacy.json", { id: "p4-legacy", title: "P4 legacy pair", claim_a: claimA, claim_b: claimB, ...base });
  });

  it("only a released pair is public: unreleased, sealed-side and legacy pairs are absent from every built file (a pair public by default)", () => {
    const r = run(dir, "scripts/build-public.ts");
    assert.equal(r.code, 0, r.out);
    const all = everything(dir);
    assert.ok(all.includes("P2 released pair"), "the released pair publishes");
    for (const s of ["P1 unreleased pair", "P4 legacy pair", MARKER, "ref-8f3a2c1d", "p3-sealed"]) assert.ok(!all.includes(s), `the public output carries ${s}`);
  });

  it("history, leaning and the release flag stay off the public pair (history published)", () => {
    const all = everything(dir);
    assert.ok(!all.includes("HISTORYNOTE-9921"), "a history note reached the public output");
    assert.doesNotMatch(all, /"history"|"leaning"|"sealed_sides"|"released"/);
  });

  it("a sealed side marker is in none of the built files even when the flag says released (a sealed side shown by a hand-edited flag)", () => {
    write(dir, "src/model/both-stand/p3-sealed.json", { id: "p3-sealed", title: `P3 ${MARKER}`, claim_a: claimA, claim_b: { span: "sealed:ref-8f3a2c1d" }, sealed_sides: ["b"], ...base, released: true });
    const r = run(dir, "scripts/build-public.ts");
    const all = everything(dir);
    assert.ok(!all.includes(MARKER) && !all.includes("ref-8f3a2c1d"), `built output carries the sealed marker (build ${r.code})`);
    const c = run(dir, "scripts/check-model.ts");
    assert.notEqual(c.code, 0, "the check refuses a released pair with a sealed side");
    assert.match(c.out, /never public/);
    write(dir, "src/model/both-stand/p3-sealed.json", { id: "p3-sealed", title: `P3 ${MARKER}`, claim_a: claimA, claim_b: { span: "sealed:ref-8f3a2c1d" }, sealed_sides: ["b"], ...base, released: false });
  });

  it("the check holds the new shapes: a sealed side with words, evidence resolution without cites", () => {
    write(dir, "src/model/both-stand/p3-sealed.json", { id: "p3-sealed", title: "P3", claim_a: claimA, claim_b: { span: "sealed:ref-8f3a2c1d", quote: "a name in the clear" }, sealed_sides: ["b"], ...base });
    assert.match(run(dir, "scripts/check-model.ts").out, /carries no words/);
    write(dir, "src/model/both-stand/p3-sealed.json", { id: "p3-sealed", title: "P3", claim_a: claimA, claim_b: claimB, ...base, status: "settled", settled_note: "x", resolution: "evidence" });
    assert.match(run(dir, "scripts/check-model.ts").out, /closing evidence/);
    rmSync(join(dir, "src/model/both-stand/p3-sealed.json"));
  });
});

describe("Both Stand v2: at the desk", () => {
  let b: Box;
  let c: ReturnType<typeof client>;
  let dir: string;
  const git = (...a: string[]) => execFileSync("git", a, { cwd: dir, encoding: "utf8" });
  const pair = (id: string) => json(join(dir, `src/model/both-stand/${id}.json`));
  const commit = (m: string) => {
    git("add", "-A");
    git("-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", m);
  };

  before(async () => {
    const root = tmp("bs2-desk");
    b = await box(join(root, "museum"), join(root, "state"));
    c = client(b.url);
    await c.req("setup", { code: b.setupCode, passcode: "lanternfish", name: "Andrew" });
    await c.req("create", { mode: "new", name: "Pairs Museum" });
    dir = join(root, "museum");
    write(dir, "src/model/records/r-0001.json", { id: "r-0001", kind: "document", title: "Log", held: true, status: "verified", passages: [{ id: "p1", text: A }] });
    write(dir, "src/model/records/r-0002.json", { id: "r-0002", kind: "document", title: "Note", held: true, status: "verified", passages: [{ id: "p1", text: B }] });
    write(dir, "src/model/both-stand/old-one.json", { id: "old-one", title: "Old pair one", claim_a: claimA, claim_b: claimB, ...base });
    write(dir, "src/model/both-stand/old-two.json", { id: "old-two", title: "Old pair two", claim_a: claimA, claim_b: claimB, ...base });
    commit("fixture");
  });
  after(() => b.server.close());

  it("lists the pairs that were public and writes nothing until the owner confirms (a silent migration)", async () => {
    const s = (await c.req("state")).body;
    assert.deepEqual(s.bothStandNotes.waiting.map((w: { id: string }) => w.id), ["old-one", "old-two"]);
    assert.deepEqual(s.bothStandNotes.waiting[0], { id: "old-one", title: "Old pair one", cites: ["r-0001#p1", "r-0002#p1"], publicToday: true, newState: "hidden until released" });
    const before = git("rev-parse", "HEAD");
    const p = await c.req("both-stand-migrate", { keepPublic: ["old-one"], preview: true });
    assert.deepEqual(p.body.diff.map((d: { path: string }) => d.path).sort(), ["src/model/both-stand/old-one.json", "src/model/both-stand/old-two.json"]);
    assert.equal(git("rev-parse", "HEAD"), before, "a preview commits nothing");
    assert.equal(pair("old-one").released, undefined, "a preview writes nothing");
    assert.equal((await c.req("both-stand-migrate", { keepPublic: ["not-listed"] })).status, 400);
    const r = await c.req("both-stand-migrate", { keepPublic: ["old-one"] });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    assert.equal(pair("old-one").released, true);
    assert.equal(pair("old-two").released, false);
    assert.match(pair("old-two").history[0].change, /kept private \(listed migration\)/);
    assert.equal((await c.req("state")).body.bothStandNotes.waiting.length, 0);
    const pub = readFileSync(join(dir, "public/data/museum.json"), "utf8");
    assert.ok(pub.includes("Old pair one") && !pub.includes("Old pair two"));
  });

  it("evidence weight is counts per side in words: no score, no verdict, sealed sides not counted (a combined score)", async () => {
    write(dir, "src/model/evidence.json", [
      { id: "ev-001", claim: { span: "r-0001#p1", quote: "Chemnitz" }, record: "r-0002", type: "supports", curator: "A", date: "2026-12-16" },
      { id: "ev-002", claim: { span: "r-0001#p1", quote: "Chemnitz" }, record: "r-0002", type: "supports", curator: "A", date: "2026-12-16" },
    ]);
    commit("evidence");
    const w = (await c.req("state")).body.bothStandNotes.weights["old-one"];
    assert.equal(w.a, "First side: its own record and 1 other record agree with it.", "two links from one record count once");
    assert.equal(w.b, "Second side: its own record only.");
    write(dir, "src/model/records/r-0003.json", { id: "r-0003", kind: "document", title: "Copy", held: true, status: "verified", passages: [{ id: "p1", text: A }] });
    write(dir, "src/model/records/r-0004.json", { id: "r-0004", kind: "document", title: "Other", held: true, status: "verified", passages: [{ id: "p1", text: "A different account that also names Chemnitz." }] });
    write(dir, "src/model/evidence.json", ["r-0002", "r-0003", "r-0004"].map((r, n) => ({ id: `ev-00${n + 1}`, claim: { span: "r-0001#p1", quote: "Chemnitz" }, record: r, type: "supports", curator: "A", date: "2026-12-16" })));
    commit("copies");
    const w2 = (await c.req("state")).body.bothStandNotes.weights["old-one"];
    assert.equal(w2.a, "First side: its own record and 2 other records agree with it (1 more has identical words, counted once).", "a copy of the source's own words is counted once, not as agreement");
    assert.doesNotMatch(JSON.stringify(w), /verified|\d+(\.\d+)?%|score/i);
    assert.match(w.note, /not a verdict/);
  });

  it("the agenda lists standing pairs, most evidence first then oldest, as a place to look and never a verdict; owner at the desk only (a ranking read as truth)", async () => {
    const r = (await c.req("both-stand-agenda")).body;
    assert.match(r.label, /not a statement of what is true/);
    assert.deepEqual(r.pairs.map((p: { id: string }) => p.id), ["old-one", "old-two"], "old-one has two other records agreeing, old-two none");
    assert.doesNotMatch(JSON.stringify(r), /verified|score|rank|\d+%/i);
    assert.equal(r.pairs[0].released, true);
    write(dir, "src/model/both-stand/old-two.json", { ...pair("old-two"), opened_on: "2026-01-02" });
    write(dir, "src/model/both-stand/old-one.json", { ...pair("old-one"), status: "settled", settled_note: "x" });
    commit("settle one");
    const r2 = (await c.req("both-stand-agenda")).body;
    assert.deepEqual(r2.pairs.map((p: { id: string }) => p.id), ["old-two"], "a settled pair leaves the list");
    assert.ok(r2.pairs[0].ageDays > 300, "age is from the date it was opened");
    assert.equal((await client(b.url).req("both-stand-agenda")).status >= 400, true, "signed out sees nothing");
    write(dir, "src/model/both-stand/old-one.json", { ...pair("old-one"), status: "standing" });
    commit("restore");
  });

  it("settling is the owner's decision unless the closing evidence is cited, is reversible, and keeps its history", async () => {
    assert.equal((await c.req("settle", { id: "old-one", note: "x", resolution: "evidence", cites: [] })).status, 400, "evidence needs cites");
    const bad = await c.req("settle", { id: "old-one", note: "x", resolution: "evidence", cites: [{ span: "r-0001#p1", quote: "not in the words" }] });
    assert.equal(bad.body.ok, false, "a cite that is not in the span is refused by the check");
    assert.equal(pair("old-one").status, "standing");
    const ok = await c.req("settle", { id: "old-one", note: "The birth record says Chemnitz.", cites: [] });
    assert.equal(ok.body.ok, true, JSON.stringify(ok.body));
    assert.equal(pair("old-one").resolution, "decision");
    assert.equal((await c.req("both-stand-reopen", { id: "old-one", note: "New evidence turned up" })).body.ok, true);
    const e = pair("old-one");
    assert.equal(e.status, "standing");
    assert.equal(e.resolution, undefined);
    assert.deepEqual(e.history.map((h: { change: string }) => h.change).slice(-3), ["released (listed migration)", "settled by the owner's decision", "reopened"]);
  });

  it("release and take-back are the owner's act and are recorded; leaning is owner-set and clearable", async () => {
    assert.equal((await c.req("both-stand-release", { id: "old-two", released: true })).body.ok, true);
    assert.equal((await c.req("both-stand-release", { id: "old-two", released: true })).status, 409, "already released");
    assert.ok(readFileSync(join(dir, "public/data/museum.json"), "utf8").includes("Old pair two"));
    assert.equal((await c.req("both-stand-release", { id: "old-two", released: false })).body.ok, true);
    assert.ok(!readFileSync(join(dir, "public/data/museum.json"), "utf8").includes("Old pair two"), "taking it back removes it from the public slice");
    assert.equal((await c.req("both-stand-leaning", { id: "old-two", side: "a" })).body.ok, true);
    assert.equal(pair("old-two").leaning, "a");
    assert.equal((await c.req("both-stand-leaning", { id: "old-two", side: null })).body.ok, true);
    assert.equal(pair("old-two").leaning, undefined);
    assert.deepEqual(pair("old-two").history.map((h: { change: string }) => h.change).slice(-5), ["kept private (listed migration)", "released", "taken back", "leaning set to a", "leaning cleared"]);
    const pub = readFileSync(join(dir, "public/data/museum.json"), "utf8");
    assert.doesNotMatch(pub, /leaning|history/);
  });

  it("a pair with a sealed side cannot be released from the desk (a sealed side shown by release)", async () => {
    write(dir, "src/model/both-stand/sealed-one.json", { id: "sealed-one", title: "A sealed pair", claim_a: claimA, claim_b: { span: "sealed:ref-1a2b3c4d" }, sealed_sides: ["b"], ...base, released: false });
    commit("sealed fixture");
    const r = await c.req("both-stand-release", { id: "sealed-one", released: true });
    assert.equal(r.status, 409);
    assert.match(JSON.stringify(r.body), /never public/);
    assert.ok(!readFileSync(join(dir, "public/data/museum.json"), "utf8").includes("A sealed pair"));
    rmSync(join(dir, "src/model/both-stand/sealed-one.json"));
    commit("remove sealed fixture");
  });

  it("an older tool in the museum writes no new pair and lists what an update would change (an older tool publishing a private pair)", async () => {
    const f = join(dir, "scripts/lib/public.ts");
    const current = readFileSync(f, "utf8");
    writeFileSync(f, current.replaceAll("BOTH_STAND_RELEASE_RULE", "OLD").replace(/\.filter\(\(b\) => b\.released === true[^\n]*\n/, ".filter((b) => !cites(b.claim_a) && !cites(b.claim_b))\n"));
    commit("old tool");
    const s = (await c.req("state")).body.bothStandNotes;
    assert.equal(s.toolsCurrent, false);
    assert.ok(s.toolFiles.includes("scripts/lib/public.ts"));
    assert.equal((await c.req("both-stand-release", { id: "old-two", released: true })).status, 409);
    assert.equal((await c.req("both-stand-migrate", { keepPublic: [] })).status, 409);
    const preview = await c.req("tools-update", { preview: true });
    assert.deepEqual(preview.body.diff.map((d: { path: string }) => d.path), s.toolFiles);
    assert.match(readFileSync(f, "utf8"), /OLD/, "a preview changes nothing");
    const done = await c.req("tools-update", {});
    assert.equal(done.body.ok, true, JSON.stringify(done.body));
    assert.equal(readFileSync(f, "utf8"), current);
    assert.equal((await c.req("state")).body.bothStandNotes.toolsCurrent, true);
    assert.ok(existsSync(join(dir, "scripts/check-model.ts")));
  });
});
