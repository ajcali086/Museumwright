/**
 * Build's own cases for MW-OVS-029 to 031, beside the designers' proof tests: each names the attack or the loss it closes, and the
 * ordinary cases the fixes must not break.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, run, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const SECRET = "Zebulon Quarrytown";
const OUTSIDE = "OUTSIDE-THE-MUSEUM-029";
const OWNER = "owner passcode ok";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });
const base = { rights_holder: "unknown", held: true, credit: "", kind: "document" };
const get = (b: Box, path: string) =>
  new Promise<{ status: number; text: string; headers: Record<string, string | string[] | undefined> }>((ok, fail) => {
    const u = new URL(b.url);
    const r = request({ host: "127.0.0.1", port: u.port, path, headers: { host: `127.0.0.1:${u.port}` } }, (res) => {
      let t = "";
      res.on("data", (c) => (t += c));
      res.on("end", () => ok({ status: res.statusCode ?? 0, text: t, headers: res.headers }));
    });
    r.on("error", fail);
    r.end();
  });

/** A museum on the new layout: a shown record r-0001 and a hidden one r-0002, both files in media/uploads. */
function museum(name: string) {
  const dir = freshMuseum(name);
  write(dir, "src/model/records/r-0001.json", { ...base, status: "verified", id: "r-0001", title: "Letter", media: ["media/uploads/r-0001.txt"], passages: [{ id: "p1", text: "Sam flew out of Martinez in 1941." }] });
  write(dir, "src/model/records/r-0002.json", { ...base, status: "unverified", id: "r-0002", title: "Diary", media: ["media/uploads/r-0002.txt"], passages: [{ id: "p1", text: `Uncle ${SECRET} hid the deed.` }] });
  writeFileSync(join(dir, "media/uploads/r-0001.txt"), "SHOWN LETTER\n");
  writeFileSync(join(dir, "media/uploads/r-0002.txt"), `Uncle ${SECRET} hid the deed.\n`);
  return dir;
}

describe("MW-OVS-029 the box serves only from the folder a file is served from", () => {
  let dir: string;
  let b: Box;
  before(async () => {
    dir = museum("ovs029-box");
    run(dir, "scripts/build-public.ts");
    writeFileSync(join(dir, "public/data/extra.txt"), "PUBLIC-BUT-NOT-AN-UPLOAD\n");
    symlinkSync("../../public/data/extra.txt", join(dir, "media/uploads/cross.txt"));
    symlinkSync("../../src/model/records/r-0002.json", join(dir, "media/uploads/record.txt"));
    symlinkSync("r-0001.txt", join(dir, "media/uploads/shown-alias.txt"));
    b = await box(dir, tmp("ovs029-box-state"));
  });
  after(() => b?.server.close());

  it("attack: a link in media/uploads into public/ answers 404, not the public file under an upload's name", async () => {
    const r = await get(b, "/images/uploads/cross.txt");
    assert.equal(r.status, 404, r.text);
  });
  it("attack: a link in media/uploads to a hidden record's JSON answers 404", async () => {
    const r = await get(b, "/images/uploads/record.txt");
    assert.equal(r.status, 404);
    assert.ok(!r.text.includes(SECRET));
  });
  it("a shown record's own file is still served from media/uploads", async () => {
    const r = await get(b, "/images/uploads/r-0001.txt");
    assert.equal(r.status, 200);
    assert.match(r.text, /SHOWN LETTER/);
  });
  it("a page under /images/uploads served from media/uploads goes out as plain text to download, sandboxed (026)", async () => {
    writeFileSync(join(dir, "media/uploads/page.html"), "<!doctype html><script>alert(1)</script>");
    const r = await get(b, "/images/uploads/page.html");
    assert.match(String(r.headers["content-type"]), /text\/plain/);
    assert.match(String(r.headers["content-disposition"]), /attachment/);
    assert.match(String(r.headers["content-security-policy"]), /sandbox/);
  });
});

describe("MW-OVS-029 the build copies plain files only", () => {
  it("attack: a link in media/uploads to a shown file, a hidden file, outside the museum, or a folder is never followed", () => {
    const dir = museum("ovs029-build");
    const outsideDir = mkdtempSync(join(tmpdir(), "mw-ovs029-out-"));
    writeFileSync(join(outsideDir, "elsewhere.txt"), `${OUTSIDE}\n`);
    symlinkSync("r-0001.txt", join(dir, "media/uploads/shown-alias.txt"));
    symlinkSync("r-0002.txt", join(dir, "media/uploads/innocent.txt"));
    symlinkSync(join(outsideDir, "elsewhere.txt"), join(dir, "media/uploads/notes.txt"));
    symlinkSync(outsideDir, join(dir, "media/uploads/folder-link"));
    const r = run(dir, "scripts/build-public.ts");
    assert.equal(r.code, 0, r.out);
    const served = readdirSync(join(dir, "public/images/uploads")).filter((f) => !f.startsWith("."));
    assert.deepEqual(served, ["r-0001.txt"], `the deployed folder holds ${served.join(", ")}`);
    assert.ok(lstatSync(join(dir, "public/images/uploads/r-0001.txt")).isFile());
  });

  it("attack: a copy an earlier build made of a link's target is taken out of the deployed folder", () => {
    const dir = museum("ovs029-stale");
    run(dir, "scripts/build-public.ts");
    // What a build before this fix left behind: the target's bytes under the link's name.
    writeFileSync(join(dir, "public/images/uploads/innocent.txt"), `Uncle ${SECRET} hid the deed.\n`);
    symlinkSync("r-0002.txt", join(dir, "media/uploads/innocent.txt"));
    const r = run(dir, "scripts/build-public.ts");
    assert.equal(r.code, 0, r.out);
    assert.ok(!existsSync(join(dir, "public/images/uploads/innocent.txt")), "the old copy of the hidden file is still in the deployed folder");
    assert.ok(existsSync(join(dir, "public/images/uploads/r-0001.txt")));
  });
});

describe("MW-OVS-030 folders in media/uploads", () => {
  it("a folder (even one named for a hidden record) is passed over; the build finishes and copies the shown file", () => {
    const dir = museum("ovs030-build");
    mkdirSync(join(dir, "media/uploads/2026/04"), { recursive: true });
    writeFileSync(join(dir, "media/uploads/2026/04/scan.jpg"), "x");
    mkdirSync(join(dir, "media/uploads/r-0002-pages"));
    writeFileSync(join(dir, "media/uploads/r-0002-pages/1.txt"), `Uncle ${SECRET}\n`);
    const r = run(dir, "scripts/build-public.ts");
    assert.equal(r.code, 0, r.out);
    const served = readdirSync(join(dir, "public/images/uploads")).filter((f) => !f.startsWith("."));
    assert.deepEqual(served, ["r-0001.txt"]);
  });
});

/** A museum laid out the way 0.1.17 made them: held files in public/images/uploads, committed. */
function oldMuseum(name: string, files: Record<string, string>) {
  const dir = freshMuseum(name);
  rmSync(join(dir, "media"), { recursive: true, force: true });
  rmSync(join(dir, "public/images/uploads"), { recursive: true, force: true });
  mkdirSync(join(dir, "public/images/uploads"), { recursive: true });
  writeFileSync(join(dir, "public/images/uploads/.gitkeep"), "");
  writeFileSync(join(dir, ".gitignore"), readFileSync(join(dir, ".gitignore"), "utf8").replace(/^#.*media\/uploads.*\n^public\/images\/uploads\/\n/m, ""));
  const names = Object.keys(files);
  names.forEach((f, i) => {
    const id = `r-000${i + 1}`;
    write(dir, `src/model/records/${id}.json`, { ...base, status: "verified", id, title: `Letter ${i + 1}`, media: [`public/images/uploads/${f}`], passages: [{ id: "p1", text: "shown words" }] });
    writeFileSync(join(dir, "public/images/uploads", f), files[f]);
  });
  const seq = JSON.parse(readFileSync(join(dir, "meta/sequences.json"), "utf8"));
  seq.record.next = names.length + 1;
  write(dir, "meta/sequences.json", seq);
  assert.equal(run(dir, "scripts/check-model.ts").code, 0);
  git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "an old museum");
  return dir;
}
const state = (dir: string) => git(dir, "status", "--porcelain", "--ignored") + git(dir, "rev-parse", "HEAD");

describe("MW-OVS-031 the uploads move and same-named files", () => {
  it("loss: two pairs of different files under one name each make the move refuse, name both pairs, and change nothing", async () => {
    const dir = oldMuseum("ovs031-two", { "r-0001.txt": "SHOWN-ONE\n", "r-0002.txt": "SHOWN-TWO\n", "r-0003.txt": "SHOWN-THREE\n" });
    mkdirSync(join(dir, "media/uploads"), { recursive: true });
    writeFileSync(join(dir, "media/uploads/r-0001.txt"), "OTHER-ONE\n");
    writeFileSync(join(dir, "media/uploads/r-0002.txt"), "OTHER-TWO\n");
    git(dir, "add", "-A"); git(dir, "commit", "-qm", "half moved");
    const before = state(dir);
    const b = await box(dir, tmp("ovs031-two-state"));
    try {
      const owner = client(b.url);
      await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
      for (const preview of [true, false]) {
        const r = await owner.req("uploads-move", preview ? { preview } : {});
        assert.equal(r.status, 409, JSON.stringify(r.body));
        const said = JSON.stringify(r.body);
        assert.match(said, /r-0001\.txt/);
        assert.match(said, /r-0002\.txt/);
        assert.doesNotMatch(said, /r-0003\.txt/);
      }
      assert.equal(state(dir), before, "the refused move changed the museum");
    } finally {
      b.server.close();
    }
  });

  it("byte-for-byte twins are skipped quietly and the move goes through", async () => {
    const dir = oldMuseum("ovs031-twin", { "r-0001.txt": "SHOWN-ONE\n", "r-0002.txt": "SHOWN-TWO\n" });
    mkdirSync(join(dir, "media/uploads"), { recursive: true });
    writeFileSync(join(dir, "media/uploads/r-0001.txt"), "SHOWN-ONE\n");
    git(dir, "add", "-A"); git(dir, "commit", "-qm", "half moved, same bytes");
    const b = await box(dir, tmp("ovs031-twin-state"));
    try {
      const owner = client(b.url);
      await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
      const pv = await owner.req("uploads-move", { preview: true });
      assert.ok(pv.status < 400, JSON.stringify(pv.body));
      const mv = await owner.req("uploads-move", {});
      assert.ok(mv.status < 400, JSON.stringify(mv.body));
      for (const [id, words] of [["r-0001", "SHOWN-ONE"], ["r-0002", "SHOWN-TWO"]]) {
        const media = JSON.parse(readFileSync(join(dir, `src/model/records/${id}.json`), "utf8")).media as string[];
        assert.deepEqual(media, [`media/uploads/${id}.txt`]);
        assert.equal(readFileSync(join(dir, media[0]), "utf8").trim(), words);
      }
    } finally {
      b.server.close();
    }
  });
});
