/**
 * MW-OVS-018, the deploy side (Andrew, 2026-12-21: "uploads out, deploy"). A museum made before the change keeps its held files in
 * public/images/uploads, which the host publishes, kept-off records' files included. The Desk's "Move held files out of public/"
 * lists every file it will move, writes nothing on a preview, refuses while the museum's build can't copy the files back, and,
 * confirmed, moves them to media/uploads, repoints the records, has git ignore public/images/uploads, and the next build publishes
 * only what a visitor may see.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, run, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });
const base = { rights_holder: "unknown", held: true, credit: "", kind: "document" };
const snapshot = (dir: string) => git(dir, "status", "--porcelain", "--ignored") + git(dir, "rev-parse", "HEAD") + readdirSync(join(dir, "public/images/uploads")).sort().join(",");

/** A museum laid out the way 0.1.17 made them: held files in public/images/uploads, committed. */
function oldMuseum(name: string) {
  const dir = freshMuseum(name);
  rmSync(join(dir, "media"), { recursive: true, force: true });
  rmSync(join(dir, "public/images/uploads"), { recursive: true, force: true });
  mkdirSync(join(dir, "public/images/uploads"), { recursive: true });
  writeFileSync(join(dir, "public/images/uploads/.gitkeep"), "");
  writeFileSync(join(dir, ".gitignore"), readFileSync(join(dir, ".gitignore"), "utf8").replace(/^#.*media\/uploads.*\n^public\/images\/uploads\/\n/m, ""));
  write(dir, "src/model/records/r-0001.json", { ...base, status: "verified", id: "r-0001", title: "Letter", media: ["public/images/uploads/r-0001.txt"], passages: [{ id: "p1", text: "shown words" }] });
  write(dir, "src/model/records/r-0002.json", { ...base, status: "unverified", id: "r-0002", title: "Diary", media: ["public/images/uploads/r-0002.txt"], passages: [{ id: "p1", text: "held words" }] });
  writeFileSync(join(dir, "public/images/uploads/r-0001.txt"), "SHOWN-FILE\n");
  writeFileSync(join(dir, "public/images/uploads/r-0002.txt"), "HELD-FILE\n");
  const seq = JSON.parse(readFileSync(join(dir, "meta/sequences.json"), "utf8"));
  seq.record.next = 3;
  write(dir, "meta/sequences.json", seq);
  assert.equal(run(dir, "scripts/check-model.ts").code, 0);
  run(dir, "scripts/build-public.ts");
  git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "an old museum");
  return dir;
}

describe("moving held files out of public/", () => {
  let dir: string;
  let b: Box;
  let owner: ReturnType<typeof client>;

  before(async () => {
    dir = oldMuseum("uploads-move");
    b = await box(dir, tmp("uploads-move-state"));
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
  });
  after(() => b?.server.close());

  it("before the move, the old layout still publishes the held-off file, and the build says so", () => {
    assert.ok(existsSync(join(dir, "public/images/uploads/r-0002.txt")));
    assert.match(run(dir, "scripts/build-public.ts").out, /kept off the visitor view sit in public\/images\/uploads/);
  });

  it("the Site screen's state says the move is needed", async () => {
    const st = (await owner.req("state")).body as { site: { uploads: { needed: boolean; files: number; records: number; toolsReady: boolean } } };
    assert.deepEqual(st.site.uploads, { needed: true, files: 2, records: 2, toolsReady: true });
  });

  it("refuses while the museum's build can't copy the files back", async () => {
    const f = join(dir, "scripts/build-public.ts");
    const was = readFileSync(f, "utf8");
    writeFileSync(f, was.slice(0, was.indexOf("// MW-OVS-018")));
    git(dir, "commit", "-qam", "an older build");
    const r = await owner.req("uploads-move", { preview: true });
    assert.equal(r.status, 409);
    assert.match(String((r.body as { refusal?: string; error?: string }).refusal ?? JSON.stringify(r.body)), /Update the museum's tools first/);
    writeFileSync(f, was);
    git(dir, "commit", "-qam", "the build back");
  });

  it("a preview lists every file that will move and changes nothing", async () => {
    const before = snapshot(dir);
    const r = await owner.req("uploads-move", { preview: true });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    const diff = (r.body as { diff: { path: string; after: string | null }[] }).diff;
    for (const f of ["r-0001.txt", "r-0002.txt"]) assert.ok(diff.some((d) => d.path === `media/uploads/${f}` && d.after === `(moved here from public/images/uploads/${f})`), f);
    assert.ok(diff.some((d) => d.path === "src/model/records/r-0002.json" && String(d.after).includes('"media/uploads/r-0002.txt"')));
    assert.ok(diff.some((d) => d.path === ".gitignore" && String(d.after).includes("public/images/uploads/")));
    assert.equal(snapshot(dir), before);
  });

  it("confirmed, it moves the files, repoints the records, and the build publishes only what visitors may see", async () => {
    const r = await owner.req("uploads-move", {});
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal((r.body as { ok: boolean }).ok, true, JSON.stringify(r.body));
    assert.equal(readFileSync(join(dir, "media/uploads/r-0002.txt"), "utf8"), "HELD-FILE\n");
    assert.deepEqual(JSON.parse(readFileSync(join(dir, "src/model/records/r-0001.json"), "utf8")).media, ["media/uploads/r-0001.txt"]);
    assert.equal(readFileSync(join(dir, "public/images/uploads/r-0001.txt"), "utf8"), "SHOWN-FILE\n");
    assert.ok(!existsSync(join(dir, "public/images/uploads/r-0002.txt")), "the held-off file is still where the host publishes");
    const tracked = git(dir, "ls-files");
    assert.match(tracked, /^media\/uploads\/r-0002\.txt$/m);
    assert.doesNotMatch(tracked, /^public\/images\/uploads\//m);
    assert.equal(git(dir, "status", "--porcelain"), "");
    assert.equal(run(dir, "scripts/check-model.ts").code, 0);
  });

  it("the box still shows the shown file and refuses the held-off one", async () => {
    assert.equal((await fetch(`${b.url}/images/uploads/r-0001.txt`)).status, 200);
    const r = await fetch(`${b.url}/images/uploads/r-0002.txt`);
    assert.ok(!(r.status === 200 && (await r.text()).includes("HELD")));
  });

  it("there is nothing left to move", async () => {
    const st = (await owner.req("state")).body as { site: { uploads: { needed: boolean } } };
    assert.equal(st.site.uploads.needed, false);
    assert.equal((await owner.req("uploads-move", { preview: true })).status, 409);
  });
});

describe("a new museum starts with held files outside public/", () => {
  it("init makes media/uploads, and git ignores public/images/uploads", () => {
    const dir = freshMuseum("uploads-new");
    assert.ok(existsSync(join(dir, "media/uploads/.gitkeep")));
    assert.match(readFileSync(join(dir, ".gitignore"), "utf8"), /^public\/images\/uploads\/$/m);
    assert.ok(!existsSync(join(dir, "public/images/uploads/.gitkeep")));
    void renameSync;
  });
});
