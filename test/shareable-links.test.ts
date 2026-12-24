/**
 * Links in the shareable copy (found by the build session beside the public/ links; S1; Andrew, 2026-12-22: "Fix shareable-copy deletion bug
 * next, ahead of backup date fix"). The copy is unpacked into a folder, and what is private is deleted from it. A committed link to a folder
 * elsewhere was followed, so the owner's own files there were deleted or rewritten. Now no link is ever put in that folder.
 * Data: SYNTHETIC (made-up names); every link leads to a throwaway folder.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { extractHead } from "../src/serve/git.ts";
import { shareableArchive, Unchecked } from "../src/serve/shareable.ts";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const TITLE = "The Quillfeather Letters";
const v = { rights_holder: "unknown", held: true, status: "verified", credit: "", kind: "document" };
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });
const commit = (dir: string) => { git(dir, "add", "-A"); git(dir, "commit", "-qm", "x", "--allow-empty"); };
function museum(name: string) {
  const dir = freshMuseum(name);
  writeFileSync(join(dir, "src/model/records/r-0001.json"), JSON.stringify({ ...v, id: "r-0001", title: "Mill ledger" }, null, 2) + "\n");
  writeFileSync(join(dir, "src/model/records/r-0009.json"), JSON.stringify({ ...v, id: "r-0009", title: TITLE, visibility: "private", media: ["media/uploads/r-0009.jpg"] }, null, 2) + "\n");
  mkdirSync(join(dir, "media/uploads"), { recursive: true });
  writeFileSync(join(dir, "media/uploads/r-0009.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]));
  git(dir, "init", "-q", "-b", "main"); commit(dir);
  return dir;
}
/** Someone's own folder, holding what the copy would delete (a mention, a private record's file) or rewrite (rows that name a private ID). */
function ownFolder() {
  const at = tmp("own");
  mkdirSync(join(at, "deep"));
  writeFileSync(join(at, "mine.txt"), `about ${TITLE}\n`);
  writeFileSync(join(at, "deep/rows.json"), JSON.stringify([{ id: "x", see: "r-0009" }, { id: "y" }]));
  writeFileSync(join(at, "r-0009.jpg"), "a photograph");
  writeFileSync(join(at, "r-0009.json"), JSON.stringify({ ...v, id: "r-0009", title: TITLE, visibility: "private" }));
  return at;
}
const all = (at: string): string[] => readdirSync(at, { recursive: true, encoding: "utf8" }).sort().map((f) => (lstatSync(join(at, f)).isDirectory() ? f : `${f}=${readFileSync(join(at, f), "utf8")}`));
const put = (dir: string, target: string, rel: string) => { rmSync(join(dir, rel), { recursive: true, force: true }); mkdirSync(dirname(join(dir, rel)), { recursive: true }); symlinkSync(target, join(dir, rel)); };
/** The museum's folder with its links kept as links, as an ordinary tar unpacks it. */
const asIs = (dir: string) => (into: string) => cpSync(dir, into, { recursive: true, verbatimSymlinks: true, filter: (f) => !/[\\/](\.git|node_modules)$/.test(f) });
const open = (tgz: Buffer) => { const at = tmp("copy"); writeFileSync(join(at, "../x.tgz"), tgz); execFileSync("tar", ["-xzf", join(at, "../x.tgz"), "-C", at]); return at; };

describe("shareable copy: links", () => {
  for (const [how, committed] of [["git's own list of links", (d: string) => (into: string) => extractHead(d, into)], ["links already unpacked as links", asIs]] as const) {
    it(`attack: a link to a folder outside the museum: nothing there is deleted or changed, and the link is left out (${how})`, () => {
      const dir = museum("sl-out"), own = ownFolder(), was = all(own);
      for (const rel of ["elsewhere", "papers/deeper", "public/gallery"]) put(dir, own, rel);
      put(dir, join(own, "mine.txt"), "one.txt");
      commit(dir);
      const at = open(shareableArchive(dir, committed(dir)));
      assert.deepEqual(all(own), was);
      for (const rel of ["elsewhere", "papers/deeper", "public/gallery", "one.txt"]) assert.throws(() => lstatSync(join(at, rel)), rel);
      assert.ok(existsSync(join(at, "src/model/records/r-0001.json")));
      assert.ok(!existsSync(join(at, "src/model/records/r-0009.json")));
    });
    it(`attack: links to a private record, to its photograph, to nothing and to the museum itself: the copy is made without them (${how})`, () => {
      const dir = museum("sl-in");
      put(dir, "../src/model/records/r-0009.json", "public/rec.json");
      put(dir, "media/uploads/r-0009.jpg", "photo.jpg");
      put(dir, "nowhere", "dead"); put(dir, ".", "ring");
      put(dir, "src/model/records/r-0001.json", "a [odd] *name?");
      commit(dir);
      const at = open(shareableArchive(dir, committed(dir)));
      for (const rel of ["public/rec.json", "photo.jpg", "dead", "ring", "a [odd] *name?", "media/uploads/r-0009.jpg"]) assert.throws(() => lstatSync(join(at, rel)), rel);
      assert.ok(!all(at).join("\n").includes("Quillfeather"));
    });
    for (const [rel, target, real] of [
      ["src/model/records/r-0009.json", "../../../kept/r-0009.json", "kept/r-0009.json"], ["src/model/records", "../../kept", "kept"], ["src", "kept-src", "kept-src"],
      ["media/uploads", "../photos", "photos"], ["media", "photos-all", "photos-all"], ["public/images", "../pictures", "pictures"],
    ] as const) it(`attack: ${rel} is a link, so what is private there can't be told: no copy, and the link is named (${how})`, () => {
      const dir = museum("sl-place");
      if (existsSync(join(dir, rel))) { mkdirSync(dirname(join(dir, real)), { recursive: true }); cpSync(join(dir, rel), join(dir, real), { recursive: true }); } else mkdirSync(join(dir, real), { recursive: true });
      put(dir, target, rel); commit(dir);
      assert.throws(() => shareableArchive(dir, committed(dir)), (e) => e instanceof Unchecked && e.links && e.files.join() === rel);
    });
  }
  it("a link in a museum doesn't change what else is in the copy", () => {
    const dir = museum("sl-same");
    const before = all(open(shareableArchive(dir, (into) => extractHead(dir, into))));
    put(dir, ownFolder(), "elsewhere"); commit(dir);
    assert.deepEqual(all(open(shareableArchive(dir, (into) => extractHead(dir, into)))), before);
  });
});

describe("shareable copy: links, from the desk", () => {
  let dir: string, b: Box, owner: ReturnType<typeof client>;
  before(async () => {
    dir = museum("sl-desk");
    b = await box(dir, tmp("sl-state"));
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
  });
  after(() => b?.server.close());
  it("attack: the desk's copy leaves the owner's folder as it was", async () => {
    const own = ownFolder(), was = all(own);
    put(dir, own, "elsewhere"); commit(dir);
    assert.equal((await owner.req("export?shareable=1")).status, 200);
    assert.deepEqual(all(own), was);
  });
  it("the owner is told which link stops the copy, never where it leads; the owner's full copy still works", async () => {
    put(dir, "../photos-elsewhere", "media/uploads"); commit(dir);
    const r = await owner.req("export?shareable=1");
    assert.equal(r.status, 409);
    const said = (r.body as { refusal: string }).refusal;
    assert.match(said, /media\/uploads is a link where the museum keeps its own files, so no copy was made/);
    assert.ok(!said.includes("photos-elsewhere") && !said.includes("8 MB"));
    assert.equal((await owner.req("export")).status, 200);
  });
});
