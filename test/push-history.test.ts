/**
 * MW-OVS-047: a push sends the saved history, so a private record that was merged away, retired or deleted still goes with it. A public
 * repository stays refused. Data: SYNTHETIC.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { withheldToSend } from "../src/serve/withheld.ts";
import { freshMuseum, MW, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok", WORDS = "Zanzibarquill kept words";
const git = (dir: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, encoding: "utf8", stdio: "pipe", maxBuffer: 1 << 29 });
const write = (dir: string, path: string, data: unknown) => { mkdirSync(join(dir, path, ".."), { recursive: true }); writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n"); };
const v = { rights_holder: "unknown", held: true, status: "verified", credit: "" };
const KEPT = "src/model/records/r-0002.json", PAIR = "src/model/both-stand/b-1.json";
const kept = { ...v, id: "r-0002", kind: "document", title: "The Velloran Ledger", visibility: "private", passages: [{ id: "p1", text: `${WORDS}.` }] };
const boxes: Box[] = [];
after(() => { for (const b of boxes) b.server.close(); });

function museum(name: string) {
  const dir = freshMuseum(name);
  write(dir, "src/model/records/r-0001.json", { ...v, id: "r-0001", kind: "document", title: "A shown letter", passages: [{ id: "p1", text: "Shown words." }] });
  write(dir, KEPT, kept);
  write(dir, "src/data/corrections/c-0001.json", { id: "c-0001", kind: "duplicate", target: "r-0001", proposed_text: "r-0001 and r-0002", pair: { a: "r-0001", b: "r-0002" }, cites: [{ span: "r-0001#p1", quote: "words" }, { span: "r-0002#p1", quote: WORDS }], reason: "SYNTHETIC: the same thing twice", proposed_by: "mw", date: "2026-12-22", status: "accepted", decided_by: "Owner", decided_on: "2026-12-22" });
  const seq = JSON.parse(readFileSync(join(dir, "meta/sequences.json"), "utf8"));
  seq.record.next = 3; seq.correction.next = 2;
  write(dir, "meta/sequences.json", seq);
  git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "fixture");
  const bare = join(tmp(`${name}-remote`), "remote.git");
  mkdirSync(bare, { recursive: true });
  git(bare, "init", "-q", "--bare", "-b", "main");
  return { dir, bare };
}
const commit = (dir: string, m = "a change") => { git(dir, "add", "-A"); git(dir, "commit", "-qm", m); return git(dir, "rev-parse", "HEAD").trim(); };

describe("a public push after a private record is gone (MW-OVS-047)", () => {
  for (const [how, body] of [["merge", { id: "c-0001", keep: "r-0001" }], ["retire", { id: "r-0002", reason: `A copy of ${WORDS}` }]] as const)
    it(`attack: ${how} it, then push to a public repository, at the desk and on the command line`, async () => {
      const { dir, bare } = museum(`gone-${how}`);
      let seen: "public" | "private" | "unknown" = "public";
      const b = await box(dir, tmp(`gone-${how}-state`), { repoVisibility: async () => seen });
      boxes.push(b);
      const o = client(b.url);
      assert.equal((await o.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" })).status, 200);
      assert.equal((await o.req("vault-init", { passcode: OWNER })).status, 200);
      assert.equal((await o.req("remote", { repo: bare })).body.ok, true);
      const push = () => o.req("sync", { action: "push" });
      assert.equal((await push()).status, 409);
      assert.equal((await o.req(how, body)).body.ok, true);
      const r = await push();
      assert.equal(r.status, 409);
      assert.match(r.body.refusal, /1 private item you merged away, retired or deleted, still in its saved history/);
      for (const bad of ["Velloran", WORDS, "r-0002"]) assert.ok(!String(r.body.refusal).includes(bad), "the refusal names nothing");
      const cli = spawnSync(process.execPath, ["--experimental-strip-types", MW, "sync"], { cwd: dir, encoding: "utf8", env: { ...process.env, MW_PASSCODE: OWNER, MW_REPO_VISIBILITY_FOR_TESTS: "public" } });
      assert.notEqual(cli.status, 0);
      assert.match(cli.stdout + cli.stderr, /public repository[\s\S]*saved history/);
      assert.equal(git(bare, "for-each-ref").trim(), "", "nothing reached the remote");
      seen = "unknown";
      assert.equal((await push()).body.needsConfirm, true, "one that can't be told needs the owner's word");
      seen = "private";
      assert.equal((await push()).body.ok, true, "a private repository takes it as before");
    });

  it("attack: deleted by hand, on a branch merged in, unreadable, a Both Stand entry never released, or changed on disk only", () => {
    const count = (dir: string, at = git(dir, "rev-parse", "HEAD").trim()) => withheldToSend(dir, at);
    const hand = museum("gone-hand").dir;
    rmSync(join(hand, KEPT));
    assert.deepEqual(count(hand).records, [KEPT], "deleted on disk, and still in the commit that goes");
    commit(hand);
    assert.deepEqual(count(hand).gone, [KEPT]);
    const side = museum("gone-side").dir;
    git(side, "checkout", "-qb", "side");
    rmSync(join(side, KEPT)); commit(side);
    git(side, "checkout", "-q", "main");
    write(side, "src/data/note.json", { a: 1 }); commit(side);
    git(side, "merge", "-q", "--no-edit", "side");
    assert.deepEqual(count(side).gone, [KEPT]);
    const odd = museum("gone-odd").dir;
    writeFileSync(join(odd, KEPT), "{ not json"); commit(odd);
    rmSync(join(odd, KEPT)); commit(odd);
    assert.deepEqual(count(odd).gone, [KEPT]);
    const pair = museum("gone-pair").dir;
    write(pair, PAIR, { id: "b-1", title: "Not released", released: false }); commit(pair);
    rmSync(join(pair, PAIR)); commit(pair);
    assert.deepEqual(count(pair).gone, [PAIR]);
  });

  it("control: a record shown by the time it was retired, or put back, doesn't count, and other commits aren't looked at", () => {
    const { dir } = museum("gone-shown");
    const { visibility: _v, ...shown } = kept;
    const first = git(dir, "rev-parse", "HEAD").trim();
    write(dir, KEPT, shown); commit(dir);
    rmSync(join(dir, KEPT));
    const gone = commit(dir);
    assert.deepEqual(withheldToSend(dir, gone), { pairs: [], records: [], heldBack: [], gone: [] });
    assert.deepEqual(withheldToSend(dir, first).gone, []);
    write(dir, KEPT, shown);
    assert.deepEqual(withheldToSend(dir, commit(dir)).gone, []);
  });

  it("attack: history that can't be read sends nothing", () => {
    const { dir } = museum("gone-cut");
    assert.throws(() => withheldToSend(dir, "0".repeat(40)));
  });
});
