/**
 * Independent privacy attack, findings 2 and 4 (2026-12-18): the museum's git
 * history and its export carry unreleased and sealed Both Stand entries (and
 * private records) verbatim. Each test names the way it would leak: a push to a
 * public repository, a push to one we can't read, an export handed to someone
 * other than the owner, a "shareable" export that isn't.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";
import { anyWithheld, withheld } from "../src/serve/withheld.ts";
import { weightCounts, weightWords, type Pair } from "../src/serve/bothstand.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const UNREL = "ZXQ-UNRELEASED-7701";
const SEAL = "ZXQ-SEALEDENTRY-7702";
const PRIV = "ZXQ-PRIVATEREC-7703";
const PUB = "Released and public entry";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });

describe("what rides the repository and the export", () => {
  let b: Box;
  let dir: string;
  let bare: string;
  let owner: ReturnType<typeof client>;
  let visibility: "public" | "private" | "unknown" = "public";
  const asked: string[] = [];
  const listing = async (c: ReturnType<typeof client>, q = "") => {
    const r = await c.req(`export${q}`);
    assert.equal(r.status, 200);
    const file = join(tmp("withheld-x"), "x.tar.gz");
    writeFileSync(file, Buffer.from(r.body as ArrayBuffer));
    const out = tmp("withheld-y");
    execFileSync("tar", ["-xzf", file, "-C", out]);
    const hit = spawnSync("grep", ["-rl", "-e", "ZXQ-", out], { encoding: "utf8" }).stdout;
    return hit.split("\n").filter(Boolean).concat(execFileSync("tar", ["-tzf", file], { encoding: "utf8" }).split("\n"));
  };

  before(async () => {
    dir = freshMuseum("withheld");
    write(dir, "src/model/records/r-0001.json", { id: "r-0001", kind: "document", title: "A public record", held: true, status: "verified", passages: [{ id: "p1", text: "Open words." }] });
    write(dir, "src/model/records/r-0002.json", { id: "r-0002", kind: "document", title: PRIV, held: true, status: "verified", visibility: "private", passages: [{ id: "p1", text: "Hidden." }] });
    const claim = { claim_a: { span: "r-0001#p1", quote: "Open" }, claim_b: { span: "r-0001#p1", quote: "words" }, status: "standing", opened_by: "A", opened_on: "2026-12-16" };
    write(dir, "src/model/both-stand/pub.json", { id: "pub", title: PUB, ...claim, released: true });
    write(dir, "src/model/both-stand/unrel.json", { id: "unrel", title: UNREL, ...claim, released: false });
    write(dir, "src/model/both-stand/seal.json", { id: "seal", title: SEAL, ...claim, claim_b: { span: "sealed:cr-abcdef123456" }, sealed_sides: ["b"], released: false });
    git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "fixture");
    bare = join(tmp("withheld-remote"), "remote.git");
    mkdirSync(bare, { recursive: true });
    git(bare, "init", "-q", "--bare", "-b", "main");
    b = await box(dir, tmp("withheld-state"), { repoVisibility: async (r) => { asked.push(r); return visibility; } });
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    await owner.req("tier-set", { tier: "operator", passcode: "operator passcode ok" });
    await owner.req("tier-set", { tier: "family", passcode: "family passcode ok" });
    assert.equal((await owner.req("remote", { repo: bare })).body.ok, true);
  });
  after(() => b.server.close());

  it("finds exactly what the museum keeps private", () => {
    const w = withheld(dir);
    assert.deepEqual(w.pairs.sort(), ["src/model/both-stand/seal.json", "src/model/both-stand/unrel.json"]);
    assert.deepEqual(w.records, ["src/model/records/r-0002.json"]);
    assert.equal(anyWithheld(w), true);
  });

  it("a push to a public repository is refused and nothing is sent (the private entries on a public remote)", async () => {
    visibility = "public";
    const r = await owner.req("sync", { action: "push" });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.match(r.body.refusal, /public repository/);
    assert.match(r.body.refusal, /2 Both Stand entries/);
    assert.ok(!r.body.refusal.includes(UNREL), "the refusal doesn't repeat what it protects");
    assert.throws(() => git(bare, "rev-parse", "--verify", "main"), "the remote has no commit");
  });

  it("a repository whose visibility can't be read needs the owner's word, and then sends (an unreadable remote)", async () => {
    visibility = "unknown";
    const r = await owner.req("sync", { action: "push" });
    assert.equal(r.body.needsConfirm, true, JSON.stringify(r.body));
    assert.equal(r.body.ok, false);
    assert.throws(() => git(bare, "rev-parse", "--verify", "main"));
    const ok = await owner.req("sync", { action: "push", confirmPrivate: true });
    assert.equal(ok.body.ok, true, JSON.stringify(ok.body));
    assert.ok(git(bare, "rev-parse", "main").trim());
  });

  it("a private repository is sent to without asking, and a public one stays refused once private things are only deleted (MW-OVS-047)", async () => {
    visibility = "private";
    await owner.req("note", { id: "r-0001", note: "one more" });
    assert.equal((await owner.req("sync", { action: "push" })).body.ok, true);
    // Deleted is not gone: the saved history a push sends still holds them.
    for (const f of ["unrel", "seal"]) git(dir, "rm", "-q", `src/model/both-stand/${f}.json`);
    git(dir, "rm", "-q", "src/model/records/r-0002.json");
    git(dir, "commit", "-qm", "nothing private");
    visibility = "public";
    const r = await owner.req("sync", { action: "push" });
    assert.equal(r.status, 409);
    assert.match(r.body.refusal, /3 private items you merged away, retired or deleted, still in its saved history/);
  });

  it("the owner's preservation copy is everything; the shareable copy and anyone else's export carry none of it (an export handed on)", async () => {
    // restore the private things for this check
    write(dir, "src/model/both-stand/unrel.json", { id: "unrel", title: UNREL, claim_a: { span: "r-0001#p1", quote: "Open" }, claim_b: { span: "r-0001#p1", quote: "words" }, status: "standing", opened_by: "A", opened_on: "2026-12-16", released: false });
    write(dir, "src/model/records/r-0002.json", { id: "r-0002", kind: "document", title: PRIV, held: true, status: "verified", visibility: "private", passages: [{ id: "p1", text: "Hidden." }] });
    git(dir, "add", "-A"); git(dir, "commit", "-qm", "private again");
    const full = (await listing(owner)).join("\n");
    assert.ok(full.includes("unrel.json") && full.includes("r-0002.json"), "the owner's own copy is whole");
    const shareable = (await listing(owner, "?shareable=1")).join("\n");
    assert.ok(!/ZXQ-|unrel\.json|r-0002\.json/.test(shareable), "the shareable copy still holds something private");
    // The copy renames every record ID (Shuck, 2026-12-21): the public record is there under its handle-shaped name.
    assert.ok(shareable.includes("pub.json") && /records\/r-[0-9a-z]{10}\.json/.test(shareable), "and still holds what is public");
    const op = client(b.url);
    assert.equal((await op.req("login", { passcode: "operator passcode ok", name: "Op" })).status, 200);
    assert.ok(!/ZXQ-|unrel\.json|r-0002\.json/.test((await listing(op)).join("\n")), "an operator's export holds something private");
  });
});

describe("evidence weight never counts a sealed side, however it is marked (finding 5)", () => {
  const ev = [{ claim: { span: "r-0002#p1" }, record: "r-0009", type: "supports" }];
  const base = { id: "x", title: "t", status: "standing", claim_a: { span: "r-0001#p1", quote: "a" } };
  it("a side listed in sealed_sides is not counted even when its span is not in the sealed form", () => {
    const p = { ...base, claim_b: { span: "r-0002#p1", quote: "b" }, sealed_sides: ["b"] } as unknown as Pair;
    assert.equal(weightCounts(p, "b", ev), null);
    assert.match(weightWords(p, "b", ev), /sealed with the register/);
    assert.notEqual(weightCounts(p, "a", ev), null, "the other side is still counted");
  });
  it("the sealed-reference form is still not counted", () => {
    assert.equal(weightCounts({ ...base, claim_b: { span: "sealed:cr-abcdef123456" } } as unknown as Pair, "b", ev), null);
  });
});
