/**
 * Forced kill (Gate 1, criterion 7; run 2026-12-21, docs/forced-kill-2026-12-21.md). A box killed between `git add` and `git commit`
 * left its half-made change staged, and the Desk's Discard (`git checkout -- .`, which restores from the index) couldn't take it away:
 * every later write was refused until a git command by hand. A kill inside a git command also left .git/index.lock, which survived a
 * restart, and Discard then still ran `git clean`, deleting the new files while the edited records stayed. Fixed on Andrew's word:
 * Discard resets the index too, stops and says so when it can't, and a lock left by a dead git is cleared.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "forced kill recovery ok";
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });
const status = (dir: string) => git(dir, "status", "--porcelain").trim();
const LETTER = "src/model/records/r-0001.json";

function museum() {
  const dir = freshMuseum("fk-recovery");
  writeFileSync(join(dir, LETTER), JSON.stringify({ id: "r-0001", kind: "document", title: "Letter", rights_holder: "unknown", held: true, credit: "", status: "verified", passages: [{ id: "p1", text: "kept words" }] }, null, 2) + "\n");
  const seq = JSON.parse(readFileSync(join(dir, "meta/sequences.json"), "utf8"));
  seq.record.next = 2;
  writeFileSync(join(dir, "meta/sequences.json"), JSON.stringify(seq, null, 2) + "\n");
  git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "a museum");
  return dir;
}
/** What a write killed between `git add` and `git commit` leaves: an edited record and a new file, both staged. */
function halfMade(dir: string) {
  writeFileSync(join(dir, LETTER), readFileSync(join(dir, LETTER), "utf8").replace("kept words", "HALF-MADE"));
  writeFileSync(join(dir, "media/uploads/r-0001.txt"), "HALF-MADE COPY\n");
  git(dir, "add", "-A");
}
const lockAged = (dir: string, secondsAgo: number) => {
  const lock = join(dir, ".git/index.lock");
  writeFileSync(lock, "");
  const t = Date.now() / 1000 - secondsAgo;
  utimesSync(lock, t, t);
  return lock;
};

describe("the Desk gets back to the last commit after a forced kill", () => {
  let dir: string;
  let b: Box;
  let owner: ReturnType<typeof client>;
  let head: string;

  before(async () => {
    dir = museum();
    head = git(dir, "rev-parse", "HEAD").trim();
    b = await box(dir, tmp("fk-recovery-state"));
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
  });
  after(() => b?.server.close());

  it("kill between git add and git commit: Discard takes the staged change away", async () => {
    halfMade(dir);
    assert.notEqual(status(dir), "");
    const r = await owner.req("discard", {});
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(status(dir), "", "nothing staged or changed is left");
    assert.match(readFileSync(join(dir, LETTER), "utf8"), /kept words/);
    assert.ok(!existsSync(join(dir, "media/uploads/r-0001.txt")));
    assert.equal(git(dir, "rev-parse", "HEAD").trim(), head, "nothing was committed");
    const w = await owner.req("check", {});
    assert.equal(w.body.ok, true, JSON.stringify(w.body));
  });

  it("kill inside a git command: the lock it left is cleared and Discard works", async () => {
    halfMade(dir);
    const lock = lockAged(dir, 60);
    const r = await owner.req("discard", {});
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(!existsSync(lock), "the dead git's lock is gone");
    assert.equal(status(dir), "");
  });

  it("a lock a running git may hold is left alone, and Discard stops whole: it deletes nothing and says why", async () => {
    halfMade(dir);
    const lock = lockAged(dir, 0);
    const r = await owner.req("discard", {});
    assert.equal(r.status, 500);
    assert.match(String(r.body.error ?? r.body.refusal ?? JSON.stringify(r.body)), /Couldn't go back to the last commit, so nothing was changed/);
    assert.ok(existsSync(lock), "a fresh lock is not taken from a git that may be running");
    assert.ok(existsSync(join(dir, "media/uploads/r-0001.txt")), "no half-discard: the new file is not cleaned away while the edited record stays");
    assert.match(readFileSync(join(dir, LETTER), "utf8"), /HALF-MADE/);
    lockAged(dir, 60); // the git that held it is gone
    assert.equal((await owner.req("discard", {})).status, 200);
    assert.equal(status(dir), "");
  });

  it("a box started after the kill clears the lock it finds, so its first write works", async () => {
    const lock = lockAged(dir, 60);
    const b2 = await box(dir, tmp("fk-recovery-state-2"));
    try {
      assert.ok(!existsSync(lock));
    } finally {
      b2.server.close();
    }
  });
});
