/**
 * MW-OVS-039 (S1): a private record merged into a shown one, or retired. Once it is gone nothing says it was private, but the kept record's
 * note named it and the decided proposal still quoted it. Neither may reach the published data, a shareable copy, the family or the operator.
 * Data: SYNTHETIC.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { gunzipSync } from "node:zlib";
import { after, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { check } from "../src/serve/actions.ts";
import { lessMerges } from "../src/notescan.ts";
import { freshMuseum, tmp } from "./helpers.ts";

const OWNER = "owner passcode ok", WORDS = "Zanzibarquill kept words";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const read = (dir: string, path: string) => readFileSync(join(dir, path), "utf8");
const git = (dir: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, encoding: "utf8", stdio: "pipe" });
const v = { rights_holder: "unknown", held: true, status: "verified", credit: "" };
const boxes: Box[] = [];
after(() => { for (const b of boxes) b.server.close(); });

async function museum(name: string, more: (dir: string) => void = () => {}) {
  const dir = freshMuseum(name);
  write(dir, "src/model/records/r-0001.json", { ...v, id: "r-0001", kind: "document", title: "A shown letter", passages: [{ id: "p1", text: "Shown words." }], notes: [{ date: "2026-12-20", note: "Bound in green." }] });
  write(dir, "src/model/records/r-0002.json", { ...v, id: "r-0002", kind: "document", title: "A kept letter", visibility: "private", passages: [{ id: "p1", text: `${WORDS}.` }] });
  write(dir, "src/data/corrections/c-0001.json", { id: "c-0001", kind: "duplicate", target: "r-0001", proposed_text: "r-0001 and r-0002", pair: { a: "r-0001", b: "r-0002" }, cites: [{ span: "r-0001#p1", quote: "words" }, { span: "r-0002#p1", quote: WORDS }], reason: "SYNTHETIC: the same thing twice", proposed_by: "mw", date: "2026-12-22", status: "accepted", decided_by: "Owner", decided_on: "2026-12-22" });
  const seq = JSON.parse(read(dir, "meta/sequences.json"));
  seq.record.next = 3; seq.correction.next = 2;
  write(dir, "meta/sequences.json", seq);
  more(dir);
  git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "fixture");
  let here = true;
  const b = await box(dir, tmp(`${name}-state`), { thisComputer: () => here });
  boxes.push(b);
  const owner = client(b.url);
  assert.equal((await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" })).status, 200);
  assert.equal((await owner.req("vault-init", { passcode: OWNER })).status, 200);
  const others: Record<string, ReturnType<typeof client>> = {};
  for (const tier of ["family", "operator"]) {
    assert.equal((await owner.req("tier-set", { tier, passcode: `${tier} passcode ok` })).status, 200);
    others[tier] = client(b.url);
    assert.equal((await others[tier].req("login", { passcode: `${tier} passcode ok`, name: tier })).status, 200);
  }
  here = false;
  others.phone = client(b.url);
  assert.equal((await others.phone.req("login", { passcode: OWNER, name: "Phone" })).status, 200);
  return { dir, owner, others, setHere: (x: boolean) => void (here = x) };
}

/** The copy, unpacked, and all its text. */
async function copyOf(c: ReturnType<typeof client>, query = "") {
  const r = await c.req(`export${query}`);
  assert.equal(r.status, 200);
  const bytes = Buffer.from(r.body as ArrayBuffer), at = tmp("copy-039");
  mkdirSync(at, { recursive: true });
  execFileSync("tar", ["-xzf", "-", "-C", at], { input: bytes });
  return { at, text: gunzipSync(bytes).toString("latin1") };
}

async function nothingOfIt({ dir, owner, others, setHere }: Awaited<ReturnType<typeof museum>>) {
  setHere(false);
  const built = read(dir, "public/data/museum.json");
  const seen: [string, string][] = [["the published data", built]];
  for (const [who, c] of Object.entries(others)) seen.push([`${who}'s state`, JSON.stringify((await c.req("state")).body)]);
  seen.push(["the phone's copy", (await copyOf(others.phone)).text]); // asked for away from the laptop: at it, the owner gets everything
  setHere(true);
  const copy = await copyOf(owner, "?shareable=1");
  seen.push(["the shareable copy", copy.text]);
  for (const [where, s] of seen) {
    for (const bad of [WORDS, "A kept letter", "merged into this record: the same thing twice (", "r-0002", "The same as"]) assert.ok(!s.includes(bad), `${where}: ${bad}`);
    // The operator has no key, so no note at all is sent there (Andrew, 2026-12-21: fail closed).
    assert.equal(s.includes("Bound in green."), !where.startsWith("operator"), `${where}: the record's other note`);
  }
  const c = check(copy.at);
  assert.ok(c.ok, `the copy is still a museum: ${JSON.stringify(c.problems)}`);
}

describe("MW-OVS-039: a private record that is merged away or retired", () => {
  it("attack: merged into a shown record, its ID and its quoted words reach no one but the owner", async () => {
    const m = await museum("m039-merge");
    assert.equal((await (m.setHere(true), m.owner).req("merge", { id: "c-0001", keep: "r-0001" })).body.ok, true);
    await nothingOfIt(m);
    const own = JSON.stringify((await m.owner.req("state")).body);
    assert.ok(own.includes("r-0002 merged into this record") && own.includes(WORDS), "the owner still sees what was merged");
  });

  it("attack: retired on its own, the proposal that quoted it goes no further either", async () => {
    const m = await museum("m039-retire", (dir) => {
      const c = JSON.parse(read(dir, "src/data/corrections/c-0001.json"));
      write(dir, "src/data/corrections/c-0001.json", { ...c, status: "rejected" });
    });
    const r = await (m.setHere(true), m.owner).req("retire", { id: "r-0002", reason: `A copy of ${WORDS}` });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    await nothingOfIt(m);
  });

  it("attack: a museum that merged before this fix is covered by it, with nothing rewritten", async () => {
    const m = await museum("m039-older");
    assert.equal((await (m.setHere(true), m.owner).req("merge", { id: "c-0001", keep: "r-0001" })).body.ok, true);
    assert.match(read(m.dir, "src/model/records/r-0001.json"), /r-0002 merged into this record: the same thing twice \(c-0001\)\./, "the note older versions wrote");
    await nothingOfIt(m);
  });

  it("only the merge's own note goes: the owner's words that sound like it stay", () => {
    const r = { id: "r-1", notes: [{ note: "Two albums were merged into this record: the same thing twice, I think." }, { note: "r-0002 merged into this record: the same thing twice (c-0001)." }] };
    assert.deepEqual(lessMerges(r), { id: "r-1", notes: [r.notes[0]] });
    assert.deepEqual(lessMerges({ id: "r-1", notes: [r.notes[1]] }), { id: "r-1" });
    assert.equal(lessMerges(r.notes[0] as Record<string, unknown>), r.notes[0]);
  });
});
