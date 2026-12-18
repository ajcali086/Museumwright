/**
 * Overseer re-attack of the privacy fixes (2026-12-18): MW-OVS-006 (an owner
 * passcode sign-in away from the laptop counted as "at the laptop"),
 * MW-OVS-005-B (`here` was loopback only), MW-OVS-007 (`mw sync` pushed with
 * no check), MW-OVS-008 (commit subjects reached limited sessions).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, MW, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const TITLE = "ZXQ-OVS-TITLE-5501";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });

describe("the owner at the laptop is on this computer", () => {
  let b: Box;
  let dir: string;
  let bare: string;
  let atThisComputer = true;
  let owner: ReturnType<typeof client>;

  before(async () => {
    dir = freshMuseum("ovs006");
    write(dir, "src/model/records/r-0001.json", { id: "r-0001", kind: "document", title: "A public record", held: true, status: "verified", passages: [{ id: "p1", text: "Open words." }] });
    const claim = { claim_a: { span: "r-0001#p1", quote: "Open" }, claim_b: { span: "r-0001#p1", quote: "words" }, status: "standing", opened_by: "A", opened_on: "2026-12-16" };
    write(dir, "src/model/both-stand/unrel.json", { id: "unrel", title: TITLE, ...claim, released: false });
    git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", `Both stand: ${TITLE}`);
    bare = join(tmp("ovs006-remote"), "remote.git");
    mkdirSync(bare, { recursive: true });
    git(bare, "init", "-q", "--bare", "-b", "main");
    git(dir, "remote", "add", "origin", bare);
    b = await box(dir, tmp("ovs006-state"), { thisComputer: () => atThisComputer });
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
  });
  after(() => b.server.close());

  it("a passcode sign-in away from the laptop gets the limited read, export and routes (an owner sign-in from another computer)", async () => {
    atThisComputer = true;
    assert.ok(JSON.stringify((await owner.req("state")).body.bothStand).includes(TITLE), "at the laptop it reads everything");
    assert.equal((await owner.req("both-stand-agenda")).status, 200);
    atThisComputer = false;
    try {
      const st = (await owner.req("state")).body;
      assert.ok(!JSON.stringify(st).includes(TITLE), "state carries no unreleased title");
      assert.equal((await owner.req("both-stand-agenda")).status, 403);
      assert.equal((await owner.req("faces")).status, 403);
      const x = await owner.req("export");
      assert.equal(x.status, 200);
      const f = join(tmp("ovs006-x"), "x.tgz");
      writeFileSync(f, Buffer.from(x.body as ArrayBuffer));
      const listing = execFileSync("tar", ["-tzf", f], { encoding: "utf8" });
      assert.ok(!listing.includes("both-stand/unrel.json"), "the export away from the laptop is the shareable copy");
      assert.equal(st.here, false);
    } finally { atThisComputer = true; }
  });

  it("the laptop reached by its own network address is not told to pair (here is this computer, not only loopback)", async () => {
    atThisComputer = true;
    assert.equal((await owner.req("state")).body.here, true);
  });

  it("the history list doesn't carry what is withheld (a commit subject naming an unreleased entry)", async () => {
    atThisComputer = true;
    assert.ok(JSON.stringify((await owner.req("state")).body.git.log).includes(TITLE), "the owner at the laptop sees subjects");
    atThisComputer = false;
    try {
      const st = (await owner.req("state")).body;
      assert.ok(!JSON.stringify(st.git).includes(TITLE));
      assert.ok(st.git.log.length > 0 && st.git.log.every((c: { hash: string; subject: string }) => c.hash && c.subject === "A saved change"));
      assert.deepEqual(st.git.dirty, []);
    } finally { atThisComputer = true; }
  });

  it("mw sync never sends what the owner keeps private to a public repository (a push by command line)", () => {
    const sync = (visibility: string, ...extra: string[]) => spawnSync(process.execPath, [MW, "sync", "--museum", dir, ...extra], { encoding: "utf8", env: { ...process.env, MW_REPO_VISIBILITY_FOR_TESTS: visibility } });
    const pub = sync("public");
    assert.notEqual(pub.status, 0, pub.stdout + pub.stderr);
    assert.match(pub.stdout + pub.stderr, /public repository/);
    assert.equal(spawnSync("git", ["rev-parse", "--verify", "main"], { cwd: bare }).status === 0, false, "nothing reached the remote");
    const unknown = sync("unknown");
    assert.notEqual(unknown.status, 0);
    assert.equal(spawnSync("git", ["rev-parse", "--verify", "main"], { cwd: bare }).status === 0, false);
    const ok = sync("private");
    assert.equal(ok.status, 0, ok.stdout + ok.stderr);
    assert.equal(spawnSync("git", ["rev-parse", "--verify", "main"], { cwd: bare }).status, 0, "a private repository receives it");
  });
});
