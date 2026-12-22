/**
 * The phone count finding (designers' map, 2026-12-21; Andrew authorized the fix the same day): the desk told a paired phone, or the
 * owner's passcode from another device, how many private records there are, and their ids and kinds. Shuck's ruling (2026-12-19) is that
 * private records are absent everywhere, counts included: a phone gets no private count.
 *
 * The proof is a comparison: three museums alike in all but how many private records they keep (none, one, three). Whatever a phone or
 * the family can ask must answer the same in all three, or the count can be worked out. Each way of working it out is named:
 *   the stub's count, ids and kinds; the next record ID less the records shown; the claimed inputs and retired IDs; the check's lines and
 *   its "ok"; the shareable copy's counters; and asking by ID (a private record answering unlike one that doesn't exist).
 * Data: SYNTHETIC.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const v = { rights_holder: "unknown", held: true, status: "verified", credit: "" };

type World = { n: number; setHere: (v: boolean) => void; b: Box; dir: string; owner: ReturnType<typeof client>; away: ReturnType<typeof client>; family: ReturnType<typeof client> };
const worlds: World[] = [];

async function world(n: number): Promise<World> {
  const dir = freshMuseum(`phone-count-${n}`);
  write(dir, "src/model/records/r-0001.json", { ...v, id: "r-0001", kind: "document", title: "A public letter", passages: [{ id: "p1", text: "Open words." }] });
  write(dir, "src/model/records/r-0002.json", { ...v, id: "r-0002", kind: "object", title: "A public plate", passages: [] });
  // The private ones, numbered after the public ones, and the counter after them, as the museum itself would have it.
  for (let i = 0; i < n; i++) write(dir, `src/model/records/r-000${3 + i}.json`, { ...v, id: `r-000${3 + i}`, kind: i % 2 ? "document" : "object", title: `Kept ${i}`, visibility: "private", passages: [] });
  const seq = JSON.parse(readFileSync(join(dir, "meta/sequences.json"), "utf8"));
  seq.record.next = 3 + n;
  write(dir, "meta/sequences.json", seq);
  const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
  g("init", "-q", "-b", "main"); g("add", "-A"); g("commit", "-qm", "fixture");
  let here = true;
  const b = await box(dir, tmp(`phone-count-${n}-state`), { thisComputer: () => here });
  const owner = client(b.url);
  await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
  await owner.req("vault-init", { passcode: OWNER });
  assert.equal((await owner.req("tier-set", { tier: "family", passcode: "family passcode ok" })).status, 200);
  here = false;
  const away = client(b.url);
  assert.equal((await away.req("login", { passcode: OWNER, name: "Phone" })).status, 200);
  const family = client(b.url);
  assert.equal((await family.req("login", { passcode: "family passcode ok", name: "F" })).status, 200);
  return { n, setHere: (x) => void (here = x), b, dir, owner, away, family };
}

/** What may differ between the three museums for reasons that aren't the count: their names, where they are on disk, their commit hashes and times. */
const comparable = (body: Record<string, unknown>) => {
  const { path: _p, git, site: _s, pairingAttempts: _a, museum: _m, ...rest } = body as Record<string, unknown> & { git?: { log?: unknown[] } };
  return JSON.stringify({ ...rest, commits: git?.log?.length });
};

describe("the phone count finding: no private count reaches a phone or the family", () => {
  before(async () => {
    for (const n of [0, 1, 3]) worlds.push(await world(n));
  });
  after(() => { for (const w of worlds) w.b.server.close(); });

  it("control: the owner at the laptop does see the private records (the museums do differ)", async () => {
    const counts: number[] = [];
    for (const w of worlds) {
      w.setHere(true);
      try { counts.push((await w.owner.req("state")).body.records.filter((r: { visibility?: string }) => r.visibility === "private").length); } finally { w.setHere(false); }
    }
    assert.deepEqual(counts, [0, 1, 3]);
  });

  for (const who of ["away", "family"] as const) {
    it(`attack (${who}): the whole desk read is the same with none, one or three private records`, async () => {
      const reads = await Promise.all(worlds.map(async (w) => comparable((await w[who].req("state")).body)));
      assert.equal(reads[1], reads[0], "one private record shows in the read");
      assert.equal(reads[2], reads[0], "three private records show in the read");
    });
  }

  it("attack: the phone's stub carries no count, no id and no kind", async () => {
    for (const w of worlds) {
      const s = (await w.away.req("state")).body;
      assert.equal(s.privateStub?.count, undefined);
      assert.deepEqual(s.privateStub?.records ?? [], []);
      for (let i = 0; i < w.n; i++) assert.ok(!JSON.stringify(s).includes(`r-000${3 + i}`), `r-000${3 + i} is in the phone's read`);
    }
  });

  it("attack: the next record ID, less the records shown, would be the count: the phone and the family get the prefix only", async () => {
    for (const w of worlds) for (const c of [w.away, w.family]) {
      const ids = (await c.req("state")).body.ids;
      assert.equal(ids.record.next, undefined);
      assert.equal(ids.claims, null);
      assert.deepEqual(ids.tombstones, []);
    }
  });

  it("attack: the check's lines and its \"ok\", asked for directly, are the same", async () => {
    const answers = await Promise.all(worlds.map(async (w) => JSON.stringify((await w.away.req("check", {})).body)));
    assert.equal(answers[1], answers[0]);
    assert.equal(answers[2], answers[0]);
  });

  it("attack: asking by ID: a private record answers exactly as one that doesn't exist", async () => {
    const w = worlds[2];
    for (const c of [w.away, w.family]) {
      const priv = await c.req("status", { id: "r-0003", status: "verified", note: "x" });
      const none = await c.req("status", { id: "r-0099", status: "verified", note: "x" });
      assert.deepEqual([priv.status, priv.body], [none.status, none.body]);
      const p2 = await c.req("note", { id: "r-0004", note: "x" });
      const n2 = await c.req("note", { id: "r-0098", note: "x" });
      assert.deepEqual([p2.status, p2.body], [n2.status, n2.body]);
    }
    const pa = await w.away.req("ingest", { attach: "r-0003", files: [] });
    const na = await w.away.req("ingest", { attach: "r-0099", files: [] });
    assert.deepEqual([pa.status, pa.body.refusal?.replace(/r-\d+/, "ID")], [na.status, na.body.refusal?.replace(/r-\d+/, "ID")], "adding a back to a private item answers as for no item at all");
  });

  it("attack: the shareable copy's counters, which a phone or the family is handed, are the same", async () => {
    const seqs = await Promise.all(worlds.map(async (w) => {
      const r = await w.away.req("export");
      assert.equal(r.status, 200);
      const at = tmp(`phone-count-x-${w.n}`);
      writeFileSync(join(at, "x.tar.gz"), Buffer.from(r.body as ArrayBuffer));
      mkdirSync(join(at, "out"));
      execFileSync("tar", ["-xzf", join(at, "x.tar.gz"), "-C", join(at, "out")]);
      const seq = JSON.parse(readFileSync(join(at, "out/meta/sequences.json"), "utf8"));
      return JSON.stringify({ record: seq.record, correction: seq.correction });
    }));
    assert.equal(seqs[1], seqs[0]);
    assert.equal(seqs[2], seqs[0]);
    assert.equal(JSON.parse(seqs[0]).record.next, 3, "the copy counts on from what it holds, so it never reissues an ID it has");
  });
});
