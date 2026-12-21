/**
 * MW-OVS-031: the uploads move (PR #109) skips a file in public/images/uploads when media/uploads already has one of the
 * same name, on the reading that it is "the build's copy". When the two differ (a museum half moved, or a file the /admin
 * editor saved to media/uploads after its settings changed), the old file is untracked and the next build overwrites it in
 * public/images/uploads, while the record is repointed to the other file. The preview doesn't mention it. The photograph is
 * then only in git history.
 *
 * Fails on 0ba992f and passes after a fix (the move refuses, or keeps both and says so).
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


describe("MW-OVS-031 two different files with one name", () => {
  it("the move keeps the record's own file, or refuses and says why", async () => {
    const dir = oldMuseum("ovs031");
    mkdirSync(join(dir, "media/uploads"), { recursive: true });
    writeFileSync(join(dir, "media/uploads/r-0001.txt"), "A-DIFFERENT-FILE\n");
    git(dir, "add", "-A"); git(dir, "commit", "-qm", "half moved");
    const b = await box(dir, tmp("ovs031-state"));
    try {
      const owner = client(b.url);
      await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
      const pv = await owner.req("uploads-move", { preview: true });
      if (pv.status >= 400) return assert.match(JSON.stringify(pv.body), /r-0001\.txt/, "a refusal names the clashing file");
      await owner.req("uploads-move", {});
      const media = JSON.parse(readFileSync(join(dir, "src/model/records/r-0001.json"), "utf8")).media as string[];
      const words = media.map((m) => (existsSync(join(dir, m)) ? readFileSync(join(dir, m), "utf8") : "")).join("");
      assert.match(words, /SHOWN-FILE/, `r-0001 now points at ${media.join(", ")}, which holds: ${words.trim()}`);
    } finally {
      b.server.close();
    }
  });
});
