/**
 * The phone count finding (designers' map, 2026-12-21; Andrew authorized the fix the same day): the desk told a paired phone, or the
 * owner's passcode from another device, how many private records there are, and their ids and kinds. Shuck's ruling (2026-12-19) is that
 * private records are absent everywhere, counts included: a phone gets no private count.
 *
 * The proof is a comparison: three museums alike in all but how many private records they keep (none, one, three). Whatever a phone or
 * the family can ask must answer the same in all three, or the count can be worked out. Each way of working it out is named:
 *   the stub's count, ids and kinds; the next record ID less the records shown; the claimed inputs and retired IDs; the check's lines and
 *   its "ok"; the shareable copy's counters; and asking by ID (a private record answering unlike one that doesn't exist).
 *
 * Shuck's ruling (2026-12-21, 17:36): that is not enough while a phone still sees sequential IDs, since the gaps in the ones it sees bound
 * how many it doesn't. So every session away from the owner's laptop (a phone, the family, the operator) is sent opaque handles, never a
 * record or proposal ID; the shareable copy renames every ID; new IDs are random. The three museums here share one handle key, as one
 * box would, so their reads can be compared byte for byte, handles included. The key that makes the handles reaches none of them.
 * Andrew (2026-12-21, 19:09): visitors seeing the real IDs of records already shown on the public site is an accepted residual.
 * Data: SYNTHETIC (the handle key too).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, handleIn, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const v = { rights_holder: "unknown", held: true, status: "verified", credit: "" };

type World = { n: number; setHere: (v: boolean) => void; b: Box; dir: string; owner: ReturnType<typeof client>; away: ReturnType<typeof client>; family: ReturnType<typeof client>; operator: ReturnType<typeof client> };
/** One handle key for all three boxes (SYNTHETIC), so their reads compare byte for byte. */
const KEY = "5e" + "a1".repeat(31);
/** A sequential record, proposal, evidence or link ID, as it would leak: r-0003, c-0012, ev-004, ln-004 (Andrew, 2026-12-21: evidence and links too). */
const SEQUENTIAL = /(?<![0-9A-Za-z])(?:r|c|ev|ln)-\d{3,}(?![0-9a-z])/;
const worlds: World[] = [];
const gaps: World[] = [];

async function world(n: number, gap = false): Promise<World> {
  const dir = freshMuseum(`phone-count-${n}`);
  write(dir, "src/model/records/r-0001.json", { ...v, id: "r-0001", kind: "document", title: "A public letter", passages: [{ id: "p1", text: "Open words." }] });
  write(dir, "src/model/records/r-0002.json", { ...v, id: "r-0002", kind: "object", title: "A public plate", passages: [{ id: "p1", text: "Plate words." }] });
  // The private ones, numbered after the public ones, and the counter after them, as the museum itself would have it. Their titles and
  // words are made up: a title word that is also in a template file (say "Kept") made the notes gate leave that file out of the copy,
  // which this comparison would catch as a difference, though it is about words, not counts (fixed in the notes PR: a file byte-identical
  // to the template is not scanned; test/notes-template-file.test.ts).
  for (let i = 0; i < n; i++) write(dir, `src/model/records/r-000${3 + i}.json`, { ...v, id: `r-000${3 + i}`, kind: i % 2 ? "document" : "object", title: `Quorrelwick ${i}`, visibility: "private", passages: [{ id: "p1", text: "Vexnorrel." }] });
  // The gap case: a record shown after the private ones, so its sequential ID would say how many came between.
  if (gap) write(dir, `src/model/records/r-000${3 + n}.json`, { ...v, id: `r-000${3 + n}`, kind: "document", title: "A later public letter", passages: [{ id: "p1", text: "Later words." }] });
  // Evidence and links numbered as the desk once numbered them: a shown one, then one resting on each private record, and in the gap
  // case a shown one after them, whose sequential number would say how many came between (Andrew, 2026-12-21: evidence and links get
  // handles too).
  const today = "2026-12-21";
  const ev = (id: string, record: string) => ({ id, claim: { span: "r-0001#p1", quote: "Open" }, record, type: "supports", curator: "Owner", date: today });
  const ln = (id: string, to: string, quote: string) => ({ id, from: "r-0001", to, basis: "shared name", cites: [{ span: "r-0001#p1", quote: "Open" }, { span: `${to}#p1`, quote }], curator: "Owner", date: today });
  const pad = (k: number) => String(k).padStart(3, "0");
  const privates = Array.from({ length: n }, (_, i) => `r-000${3 + i}`);
  write(dir, "src/model/evidence.json", [ev("ev-001", "r-0002"), ...privates.map((r, i) => ev(`ev-${pad(2 + i)}`, r)), ...(gap ? [ev(`ev-${pad(2 + n)}`, "r-0002")] : [])]);
  write(dir, "src/model/links.json", [ln("ln-001", "r-0002", "Plate"), ...privates.map((r, i) => ln(`ln-${pad(2 + i)}`, r, "Vexnorrel")), ...(gap ? [ln(`ln-${pad(2 + n)}`, "r-0002", "Plate")] : [])]);
  const seq = JSON.parse(readFileSync(join(dir, "meta/sequences.json"), "utf8"));
  seq.record.next = 3 + n + (gap ? 1 : 0);
  write(dir, "meta/sequences.json", seq);
  const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
  g("init", "-q", "-b", "main"); g("add", "-A"); g("commit", "-qm", "fixture");
  let here = true;
  const state = tmp(`phone-count-${n}-state`);
  writeFileSync(join(state, "handles.key"), KEY + "\n", { mode: 0o600 });
  const b = await box(dir, state, { thisComputer: () => here });
  const owner = client(b.url);
  await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
  await owner.req("vault-init", { passcode: OWNER });
  assert.equal((await owner.req("tier-set", { tier: "family", passcode: "family passcode ok" })).status, 200);
  assert.equal((await owner.req("tier-set", { tier: "operator", passcode: "operator passcode ok" })).status, 200);
  here = false;
  const away = client(b.url);
  assert.equal((await away.req("login", { passcode: OWNER, name: "Phone" })).status, 200);
  const family = client(b.url);
  assert.equal((await family.req("login", { passcode: "family passcode ok", name: "F" })).status, 200);
  const operator = client(b.url);
  assert.equal((await operator.req("login", { passcode: "operator passcode ok", name: "O" })).status, 200);
  return { n, setHere: (x) => void (here = x), b, dir, owner, away, family, operator };
}

/** What may differ between the three museums for reasons that aren't the count: their names, where they are on disk, their commit hashes and times. */
const comparable = (body: Record<string, unknown>) => {
  const { path: _p, git, site: _s, pairingAttempts: _a, museum: _m, ...rest } = body as Record<string, unknown> & { git?: { log?: unknown[] } };
  return JSON.stringify({ ...rest, commits: git?.log?.length });
};

describe("the phone count finding: no private count reaches a phone or the family", () => {
  before(async () => {
    for (const n of [0, 1, 3]) worlds.push(await world(n));
    for (const n of [0, 1, 3]) gaps.push(await world(n, true));
  });
  after(() => { for (const w of [...worlds, ...gaps]) w.b.server.close(); });

  for (const who of ["away", "family", "operator"] as const) {
    it(`attack (${who}): the gap: a record shown after the private ones gives no count away, by its ID or by the read's shape or size`, async () => {
      const reads = await Promise.all(gaps.map(async (w) => JSON.stringify((await w[who].req("state")).body)));
      for (const r of reads) assert.ok(!SEQUENTIAL.test(r), `a sequential ID: ${r.match(SEQUENTIAL)?.[0]}`);
      // The later record's handle differs from museum to museum (its ID does), and tells nothing: with every handle read as one, the reads match.
      const shape = reads.map((r) => comparable(JSON.parse(r.replace(/h-[0-9a-z]{10}/g, "h-HANDLE"))));
      assert.equal(shape[1], shape[0]);
      assert.equal(shape[2], shape[0]);
      assert.equal(new Set(reads.map((r) => comparable(JSON.parse(r)).length)).size, 1, "the same size");
    });
  }

  it("control: the owner at the laptop does see the private records (the museums do differ)", async () => {
    const counts: number[] = [];
    for (const w of worlds) {
      w.setHere(true);
      try { counts.push((await w.owner.req("state")).body.records.filter((r: { visibility?: string }) => r.visibility === "private").length); } finally { w.setHere(false); }
    }
    assert.deepEqual(counts, [0, 1, 3]);
  });

  it("control: the owner at the laptop is sent real IDs", async () => {
    const w = worlds[1];
    w.setHere(true);
    try {
      assert.deepEqual((await w.owner.req("state")).body.records.map((r: { id: string }) => r.id).sort(), ["r-0001", "r-0002", "r-0003"]);
    } finally { w.setHere(false); }
  });

  for (const who of ["away", "family", "operator"] as const) {
    it(`attack (${who}): the whole desk read, handles included, is the same with none, one or three private records, to the byte`, async () => {
      const reads = await Promise.all(worlds.map(async (w) => comparable((await w[who].req("state")).body)));
      assert.equal(reads[1], reads[0], "one private record shows in the read");
      assert.equal(reads[2], reads[0], "three private records show in the read");
      // The size of the whole answer, as sent (headers aside), not only what the comparison keeps.
      const sizes = await Promise.all(worlds.map(async (w) => {
        const r = await fetch(`${w.b.url}/desk/api/state`, { headers: { cookie: w[who].cookie() } });
        const body = await r.text();
        return JSON.stringify({ ...JSON.parse(body), path: "", git: null, site: null, pairingAttempts: null, museum: null }).length;
      }));
      assert.equal(new Set(sizes).size, 1, `answer sizes: ${sizes}`);
    });

    it(`attack (${who}): no sequential ID in anything the desk sends, only handles`, async () => {
      for (const w of worlds) for (const path of ["state", "check", "audit", "faces", "register?id=h-0000000000"]) {
        const r = await w[who].req(path);
        const text = typeof r.body === "object" && !(r.body instanceof ArrayBuffer) ? JSON.stringify(r.body) : "";
        assert.ok(!SEQUENTIAL.test(text), `${who} ${path} (${w.n} private): ${text.match(SEQUENTIAL)?.[0]}`);
      }
      const ids = (await worlds[2][who].req("state")).body.records.map((r: { id: string }) => r.id);
      assert.ok(ids.length > 0 && ids.every((id: string) => /^h-[0-9a-z]{10}$/.test(id)), `handles: ${ids}`);
    });
  }

  it("timing (measured, not asserted): the desk read takes about as long whatever the count", async () => {
    const ms: number[] = [];
    for (const w of worlds) {
      const t = performance.now();
      for (let i = 0; i < 20; i++) await w.away.req("state");
      ms.push((performance.now() - t) / 20);
    }
    console.log(`# SYNTHETIC desk read, away from the laptop, mean of 20: ${ms.map((x, i) => `${worlds[i].n} private ${x.toFixed(1)} ms`).join("; ")}`);
  });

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

  it("attack: asking by handle: a private record's handle answers exactly as a handle for nothing", async () => {
    const w = worlds[2];
    const { handleOf } = await import("../src/serve/handles.ts");
    const priv = handleOf(Buffer.from(KEY, "hex"), "r-0003");
    for (const c of [w.away, w.family, w.operator]) {
      const p = await c.req("status", { id: priv, status: "verified", note: "x" });
      const n = await c.req("status", { id: "h-zzzzzzzzzz", status: "verified", note: "x" });
      assert.deepEqual([p.status, p.body.refusal?.replace(/h-[0-9a-z]{10}/, "H")], [n.status, n.body.refusal?.replace(/h-[0-9a-z]{10}/, "H")]);
      assert.ok(!SEQUENTIAL.test(JSON.stringify(p.body)), "the refusal names no ID");
    }
  });

  it("attack: asking by ID: a private record answers exactly as one that doesn't exist", async () => {
    const w = worlds[2];
    for (const c of [w.away, w.family]) {
      // A real ID typed by hand comes back in the refusal as a handle (r-0003 is known, so mapped), or as typed (r-0099 is not):
      // compared with the ID itself taken out.
      const same = (x: { status: number; body: { refusal?: string } }) => [x.status, x.body.refusal?.replace(/h-[0-9a-z]{10}|r-\d+/, "ID")];
      const priv = await c.req("status", { id: "r-0003", status: "verified", note: "x" });
      const none = await c.req("status", { id: "r-0099", status: "verified", note: "x" });
      assert.deepEqual(same(priv), same(none));
      const p2 = await c.req("note", { id: "r-0004", note: "x" });
      const n2 = await c.req("note", { id: "r-0098", note: "x" });
      assert.deepEqual(same(p2), same(n2));
    }
    const pa = await w.away.req("ingest", { attach: "r-0003", files: [] });
    const na = await w.away.req("ingest", { attach: "r-0099", files: [] });
    assert.deepEqual([pa.status, pa.body.refusal?.replace(/h-[0-9a-z]{10}|r-\d+/, "ID")], [na.status, na.body.refusal?.replace(/h-[0-9a-z]{10}|r-\d+/, "ID")], "adding a back to a private item answers as for no item at all");
  });

  /** Every file of the shareable copy a session is handed, by path, with its text. */
  const copyOf = async (w: World, c: ReturnType<typeof client>) => {
    const r = await c.req("export");
    assert.equal(r.status, 200);
    const at = tmp(`phone-count-x-${w.n}`);
    writeFileSync(join(at, "x.tar.gz"), Buffer.from(r.body as ArrayBuffer));
    mkdirSync(join(at, "out"));
    execFileSync("tar", ["-xzf", join(at, "x.tar.gz"), "-C", join(at, "out")]);
    const walk = (rel: string): string[] => readdirSync(join(at, "out", rel)).flatMap((f) => (statSync(join(at, "out", rel, f)).isDirectory() ? walk(rel ? `${rel}/${f}` : f) : [rel ? `${rel}/${f}` : f]));
    return Object.fromEntries(walk("").sort().map((f) => [f, readFileSync(join(at, "out", f), "utf8")]));
  };

  it("attack: the shareable copy, every file name and every byte, is the same with none, one or three private records", async () => {
    for (const who of ["away"] as const) { // the family and the operator are refused the copy (403)
      const copies = await Promise.all(worlds.map(async (w) => {
        const files = await copyOf(w, w[who]);
        // The museum's slug and title differ between the three fixtures; nothing else may.
        return JSON.stringify(Object.entries(files).map(([f, t]) => [f, t.replace(/phone-count-\d/g, "M")]));
      }));
      assert.equal(copies[1], copies[0], `${who}: one private record shows in the copy`);
      assert.equal(copies[2], copies[0], `${who}: three private records show in the copy`);
    }
  });

  it("attack: the copy keeps no sequential ID, in a file's name or its words, and its counters tell nothing", async () => {
    const files = await copyOf(worlds[2], worlds[2].away);
    for (const [f, t] of Object.entries(files)) {
      assert.ok(!SEQUENTIAL.test(f), `a file named by a sequential ID: ${f}`);
      assert.ok(!SEQUENTIAL.test(t), `${f} carries ${t.match(SEQUENTIAL)?.[0]}`);
    }
    const recs = Object.keys(files).filter((f) => f.startsWith("src/model/records/") && f.endsWith(".json"));
    assert.equal(recs.length, 2);
    for (const f of recs) assert.match(f, /records\/r-[0-9a-z]{10}\.json$/);
    assert.equal(JSON.parse(files["meta/sequences.json"]).record.next, 1, "no sequence number is left to count on from");
  });

  // MW-OVS-036 (S1, Andrew, 2026-12-21; the designers' chain-spec probe): an old sequential evidence ID named in a write. With one private
  // record, ev-002 rests on it; with none, there is no ev-002. The answers must not differ, or each ID asked about says which exist.
  const question = (evidence: string[]) => ({ title: "Who paid the wages?", what_we_know: "x", what_we_dont: "x", what_might_answer_it: "x", evidence_needed: "x", last_known_source: ["r-0001"], status: "answered", evidence });
  for (const who of ["away", "family", "operator"] as const) {
    it(`attack (${who}): a question naming an old evidence ID answers the same whether it rests on a private record or doesn't exist`, async () => {
      const answers = [];
      for (const w of worlds) {
        const r = await w[who].req("save", { collection: "questions", data: question(["ev-002"]) });
        const q = await w[who].req("save?ref=ln-002", { collection: "questions", data: question([]) });
        answers.push(JSON.stringify([r.status, r.body, q.status, q.body]));
      }
      assert.equal(answers[1], answers[0], "one private record shows in the answer");
      assert.equal(answers[2], answers[0], "three private records show in the answer");
      // Unknown (404); the family, whose way in only reads, is refused before the request is read (403), the same in every museum.
      assert.match(answers[0], who === "family" ? /^\[403,.*,404,/ : /^\[404,.*,404,/, "a raw evidence ID from a session away from the laptop answers as unknown");
      for (const w of worlds) assert.ok(!existsSync(join(w.dir, "src/model/questions/who-paid-the-wages.json")), "nothing was written");
    });
  }

  // MW-OVS-037 (S1 draft, 2026-12-21; the designers' chain-spec probe at c356845): the same IDs padded, which the save trims. With one
  // private record, r-0003 is private and ev-002 rests on it; with none, neither exists. Every variant must answer the same in each world.
  const pads = (id: string) => [` ${id}`, `${id} `, `\t${id}`, `\n${id}\n`, id.toUpperCase()];
  for (const who of ["away", "operator"] as const) {
    it(`attack (${who}): padded, tabbed, wrapped or upper-case evidence and record IDs answer the same whether private or missing`, async () => {
      const answers: string[] = [];
      for (const w of worlds) {
        const got: unknown[] = [];
        for (const id of pads("ev-002")) {
          const r = await w[who].req("save", { collection: "questions", data: question([id]) });
          got.push([id, r.status, r.body]);
        }
        for (const id of pads("r-0003")) {
          const r = await w[who].req("save", { collection: "evidence", data: { span: "r-0001#p1", quote: "Open", record: id, type: "supports" } });
          got.push([id, r.status, r.body]);
        }
        answers.push(JSON.stringify(got));
      }
      assert.equal(answers[1], answers[0], "one private record shows in the answers");
      assert.equal(answers[2], answers[0], "three private records show in the answers");
      for (const [id, status] of JSON.parse(answers[0]) as [string, number][]) assert.equal(status, 404, `${JSON.stringify(id)} should answer as unknown`);
      for (const w of worlds) {
        assert.ok(!existsSync(join(w.dir, "src/model/questions/who-paid-the-wages.json")), "nothing was written");
        // Every fixture row is the owner's: a row written by this attack would carry the session's name.
        assert.ok((JSON.parse(readFileSync(join(w.dir, "src/model/evidence.json"), "utf8")) as { curator: string }[]).every((e) => e.curator === "Owner"), "an evidence row was written");
      }
    });
  }

  // MW-OVS-038 (S1, Andrew, 2026-12-21; the designers' outbound probe at ebdfc52, kept as sent): a question titled with a guessed ID and no
  // hyphen passes the inbound guards, and its preview echoes the slug. Only known IDs were swapped to handles on the way out, so the slug
  // came back "zz-probe-ev-002" where ev-002 doesn't exist and "zz-probe-h-…" where it rests on a private record.
  for (const who of ["away", "operator"] as const) {
    it(`attack (${who}): a preview echoing a guessed ID in a slug reads the same whether the ID exists behind a private record or not`, async () => {
      const bodies: string[] = [];
      for (const w of worlds) {
        const got: string[] = [];
        for (const t of ["ZZ probe ev 002", "ZZ probe ev 004", "ZZ probe r 0003", "ZZ probe ev\u2011002"]) {
          const p = await w[who].req("save", { collection: "questions", preview: true, data: { title: t, what_we_know: "a", what_we_dont: "b", what_might_answer_it: "c", evidence_needed: "d" } });
          got.push(JSON.stringify([p.status, p.body]));
        }
        bodies.push(got.join("\n"));
      }
      assert.equal(bodies[1], bodies[0], "one private record shows in the preview");
      assert.equal(bodies[2], bodies[0], "three private records show in the preview");
      assert.ok(!SEQUENTIAL.test(bodies[0]), `a guessed ID echoed as itself: ${bodies[0].match(SEQUENTIAL)?.[0]}`);
    });
  }

  it("control: away from the laptop, a note that merely mentions a word like c-section is not mistaken for an ID", async () => {
    const w = worlds[1];
    const r = await w.away.req("save", { collection: "questions", data: { ...question([]), status: "open", what_we_know: "A c-section in 1931, per the ledger." }, preview: true });
    assert.notEqual(r.status, 404, JSON.stringify(r.body));
  });

  it("control: away from the laptop, a shown evidence row named by the handle it was given is still accepted", async () => {
    const w = worlds[1];
    const r = await w.away.req("save", { collection: "questions", data: question([await handleIn(w.b, "ev-001")]), preview: true });
    assert.notEqual(r.status, 404, JSON.stringify(r.body));
    assert.ok(!JSON.stringify(r.body).includes("none such"), JSON.stringify(r.body));
  });

  it("control: the owner at the laptop can still name ev-002, and is told when an ID names nothing", async () => {
    const w = worlds[1];
    w.setHere(true);
    try {
      // Real writes (a preview doesn't run the museum's check): the one naming nothing is refused, the one naming ev-002 is kept.
      const none = await w.owner.req("save", { collection: "questions", data: question(["ev-099"]) });
      assert.match(JSON.stringify(none.body), /evidence ev-099, none such/);
      const ok = await w.owner.req("save", { collection: "questions", data: question(["ev-002"]) });
      assert.equal(ok.body.ok, true, JSON.stringify(ok.body));
    } finally { w.setHere(false); }
  });

  it("the handle key reaches no copy, no payload, no log, and not the museum or its git history", async () => {
    const w = worlds[2];
    const needles = [KEY, Buffer.from(KEY, "hex").toString("base64")];
    const copy = JSON.stringify(await copyOf(w, w.away));
    for (const k of needles) assert.ok(!copy.includes(k), "the key is in the shareable copy");
    for (const c of [w.away, w.family, w.operator]) for (const path of ["state", "check", "audit", "faces"]) {
      const text = JSON.stringify((await c.req(path)).body);
      for (const k of needles) assert.ok(!text.includes(k), `the key is in ${path}`);
    }
    w.setHere(true);
    try {
      const text = JSON.stringify((await w.owner.req("state")).body);
      for (const k of needles) assert.ok(!text.includes(k), "the key is in the owner's read");
    } finally { w.setHere(false); }
    // The museum on disk, its git history included (packed or loose, compressed objects are unpacked by git itself).
    const grep = spawnSync("grep", ["-rlaF", "-e", needles[0], "-e", needles[1], w.dir], { encoding: "utf8" });
    assert.equal(grep.stdout, "", "the key is in the museum folder");
    const history = execFileSync("git", ["log", "-p", "--all"], { cwd: w.dir, encoding: "utf8", maxBuffer: 1 << 26 });
    for (const k of needles) assert.ok(!history.includes(k), "the key is in the museum's history");
    const log = readFileSync(join(w.dir, "private/audit.log"), "utf8").toString?.() ?? "";
    for (const k of needles) assert.ok(!log.includes(k), "the key is in the audit log");
  });
});
