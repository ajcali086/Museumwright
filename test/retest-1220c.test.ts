/**
 * Independent retest of main at 15c0a7e (2026-12-20): an unverified record is held off the visitor view, but a push to a
 * public repository carried it word for word (the overseer's case: an unverified "last will and testament").
 * Held-back records are treated like private ones whenever the repository is public.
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
const WILL = "ZXQ-LAST-WILL-AND-TESTAMENT";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });

describe("a public repository is never sent a held-back record", () => {
  let b: Box;
  let dir: string;
  let owner: ReturnType<typeof client>;
  let visibility: "public" | "private" | "unknown" = "public";
  const bare = join(tmp("retest-c-remote"), "r.git");
  before(async () => {
    dir = freshMuseum("retest-1220c");
    write(dir, "src/model/records/r-0001.json", { id: "r-0001", kind: "document", title: "Verified plain", held: true, status: "verified", passages: [{ id: "p1", text: "A mill." }] });
    write(dir, "src/model/records/r-0002.json", { id: "r-0002", kind: "document", title: WILL, held: true, status: "unverified", passages: [{ id: "p1", text: "The last will and testament of someone." }] });
    git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "fixture");
    mkdirSync(bare, { recursive: true });
    git(bare, "init", "-q", "--bare", "-b", "main");
    b = await box(dir, tmp("retest-1220c-state"), { repoVisibility: async () => visibility });
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    assert.equal((await owner.req("remote", { repo: bare })).body.ok, true);
  });
  after(() => b.server.close());

  it("the owner's push to a public repository is refused while an unverified record is held back (the unverified will)", async () => {
    const r = await owner.req("sync", { action: "push", exposureOk: true });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.match(r.body.refusal, /public repository/);
    assert.match(r.body.refusal, /1 unverified record kept off the visitor view/);
    assert.ok(!r.body.refusal.includes(WILL), "the refusal doesn't repeat what it protects");
    assert.throws(() => git(bare, "rev-parse", "--verify", "main"), "nothing reached the remote");
  });

  it("mw sync refuses the same push", () => {
    git(dir, "remote", "add", "cli", bare);
    const r = spawnSync(process.execPath, [MW, "sync", "--exposure-ok", "--museum", dir], { encoding: "utf8", env: { ...process.env, MW_REPO_VISIBILITY_FOR_TESTS: "public" } });
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /public repository[\s\S]*unverified record/);
    assert.throws(() => git(bare, "rev-parse", "--verify", "main"));
  });

  it("a shareable export leaves the held-back record out", async () => {
    const r = await owner.req("export?shareable=1");
    assert.equal(r.status, 200);
    const file = join(tmp("retest-c-x"), "x.tar.gz");
    writeFileSync(file, Buffer.from(r.body as ArrayBuffer));
    // The copy renames every ID (no sequential one leaves the box), so the records are told apart by what they say.
    const list = execFileSync("tar", ["-tzf", file], { encoding: "utf8" });
    const recs = list.split("\n").filter((f) => /src\/model\/records\/r-[0-9a-z]+\.json$/.test(f));
    assert.equal(recs.length, 1, list);
    const shown = execFileSync("tar", ["-xzOf", file, recs[0]], { encoding: "utf8" });
    assert.match(shown, /Verified plain/);
    assert.ok(!execFileSync("tar", ["-xzOf", file], { encoding: "utf8", maxBuffer: 1 << 26 }).includes(WILL), "the held-back record's words are nowhere in the copy");
  });

  it("once verified or marked public, the push goes (the owner's decision is the way through)", async () => {
    assert.equal((await owner.req("visibility-many", { ids: ["r-0002"], visibility: "private" })).body.ok, true);
    visibility = "private";
    const r = await owner.req("sync", { action: "push" });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
  });
});
