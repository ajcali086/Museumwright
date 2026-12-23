/**
 * Links in public/ (found by the build session while fixing #118; S1; first after #118). The host publishes public/ as it is, and git
 * carries links, so a link there published what it led to: a private photograph, a hidden record, a file outside the museum. The site build
 * looked at no link; the push check read what a link opened, and passed a photograph. And the build wrote and cleared its own files through
 * a link standing in their place. Now both refuse such a link by name, by one rule. Data: SYNTHETIC (made-up names).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { breaches, describeBreaches, museumIndex } from "../src/notegate.ts";
import { publicFiles } from "../src/publicfiles.ts";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, MW, run, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const TITLE = "The Quillfeather Letters";
const v = { rights_holder: "unknown", held: true, status: "verified", credit: "", kind: "document" };
const PHOTO = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), Buffer.from("JFIF\0a private photograph")]);
function museum(name: string) {
  const dir = freshMuseum(name);
  writeFileSync(join(dir, "src/model/records/r-0001.json"), JSON.stringify({ ...v, id: "r-0001", title: "Mill ledger" }, null, 2) + "\n");
  writeFileSync(join(dir, "src/model/records/r-0009.json"), JSON.stringify({ ...v, id: "r-0009", title: TITLE, visibility: "private", media: ["media/uploads/r-0009.jpg"] }, null, 2) + "\n");
  mkdirSync(join(dir, "media/uploads"), { recursive: true });
  writeFileSync(join(dir, "media/uploads/r-0009.jpg"), PHOTO);
  return dir;
}
const link = (dir: string, target: string, rel: string) => {
  const at = join(dir, "public", rel);
  rmSync(at, { recursive: true, force: true }); mkdirSync(dirname(at), { recursive: true });
  symlinkSync(target, at);
};
/** The build as a host runs it: it also clears public/admin/config.yml. */
const deploy = (dir: string) => {
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", "scripts/build-public.ts", "--deploy"], { cwd: dir, encoding: "utf8" });
  return { code: r.status, out: r.stdout + r.stderr };
};
const pushNames = (dir: string) => breaches(dir, museumIndex(dir)).map((b) => b.id);
const outside = tmp("links-out");
writeFileSync(join(outside, "mine.txt"), "not the museum's\n");
writeFileSync(join(outside, "config.yml"), "not the museum's\n");

const LEADS_OUT: [string, string, string][] = [
  ["a hidden record's file", "../src/model/records/r-0009.json", "rec.json"],
  ["a private photograph", "../media/uploads/r-0009.jpg", "photo.jpg"],
  ["the folder of uploads", "../media/uploads", "all"],
  ["the museum itself", "..", "museum"],
  ["a file outside the museum", join(outside, "mine.txt"), "abs.txt"],
  ["a folder outside the museum", outside, "docs/more"],
  ["nothing at all (it may lead somewhere on the host)", "../nowhere.txt", "dead.txt"],
  ["another link that leads out", "photo.jpg", "chain.jpg"],
];

describe("links in public/: refused by the build and the push check alike", () => {
  it("the museum's copy of the rule is the program's, byte for byte", () =>
    assert.equal(readFileSync(new URL("../structure/scripts/lib/publicfiles.ts", import.meta.url), "utf8"), readFileSync(new URL("../src/publicfiles.ts", import.meta.url), "utf8")));

  it("attack: a link that leads out of public/ stops the build and the push, by its name only", () => {
    const dir = museum("links-out");
    for (const [, target, rel] of LEADS_OUT) link(dir, target, rel);
    const built = run(dir, "scripts/build-public.ts");
    assert.notEqual(built.code, 0);
    const push = describeBreaches(breaches(dir, museumIndex(dir)));
    for (const [what, target, rel] of LEADS_OUT) for (const said of [built.out, push]) {
      assert.ok(said.includes(`public/${rel}`), `${what}: ${said}`);
      if (target.length > 3) assert.ok(!said.includes(target) || LEADS_OUT.some(([, , r]) => r === target), `${what}: the target is told`);
    }
    assert.ok(!existsSync(join(dir, "public/data/museum.json")), "nothing was written before the build stopped");
  });

  for (const [rel, target] of [
    ["images/uploads", "../../media/uploads"], ["images", "../media"], ["data", "../src/model/records"], ["data/museum.json", "../../src/model/records/r-0001.json"],
    ["archive.html", "../src/model/records/r-0001.json"], ["admin", outside], ["data/cite.json", "../index.html"], ["archive.css", "index.html"],
  ] as const) it(`attack: a link standing where the build puts its own files (public/${rel}): refused, and nothing it leads to is changed`, () => {
    const dir = museum("links-own");
    const files = ["src/model/records/r-0001.json", "src/model/records/r-0009.json", "media/uploads/r-0009.jpg", "public/index.html"].filter((f) => existsSync(join(dir, f)));
    const was = files.map((f) => readFileSync(join(dir, f)));
    link(dir, target, rel);
    const built = deploy(dir);
    assert.notEqual(built.code, 0, built.out);
    assert.ok(built.out.includes(`public/${rel}`), built.out);
    assert.ok(pushNames(dir).includes(`public/${rel}`));
    files.forEach((f, i) => assert.deepEqual(readFileSync(join(dir, f)), was[i], `${f} was changed through the link`));
    assert.ok(existsSync(join(outside, "config.yml")), "a file outside the museum was deleted through the link");
  });

  it("attack: public/ itself is a link", () => {
    const dir = museum("links-pub");
    rmSync(join(dir, "public"), { recursive: true }); symlinkSync("media", join(dir, "public"));
    assert.notEqual(run(dir, "scripts/build-public.ts").code, 0);
    assert.deepEqual(pushNames(dir), ["public"]);
    assert.ok(!existsSync(join(dir, "media/data")));
  });

  it("attack: a link in public/images/uploads with no media/uploads folder, where the build clears nothing", () => {
    const dir = museum("links-old");
    rmSync(join(dir, "media/uploads"), { recursive: true });
    link(dir, "../../../src/model/records/r-0009.json", "images/uploads/scan.txt");
    assert.notEqual(run(dir, "scripts/build-public.ts").code, 0);
    assert.deepEqual(pushNames(dir), ["public/images/uploads/scan.txt"]);
  });

  it("attack: a page whose name holds #, ? or % is read by the build too", () => {
    const names = ["a#b.html", "a?b.html", "100%25.html", "50%.html"];
    const dir = museum("links-names");
    for (const n of names) writeFileSync(join(dir, "public", n), `<p>${TITLE}</p>`);
    const built = run(dir, "scripts/build-public.ts");
    assert.notEqual(built.code, 0);
    for (const n of names) { assert.ok(built.out.includes(`public/${n}`), `${n}: ${built.out}`); assert.ok(pushNames(dir).includes(`public/${n}`), n); }
  });

  it("control: links that stay inside public/ build and pass, and a ring of links ends at once", () => {
    const dir = museum("links-in");
    mkdirSync(join(dir, "public/docs"), { recursive: true });
    writeFileSync(join(dir, "public/docs/mill.html"), "<p>About the mill.</p>");
    link(dir, "docs/mill.html", "mill.html");
    link(dir, "docs", "papers");
    link(dir, "..", "docs/up"); link(dir, ".", "docs/here");
    // public/docs/up leads to public/ itself, which is not inside it: refused, not walked.
    assert.deepEqual(publicFiles(dir).links, ["public/docs/up"]);
    rmSync(join(dir, "public/docs/up"));
    const built = run(dir, "scripts/build-public.ts");
    assert.equal(built.code, 0, built.out);
    assert.deepEqual(pushNames(dir), []);
    assert.ok(lstatSync(join(dir, "public/mill.html")).isSymbolicLink(), "it is left as it was");
    writeFileSync(join(dir, "public/docs/mill.html"), `<p>${TITLE}</p>`);
    assert.notEqual(run(dir, "scripts/build-public.ts").code, 0, "what a link inside public/ opens is judged under its own name");
  });
});

describe("links in public/: the box, the desk's push and `mw sync`", () => {
  let dir: string, bare: string, b: Box;
  let owner: ReturnType<typeof client>;
  const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });
  before(async () => {
    dir = museum("links-box");
    for (const [, target, rel] of LEADS_OUT) link(dir, target, rel);
    git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "fixture");
    bare = join(tmp("links-remote"), "r.git"); git(dir, "init", "-q", "--bare", bare);
    b = await box(dir, tmp("links-state"));
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    git(dir, "add", "-A"); git(dir, "commit", "-qm", "vault", "--allow-empty");
    assert.equal((await owner.req("remote", { repo: bare })).body.ok, true);
  });
  after(() => b?.server.close());

  it("attack: the box answers 404 for every one", async () => {
    for (const p of ["rec.json", "photo.jpg", "all/r-0009.jpg", "museum/src/model/records/r-0009.json", "abs.txt", "docs/more/mine.txt", "dead.txt", "chain.jpg"]) {
      const r = await fetch(`${b.url}/${p}`); await r.arrayBuffer();
      assert.equal(r.status, 404, p);
    }
  });
  it("attack: neither push sends anything, and each names the links", async () => {
    const r = await owner.req("sync", { action: "push" });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    const s = spawnSync(process.execPath, [MW, "sync", "--museum", dir], { encoding: "utf8", env: { ...process.env, MW_PASSCODE: OWNER } });
    assert.notEqual(s.status, 0);
    for (const said of [r.body.refusal as string, s.stdout + s.stderr]) for (const [, , rel] of LEADS_OUT) assert.ok(said.includes(`public/${rel}`), `${rel}: ${said}`);
    assert.throws(() => git(bare, "rev-parse", "--verify", "main"), "nothing reached the remote");
  });
});
