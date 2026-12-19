/**
 * Sealed storage for Both Stand entries (independent privacy attack findings 2
 * and 4; Shuck's ruling 2026-12-18): an entry that is not released, or has a
 * sealed side, lives in the vault, never in the museum's files or git. Each
 * test names the way it would leak.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";
import { withheld } from "../src/serve/withheld.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const PRIV = "ZXQ-SEALED-PAIR-9911";
const LEGACY = "ZXQ-LEGACY-PAIR-9912";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });
const walk = (d: string): string[] => readdirSync(d).flatMap((n) => (n === ".git" ? [] : statSync(join(d, n)).isDirectory() ? walk(join(d, n)) : [join(d, n)]));

describe("private Both Stand entries live in sealed storage", () => {
  let b: Box;
  let dir: string;
  let owner: ReturnType<typeof client>;
  const everyByte = (): string[] => {
    const out = walk(dir).filter((f) => !f.includes("/private/")).map((f) => readFileSync(f).toString("latin1"));
    for (const o of git(dir, "cat-file", "--batch-all-objects", "--batch-check=%(objectname)").split("\n").filter(Boolean)) out.push(execFileSync("git", ["cat-file", "-p", o], { cwd: dir, maxBuffer: 1 << 28 }).toString("latin1"));
    return out;
  };
  const sealedOnDisk = () => (existsSync(join(dir, "private/both-stand")) ? readdirSync(join(dir, "private/both-stand")) : []);
  const gitEntries = () => (existsSync(join(dir, "src/model/both-stand")) ? readdirSync(join(dir, "src/model/both-stand")).filter((f) => f.endsWith(".json")) : []);
  let legacyId = "legacy";
  const mine = async (id: string) => (((await owner.req("state")).body.bothStand ?? []) as { id: string; [k: string]: any }[]).find((p) => p.id === id);

  before(async () => {
    dir = freshMuseum("sealed-pairs");
    write(dir, "src/model/records/r-0001.json", { id: "r-0001", kind: "document", title: "A public record", held: true, status: "verified", passages: [{ id: "p1", text: "Open words here." }] });
    const claim = { claim_a: { span: "r-0001#p1", quote: "Open" }, claim_b: { span: "r-0001#p1", quote: "words" }, status: "standing", opened_by: "A", opened_on: "2026-12-16" };
    write(dir, "src/model/both-stand/legacy.json", { id: "legacy", title: LEGACY, ...claim, released: false });
    write(dir, "src/model/both-stand/pub.json", { id: "pub", title: "Public pair", ...claim, released: true });
    git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "fixture");
    b = await box(dir, tmp("sealed-pairs-state"));
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    await owner.req("tier-set", { tier: "operator", passcode: "operator passcode ok" });
  });
  after(() => b.server.close());

  it("an entry already in git is listed, then moved only on confirmation (a private entry left in git)", async () => {
    const st = (await owner.req("state")).body;
    assert.deepEqual(st.sealedMove, { canSeal: true, waiting: ["legacy"] });
    assert.equal(withheld(dir).pairs.length, 1, "it counts as withheld while it sits in git");
    const prev = await owner.req("both-stand-seal-move", { preview: true });
    assert.equal(prev.body.preview, true, prev.status + " " + JSON.stringify(prev.body));
    assert.deepEqual(gitEntries().sort(), ["legacy.json", "pub.json"], "a preview moves nothing");
    const r = await owner.req("both-stand-seal-move", {});
    assert.equal(r.body.ok, true, r.status + " " + JSON.stringify(r.body));
    assert.match(r.body.summary, /history/);
    assert.deepEqual(gitEntries(), ["pub.json"]);
    assert.equal(sealedOnDisk().length, 1);
    assert.match(sealedOnDisk()[0], /^bs-[0-9a-f]{12}\.json$/, "the sealed file is named by chance, not by the title's slug");
    assert.equal(withheld(dir).pairs.length, 0, "nothing private is left in the museum's files");
    const moved = (((await owner.req("state")).body.bothStand ?? []) as { id: string; title: string }[]).find((p) => p.title === LEGACY);
    assert.ok(moved, "the owner still reads it");
    legacyId = moved!.id;
    assert.match(legacyId, /^bs-[0-9a-f]{12}$/);
    assert.equal((await owner.req("both-stand-seal-move", {})).status, 409, "nothing waits any more");
  });

  it("sealed bytes are not readable on disk, and no later commit or working file carries the title (a private pair in the working tree)", () => {
    const raw = readFileSync(join(dir, `private/both-stand/${legacyId}.json`)).toString("latin1");
    assert.ok(!raw.includes(LEGACY), "sealed on disk");
    const added = git(dir, "show", "HEAD").split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++"));
    assert.ok(!added.some((l) => l.includes(LEGACY)), "the move commit adds nothing that carries the entry");
    for (const t of walk(dir).filter((f) => !f.includes("/private/")).map((f) => readFileSync(f).toString("latin1"))) assert.ok(!t.includes(LEGACY), "in a working file");
  });

  it("only the owner at the laptop reads a sealed entry: operator, signed-out and public site get nothing (a sealed entry over the wire)", async () => {
    const op = client(b.url);
    assert.equal((await op.req("passcode", { passcode: "operator passcode ok", tier: "operator" })).status < 500, true);
    const anon = client(b.url);
    assert.ok(!JSON.stringify((await anon.req("state")).body).includes(LEGACY));
    const opState = JSON.stringify((await op.req("state")).body);
    assert.ok(!opState.includes(LEGACY), "operator state");
    const pub = join(dir, "public/data/museum.json");
    assert.ok(!existsSync(pub) || !readFileSync(pub, "utf8").includes(LEGACY), "public slice");
  });

  it("release writes the entry to git, take-back removes it again and seals it", async () => {
    // Re-file the legacy entry as releasable: it is a plain pair with no sealed side.
    const rel = await owner.req("both-stand-release", { id: legacyId, released: true });
    assert.equal(rel.body.ok, true, JSON.stringify(rel.body));
    assert.ok(gitEntries().includes(`${legacyId}.json`), "released: it is public, so it is in git");
    assert.deepEqual(sealedOnDisk().filter((f) => f === `${legacyId}.json`), [], "and no longer sealed");
    assert.ok(readFileSync(join(dir, "public/data/museum.json"), "utf8").includes(LEGACY));
    const back = await owner.req("both-stand-release", { id: legacyId, released: false });
    assert.equal(back.body.ok, true, JSON.stringify(back.body));
    assert.ok(!gitEntries().includes(`${legacyId}.json`), "taken back: out of the museum's files");
    assert.deepEqual(sealedOnDisk(), [`${legacyId}.json`]);
    assert.ok(!readFileSync(join(dir, "public/data/museum.json"), "utf8").includes(LEGACY));
    assert.equal((await mine(legacyId))?.released, false);
  });

  it("an export and a push never carry the sealed entry's contents (a sealed entry in an export)", async () => {
    const r = await owner.req("export?shareable=1");
    assert.equal(r.status, 200);
    const file = join(tmp("sealed-x"), "x.tar.gz");
    writeFileSync(file, Buffer.from(r.body as ArrayBuffer));
    const out = tmp("sealed-y");
    execFileSync("tar", ["-xzf", file, "-C", out]);
    assert.equal(spawnSync("grep", ["-rl", LEGACY, out], { encoding: "utf8" }).stdout.trim(), "", "shareable export");
    assert.equal(withheld(dir).pairs.length, 0, "nothing left for a push to refuse over");
  });
});
