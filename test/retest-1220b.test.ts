/**
 * Independent retest of main at 09b3d01 (2026-12-20), findings 1, 2 and 5 (the check text). Each test names the attack.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });

describe("retest of 09b3d01: token, operator push, check text", () => {
  let b: Box;
  let dir: string;
  let owner: ReturnType<typeof client>;
  let operator: ReturnType<typeof client>;
  let family: ReturnType<typeof client>;
  let atLaptop = true;
  const bare = join(tmp("retest-b-remote"), "r.git");
  const hits: string[] = [];

  before(async () => {
    dir = freshMuseum("retest-1220b");
    write(dir, "src/model/records/r-0001.json", { id: "r-0001", kind: "document", title: "Public one", held: true, status: "verified", passages: [{ id: "p1", text: "Open words." }] });
    write(dir, "src/model/records/r-0002.json", { id: "r-0002", kind: "object", title: "Private thing", held: true, status: "verified", visibility: "private", passages: [{ id: "p1", text: "Hidden." }] });
    write(dir, "src/model/records/r-0003.json", { id: "r-0003", kind: "document", title: "Last will and testament", held: true, status: "verified", passages: [{ id: "p1", text: "The last will and testament of someone." }] });
    write(dir, "src/model/links.json", [{ id: "ln-099", from: "r-0001", to: "r-0002", basis: "not a real basis", cites: [], curator: "A", date: "2026-12-16" }]);
    git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "fixture");
    mkdirSync(bare, { recursive: true });
    git(bare, "init", "-q", "--bare", "-b", "main");
    b = await box(dir, tmp("retest-1220b-state"), { thisComputer: () => atLaptop, repoVisibility: async (r) => { hits.push(r); return "private"; } });
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    await owner.req("tier-set", { tier: "operator", passcode: "operator passcode ok" });
    await owner.req("tier-set", { tier: "family", passcode: "family passcode ok" });
    operator = client(b.url);
    await operator.req("login", { passcode: "operator passcode ok", name: "Op" });
    family = client(b.url);
    await family.req("login", { passcode: "family passcode ok", name: "Fam" });
    assert.equal((await owner.req("remote", { repo: bare, token: "github_pat_ZXQSAVEDTOKEN" })).body.ok, true);
  });
  after(() => b.server.close());

  it("1: an operator can't point the sync remote at a server of their own, nor ask for a pull that would send it the saved token", async () => {
    const r = await operator.req("remote", { repo: "http://127.0.0.1:9/evil.git" });
    assert.equal(r.status, 403, JSON.stringify(r.body));
    const pull = await operator.req("sync", { action: "pull" });
    assert.equal(pull.status, 403);
    assert.equal((await family.req("remote", { repo: "http://127.0.0.1:9/evil.git" })).status, 403);
    assert.equal((await owner.req("state")).body.git.repo, bare, "the remote is still the owner's");
  });

  it("1: the owner away from the laptop can't change where it goes either", async () => {
    atLaptop = false;
    try {
      assert.equal((await owner.req("remote", { repo: "http://127.0.0.1:9/evil.git" })).status, 403);
      assert.equal((await owner.req("sync", { action: "pull" })).status, 403);
    } finally { atLaptop = true; }
  });

  it("1: a saved token belongs to its repository: a different repository without a new token starts with none", async () => {
    assert.equal((await owner.req("state")).body.git.token, true);
    await owner.req("remote", { repo: "someone/else" });
    assert.equal((await owner.req("state")).body.git.token, false, "the old token was not carried to the new remote");
    await owner.req("remote", { repo: bare });
  });

  it("2: the operator can't push past an undecided record by saying 'I've looked'", async () => {
    const p = await operator.req("sync", { action: "push", exposureOk: true });
    assert.equal(p.status, 403, JSON.stringify(p.body));
    assert.throws(() => git(bare, "rev-parse", "--verify", "main"), "nothing reached the remote");
    const own = await owner.req("sync", { action: "push" });
    assert.equal(own.body.needsExposure, true, "the owner's own push is still refused until they decide");
  });

  it("3: the check's problem lines never quote a private record or a link to one, to the family, the operator or the owner away from the laptop", async () => {
    const seen = async (c: ReturnType<typeof client>) => JSON.stringify((await c.req("state")).body.check);
    const full = await seen(owner);
    assert.match(full, /ln-099|r-0002/, "control: the owner at the laptop does get the problem (so the test can fail)");
    for (const c of [family, operator]) { const t = await seen(c); assert.ok(!/ln-099|r-0002/.test(t), t); }
    atLaptop = false;
    try { const t = await seen(owner); assert.ok(!/ln-099|r-0002/.test(t), t); } finally { atLaptop = true; }
  });
});
