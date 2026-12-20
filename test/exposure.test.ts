/**
 * 0.1.16 retest, URGENT (2026-12-20): the visitor view carried 158 unverified
 * records (family children, a will, a dog tag, an address, a plate) with no
 * Site warning. Each test names the way it would leak. Privacy is NOT green
 * until an independent retest passes; these only show the gate holds here.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, tmp, MW } from "./helpers.ts";
import { exposure, sensitiveKinds } from "../src/serve/exposure.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });

describe("records nobody decided on never reach the visitor view silently", () => {
  let b: Box;
  let dir: string;
  let bare: string;
  let owner: ReturnType<typeof client>;
  before(async () => {
    dir = freshMuseum("exposure");
    write(dir, "src/model/records/r-0001.json", { id: "r-0001", kind: "document", title: "Verified plain", held: true, status: "verified", passages: [{ id: "p1", text: "A mill." }] });
    write(dir, "src/model/records/r-0002.json", { id: "r-0002", kind: "document", title: "Her children, named", held: true, status: "unverified", passages: [{ id: "p1", text: "Her daughter Ann, age 6." }] });
    write(dir, "src/model/records/r-0003.json", { id: "r-0003", kind: "document", title: "Letter", held: true, status: "verified", passages: [{ id: "p1", text: "Send it to 14 Maple Street." }] });
    write(dir, "src/model/records/r-0004.json", { id: "r-0004", kind: "document", title: "Unverified but looked at", held: true, status: "unverified", visibility: "public", passages: [{ id: "p1", text: "Fine." }] });
    git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "fixture");
    bare = join(tmp("exposure-remote"), "remote.git");
    mkdirSync(bare, { recursive: true });
    git(bare, "init", "-q", "--bare", "-b", "main");
    b = await box(dir, tmp("exposure-state"), { repoVisibility: async () => "private" });
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    assert.equal((await owner.req("remote", { repo: bare })).body.ok, true);
  });
  after(() => b.server.close());

  it("names what may be sensitive, and only proposes", () => {
    assert.deepEqual(sensitiveKinds("Her daughter Ann"), ["a child or minor"]);
    assert.ok(sensitiveKinds("the last will and testament").includes("a will or estate paper"));
    assert.ok(sensitiveKinds("dog tag 12345").includes("a dog tag or service number"));
    assert.ok(sensitiveKinds("14 Maple Street").includes("an address"));
    assert.ok(sensitiveKinds("license plate").includes("a licence plate"));
    assert.deepEqual(sensitiveKinds("A mill by the river."), []);
  });

  it("unverified records with no visibility of their own are held off the visitor view; only verified sensitive ones are undecided", () => {
    const e = exposure(dir);
    assert.deepEqual(e.heldBack.map((x) => x.id), ["r-0002"]);
    assert.deepEqual(e.undecided.map((x) => x.id), ["r-0003"]);
    assert.equal(e.publicNow, 3);
  });

  it("the visitor view itself leaves out the unverified record before anyone decides anything (the 158 on the visitor view)", () => {
    execFileSync(process.execPath, ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", join(dir, "scripts/build-public.ts")], { cwd: dir, stdio: "pipe" });
    const ids = JSON.parse(readFileSync(join(dir, "public/data/museum.json"), "utf8")).records.map((x: { id: string }) => x.id);
    assert.ok(!ids.includes("r-0002"), "unverified, no visibility: not published");
    assert.ok(ids.includes("r-0001") && ids.includes("r-0004"), "verified, and explicitly public: published");
  });

  it("the Site screen is told, so the warning shows even while the site is not built", async () => {
    const s = (await owner.req("state")).body;
    assert.equal(s.site.exposure.undecided.length, 1);
    assert.equal(s.site.exposure.heldBack.length, 1);
  });

  it("a push is refused while records are undecided (the unverified family papers sent to GitHub)", async () => {
    const r = await owner.req("sync", { action: "push" });
    assert.equal(r.body.ok, false, JSON.stringify(r.body));
    assert.equal(r.body.needsExposure, true);
    assert.match(r.body.refusal, /1 verified record nobody has decided on/);
    assert.throws(() => git(bare, "rev-parse", "--verify", "main"), "nothing reached the remote");
  });

  it("the command line refuses too, unless told", () => {
    const r = spawnSync(process.execPath, [MW, "sync", "--museum", dir], { encoding: "utf8" });
    assert.notEqual(r.status, 0);
    assert.match(r.stdout + r.stderr, /nobody has decided on/);
    assert.match(r.stdout + r.stderr, /exposure-ok/);
  });

  it("only the owner decides, and keeping them off hides them from the visitor view and unblocks the push", async () => {
    const fam = client(b.url);
    await owner.req("tier-set", { tier: "family", passcode: "family passcode ok" });
    const f = await fam.req("login", { passcode: "family passcode ok" });
    void f;
    const no = await fam.req("visibility-many", { ids: ["r-0003"], visibility: "public" });
    assert.notEqual(no.status, 200);
    const r = await owner.req("visibility-many", { ids: ["r-0003"], visibility: "private" });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    assert.equal(JSON.parse(readFileSync(join(dir, "src/model/records/r-0003.json"), "utf8")).visibility, "private");
    assert.equal(exposure(dir).undecided.length, 0);
    const slice = JSON.parse(readFileSync(join(dir, "public/data/museum.json"), "utf8"));
    assert.ok(!slice.records.some((x: { id: string }) => x.id === "r-0003"), "the kept-off record is not on the visitor view");
    const p = await owner.req("sync", { action: "push" });
    assert.equal(p.body.ok, true, JSON.stringify(p.body));
  });

  it("saying 'I looked' (marking public) also decides, and a record the owner left unmarked after a new import is caught again", async () => {
    write(dir, "src/model/records/r-0009.json", { id: "r-0009", kind: "document", title: "New import", held: true, status: "verified", passages: [{ id: "p1", text: "The car's licence plate is on file." }] });
    git(dir, "add", "-A"); git(dir, "commit", "-qm", "import");
    assert.deepEqual(exposure(dir).undecided.map((x) => x.id), ["r-0009"]);
    assert.equal((await owner.req("sync", { action: "push" })).body.needsExposure, true);
    assert.equal((await owner.req("sync", { action: "push", exposureOk: true })).body.ok, true);
  });

  it("a saved GitHub token is never sent back to the page, and a classic one is called broad (the prefilled, broad token)", async () => {
    const SECRET = "ghp_ZXQSECRETTOKEN0000000000000000000001";
    const r = await owner.req("remote", { repo: bare, token: SECRET });
    assert.match(r.body.summary, /classic token/);
    const st = JSON.stringify((await owner.req("state")).body);
    assert.ok(!st.includes(SECRET), "the token is not in the state the page gets");
    assert.equal(JSON.parse(st).git.tokenKind, "classic");
    assert.equal((await owner.req("remote", { repo: bare, token: "" })).body.ok, true);
    const fine = await owner.req("remote", { repo: bare, token: "github_pat_ZXQ" });
    assert.doesNotMatch(fine.body.summary, /classic/);
  });
});
