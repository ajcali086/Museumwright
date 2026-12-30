/**
 * Links in public/ (found by the build session while fixing #118; S1; first after #118). The host publishes public/ as it is, and git
 * carries links, so a link there published what it led to: a private photograph, a hidden record, a file outside the museum. The site build
 * looked at no link; the push check read what a link opened, and passed a photograph. And the build wrote and cleared its own files through
 * a link standing in their place. Now both refuse such a link by name, by one rule. Data: SYNTHETIC (made-up names).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { breaches, describeBreaches, museumIndex } from "../src/notegate.ts";
import { noteIndex } from "../src/notescan.ts";
import { checkPublic, publicFiles, sinceChecked } from "../src/publicfiles.ts";
import { commitToSend, pushBreaches } from "../src/pushcheck.ts";
import { extractHead, pushCommit } from "../src/serve/git.ts";
import { shareableArchive } from "../src/serve/shareable.ts";
import { hiddenFiles, withheld } from "../src/serve/withheld.ts";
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

  it("attack: a link in public/images/uploads with no media/uploads folder: the push refuses it, and the build takes it out", () => {
    const dir = museum("links-old");
    rmSync(join(dir, "media/uploads"), { recursive: true });
    link(dir, "../../../src/model/records/r-0009.json", "images/uploads/scan.txt");
    assert.deepEqual(pushNames(dir), ["public/images/uploads/scan.txt"]);
    assert.equal(run(dir, "scripts/build-public.ts").code, 0);
    assert.throws(() => lstatSync(join(dir, "public/images/uploads/scan.txt")));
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

const node = (cwd: string, ...a: string[]) => {
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", ...a], { cwd, encoding: "utf8", timeout: 20_000 });
  assert.equal(r.error, undefined, `it hung: ${a.join(" ")}`);
  return { code: r.status, out: r.stdout + r.stderr };
};
const pipe = (dir: string, rel: string) => { rmSync(join(dir, rel), { recursive: true, force: true }); mkdirSync(dirname(join(dir, rel)), { recursive: true }); execFileSync("mkfifo", [join(dir, rel)]); };
const gitIn = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });
const save = (dir: string) => { if (!existsSync(join(dir, ".git"))) gitIn(dir, "init", "-q", "-b", "main"); gitIn(dir, "add", "-A"); gitIn(dir, "commit", "-qm", "x", "--allow-empty"); };
const sent = (dir: string) => pushBreaches(dir, commitToSend(dir)!);

describe("Chief's V2 of #119, 1: links at any depth", () => {
  it("attack: a link inside a clean folder in public/images/uploads is refused by the push, with a media/uploads folder or without", () => {
    for (const keep of [true, false]) {
      const dir = museum("v2-nested");
      link(dir, "../../../../src/model/records/r-0009.json", "images/uploads/sub/x.json");
      if (!keep) rmSync(join(dir, "media/uploads"), { recursive: true });
      assert.deepEqual(pushNames(dir), ["public/images/uploads/sub/x.json"]);
      gitIn(dir, "init", "-q", "-b", "main"); gitIn(dir, "add", "-A"); gitIn(dir, "add", "-f", "public/images/uploads"); gitIn(dir, "commit", "-qm", "x");
      assert.deepEqual(sent(dir).map((b) => b.id), ["public/images/uploads/sub/x.json"]);
    }
  });
  it("attack: a link many clean folders down, beside clean pages", () => {
    const dir = museum("v2-deep");
    mkdirSync(join(dir, "public/a/b/c/d"), { recursive: true });
    for (const f of ["a/one.html", "a/b/two.html", "a/b/c/d/three.html"]) writeFileSync(join(dir, "public", f), "<p>About the mill.</p>");
    link(dir, "../../../../../media/uploads/r-0009.jpg", "a/b/c/d/pic.jpg"); save(dir);
    const built = run(dir, "scripts/build-public.ts");
    assert.notEqual(built.code, 0); assert.ok(built.out.includes("public/a/b/c/d/pic.jpg"));
    assert.deepEqual(pushNames(dir), ["public/a/b/c/d/pic.jpg"]);
    assert.deepEqual(sent(dir).map((b) => b.id), ["public/a/b/c/d/pic.jpg"]);
  });
  it("attack: a link where the build copies a photograph: the file it leads to is not written over, and the photograph is copied", () => {
    const dir = museum("v2-through"), own = tmp("v2-own");
    writeFileSync(join(own, "keep.txt"), "mine\n");
    writeFileSync(join(dir, "media/uploads/r-0001.jpg"), PHOTO);
    link(dir, join(own, "keep.txt"), "images/uploads/r-0001.jpg");
    const built = run(dir, "scripts/build-public.ts");
    assert.equal(built.code, 0, built.out);
    assert.equal(readFileSync(join(own, "keep.txt"), "utf8"), "mine\n");
    assert.ok(lstatSync(join(dir, "public/images/uploads/r-0001.jpg")).isFile());
  });
  it("attack: media/uploads is itself a link, so the build would copy another folder onto the site", () => {
    const dir = museum("v2-media");
    rmSync(join(dir, "media/uploads"), { recursive: true }); symlinkSync("../src/model", join(dir, "media/uploads")); save(dir);
    const built = run(dir, "scripts/build-public.ts");
    assert.notEqual(built.code, 0); assert.ok(built.out.includes("media/uploads"));
    assert.ok(!existsSync(join(dir, "public/images/uploads/evidence.json")));
    assert.ok(sent(dir).some((b) => b.id === "media/uploads"));
  });
});

describe("Chief's V2 of #119, 2: swapped after it was looked at", () => {
  const PAGE = "<p>About the mill.</p>";
  const swapped = (name: string) => {
    const dir = museum(name), own = tmp("v2-swap");
    mkdirSync(join(dir, "public/docs/in"), { recursive: true }); writeFileSync(join(dir, "public/docs/in/a.html"), PAGE);
    mkdirSync(join(own, "in")); writeFileSync(join(own, "in/a.html"), PAGE);
    return { dir, swap: () => { renameSync(join(dir, "public/docs"), join(dir, "was")); symlinkSync(own, join(dir, "public/docs")); } };
  };
  it("attack: a folder above a listed page is swapped for a link to a clean one: the page is not read through it", () => {
    const { dir, swap } = swapped("v2-anc");
    const listed = publicFiles(dir);
    assert.ok(listed.pages.includes("docs/in/a.html"));
    swap();
    const c = checkPublic(dir, noteIndex({ titles: [], texts: [] }), "refused", undefined, listed);
    assert.deepEqual(c.changed, ["public/docs/in/a.html"]);
    assert.ok(!c.pins.has("public/docs/in/a.html"));
  });
  it("attack: a listed page is swapped for a link, for a pipe, or for a link to a pipe: refused, and nothing hangs", () => {
    for (const how of ["link", "pipe", "link to a pipe"]) {
      const { dir } = swapped("v2-page");
      const listed = publicFiles(dir), at = join(dir, "public/docs/in/a.html");
      rmSync(at);
      if (how === "link") symlinkSync(join(dir, "package.json"), at); else if (how === "pipe") pipe(dir, "public/docs/in/a.html"); else { pipe(dir, "p"); symlinkSync(join(dir, "p"), at); }
      assert.deepEqual(checkPublic(dir, noteIndex({ titles: [], texts: [] }), "refused", undefined, listed).changed, ["public/docs/in/a.html"], how);
    }
  });
  it("attack: swapped, added or edited after the build's check: the last look finds it", () => {
    const { dir, swap } = swapped("v2-late");
    const { pins } = checkPublic(dir, noteIndex({ titles: [], texts: [] }), "refused");
    assert.deepEqual(sinceChecked(dir, pins), { links: [], odd: [], changed: [] });
    writeFileSync(join(dir, "public/new.html"), TITLE);
    assert.deepEqual(sinceChecked(dir, pins).changed, ["public/new.html"]);
    swap();
    assert.deepEqual(sinceChecked(dir, pins).links, ["public/docs"]);
  });
  it("attack: the commit holds what the disk no longer shows: a link, a page and a folder link, taken out or made clean on disk only", () => {
    const dir = museum("v2-commit");
    link(dir, "../media/uploads/r-0009.jpg", "pic.jpg"); link(dir, "../src", "code"); link(dir, "docs/../../src/model/records/r-0009.json", "round.json");
    mkdirSync(join(dir, "public/docs"), { recursive: true });
    writeFileSync(join(dir, "public/page.html"), `<p>${TITLE}</p>`);
    writeFileSync(join(dir, "public/hidden.html"), `<p>${TITLE}</p>`); writeFileSync(join(dir, ".gitattributes"), "public/hidden.html export-ignore\n");
    save(dir);
    for (const f of ["pic.jpg", "code", "round.json", "hidden.html"]) rmSync(join(dir, "public", f));
    writeFileSync(join(dir, "public/page.html"), PAGE);
    assert.deepEqual(pushNames(dir), [], "the disk is clean");
    const b = sent(dir);
    assert.deepEqual(b.map((x) => x.id).sort(), ["public/code", "public/hidden.html", "public/page.html", "public/pic.jpg", "public/round.json"]);
    assert.match(describeBreaches(b), /commit your changes first/);
    assert.ok(!describeBreaches(b).includes("Quillfeather"));
    save(dir);
    assert.deepEqual(sent(dir), []);
  });
  it("attack: main moves after the check: only the commit that was checked is sent", () => {
    const dir = museum("v2-hash"); save(dir);
    const bare = join(tmp("v2-remote"), "r.git"); gitIn(dir, "init", "-q", "--bare", bare); gitIn(dir, "remote", "add", "origin", bare);
    const checked = commitToSend(dir)!;
    writeFileSync(join(dir, "public/late.html"), TITLE); save(dir);
    assert.ok(pushCommit(dir, checked).ok);
    assert.equal(gitIn(bare, "rev-parse", "main").trim(), checked);
  });
  it("attack: another repository set inside public/", () => {
    const dir = museum("v2-sub"); save(dir);
    gitIn(dir, "update-index", "--add", "--cacheinfo", `160000,${commitToSend(dir)},public/other`); gitIn(dir, "commit", "-qm", "sub");
    assert.deepEqual(sent(dir).map((b) => [b.id, b.odd]), [["public/other", true]]);
  });
  it("control: links that stay inside public/, and a clean museum, pass in the commit as on disk", () => {
    const dir = museum("v2-ok");
    mkdirSync(join(dir, "public/docs"), { recursive: true }); writeFileSync(join(dir, "public/docs/mill.html"), PAGE);
    link(dir, "docs/mill.html", "mill.html"); link(dir, "docs", "papers"); link(dir, "../papers/mill.html", "docs/again.html"); link(dir, "../public/docs", "over");
    save(dir);
    assert.deepEqual(sent(dir), []);
    const built = run(dir, "scripts/build-public.ts"); assert.equal(built.code, 0, built.out);
  });
});

describe("Chief's V2 of #119, 3: pipes and other special files", () => {
  // Every place at once, so few programs are started; each one must be named, and each alone used to be passed over or to hang.
  for (const [where, rels] of [
    ["in public/", ["public/pipe", "public/a/b/pipe.html", "public/data/museum.json", "public/archive.html", "public/admin/config.yml", "public/images/uploads/r-0001.jpg", "public/images/uploads/sub/pipe"]],
    ["where the build and the push read", ["src/model/records/r-0005.json", "src/model/evidence.json", "src/model/questions/q.json", "media/uploads/r-0005.jpg", "meta/sequences.json", "packs/p.json", "private/register/r-0001.enc"]],
  ] as const) it(`attack: pipes ${where}: the build, the model check and the push refuse them by name, and none hangs`, () => {
    const dir = museum("v2-pipe"); save(dir);
    for (const rel of rels) pipe(dir, rel);
    const runs: [string, { code: number | null; out: string }][] = [["build", node(dir, "scripts/build-public.ts", "--deploy")]];
    if (where !== "in public/") runs.push(["check", node(dir, "scripts/check-model.ts")]);
    runs.push(["push", node(dir, "--input-type=module", "-e", `import { pushBreaches, commitToSend } from ${JSON.stringify(new URL("../src/pushcheck.ts", import.meta.url).href)}; const b = pushBreaches(process.cwd(), commitToSend(process.cwd())); console.log(b.map((x) => x.id).join()); process.exit(b.length ? 1 : 0);`)]);
    for (const [what, r] of runs) { assert.notEqual(r.code, 0, `${what}: ${r.out}`); for (const rel of rels) assert.ok(r.out.includes(rel), `${what}, ${rel}: ${r.out}`); }
  });
  it("attack: links to a device and to a pipe, where records are kept and in public/", () => {
    const dir = museum("v2-dev"); save(dir);
    symlinkSync("/dev/zero", join(dir, "src/model/records/r-0006.json"));
    assert.ok(node(dir, "scripts/build-public.ts").out.includes("src/model/records/r-0006.json"));
    assert.deepEqual(sent(dir).map((b) => b.id), ["src/model/records/r-0006.json"]);
    rmSync(join(dir, "src/model/records/r-0006.json"));
    link(dir, "/dev/zero", "zero.html"); pipe(dir, "public/p"); link(dir, "p", "q.html");
    const built = node(dir, "scripts/build-public.ts");
    assert.notEqual(built.code, 0);
    for (const n of ["public/zero.html", "public/q.html", "public/p"]) { assert.ok(built.out.includes(n), built.out); assert.ok(pushNames(dir).includes(n)); }
  });
  it("attack: `mw sync` with a pipe among the records says so and sends nothing", () => {
    const dir = museum("v2-sync"); save(dir);
    const bare = join(tmp("v2-sync-remote"), "r.git"); gitIn(dir, "init", "-q", "--bare", bare); gitIn(dir, "remote", "add", "origin", bare);
    pipe(dir, "src/model/records/r-0005.json");
    const r = node(dir, MW, "sync", "--museum", dir);
    assert.notEqual(r.code, 0); assert.ok(r.out.includes("r-0005.json"), r.out);
    assert.throws(() => gitIn(bare, "rev-parse", "--verify", "main"));
  });
});

describe("Chief's re-V2 of #119: upload names holding #, ? or %", () => {
  const PRIVATE = ["r-0009#secret.jpg", "r-0009?priv.jpg", "r-0009%20priv.jpg", "R-0009%2Fup.jpg", "listed#1.jpg", "listed?1.jpg", "listed%201.jpg"];
  const PUBLIC = ["pub#1.jpg", "pub?1.jpg", "pub%201.jpg", "#first.jpg", "?first.jpg", "100%.jpg", "pub%zz.jpg"];
  const at = (dir: string, f: string) => join(dir, "public/images/uploads", f);
  /** A private record whose photographs are named for it, or listed by it; `names` in media/uploads, `served` left by an earlier build. */
  const withNames = (name: string, names: string[], served: string[]) => {
    const dir = museum(name);
    writeFileSync(join(dir, "src/model/records/r-0009.json"), JSON.stringify({ ...v, id: "r-0009", title: TITLE, visibility: "private", media: PRIVATE.filter((f) => f.startsWith("listed")).map((f) => `media/uploads/${f}`) }) + "\n");
    mkdirSync(join(dir, "public/images/uploads"), { recursive: true });
    for (const f of names) writeFileSync(join(dir, "media/uploads", f), `photo ${f}`);
    for (const f of served) writeFileSync(at(dir, f), `old ${f}`);
    return dir;
  };
  const here = (dir: string) => readdirSync(join(dir, "public/images/uploads")).sort();
  it("attack: private photographs so named, in both folders: none is published, and an old copy is taken out", () => {
    const dir = withNames("re-both", [...PRIVATE, ...PUBLIC], [...PRIVATE, ...PUBLIC]);
    const built = run(dir, "scripts/build-public.ts");
    assert.equal(built.code, 0, built.out);
    assert.deepEqual(here(dir), [...PUBLIC].sort());
    for (const f of PUBLIC) assert.equal(readFileSync(at(dir, f), "utf8"), `photo ${f}`, "the photograph itself, fresh");
    for (const f of PRIVATE) assert.equal(readFileSync(join(dir, "media/uploads", f), "utf8"), `photo ${f}`, "the owner's original stays");
  });
  it("attack: private photographs so named, in public/images/uploads only: taken out", () => {
    const dir = withNames("re-served", [], PRIVATE);
    assert.equal(run(dir, "scripts/build-public.ts").code, 0);
    assert.deepEqual(here(dir), []);
  });
  it("attack: private photographs so named, in media/uploads only: kept back, and counted", () => {
    const dir = withNames("re-held", PRIVATE, []);
    const built = run(dir, "scripts/build-public.ts");
    assert.deepEqual(here(dir), []);
    assert.match(built.out, new RegExp(`copied 0 held files into public/images/uploads; ${PRIVATE.length + 1} kept back`));
  });
  it("attack: a name is never read as another file's: a private name beside a public one it would decode to, and the other way round", () => {
    const dir = withNames("re-decode", ["r-0009%20a.jpg", "pub 1.jpg", "pub%201.jpg", "pub", "pub#1.jpg"], ["r-0009 a.jpg", "r-0009%20a.jpg"]);
    assert.equal(run(dir, "scripts/build-public.ts").code, 0);
    assert.deepEqual(here(dir), ["pub", "pub 1.jpg", "pub%201.jpg", "pub#1.jpg"].sort());
    for (const f of here(dir)) assert.equal(readFileSync(at(dir, f), "utf8"), `photo ${f}`);
  });
  it("attack: a file whose name starts with # doesn't make the build clear the whole folder", () => {
    const dir = withNames("re-hash", ["keep.jpg"], ["#x.jpg", "older.jpg"]);
    assert.equal(run(dir, "scripts/build-public.ts").code, 0);
    assert.deepEqual(here(dir), ["#x.jpg", "keep.jpg", "older.jpg"]);
  });
  it("control: ordinary names, private and public, as before", () => {
    const dir = withNames("re-plain", ["r-0009-a.jpg", "r-00091.jpg", "mill photo.jpg", "caf\u00e9.jpg"], ["r-0009-a.jpg"]);
    assert.equal(run(dir, "scripts/build-public.ts").code, 0);
    assert.deepEqual(here(dir), ["r-00091.jpg", "mill photo.jpg", "caf\u00e9.jpg"].sort());
  });
});

describe("beside Chief's re-V2 of #119: a private record filed, or listing its photograph, under a name with #, ? or %", () => {
  const rec = (dir: string, file: string, r: object) => writeFileSync(join(dir, "src/model/records", file), JSON.stringify(r, null, 2) + "\n");
  const hiddenRec = { ...v, id: "r-0009", title: TITLE, visibility: "private" };
  const bare = (name: string) => { const dir = museum(name); for (const f of ["src/model/records/r-0009.json", "media/uploads/r-0009.jpg"]) rmSync(join(dir, f)); return dir; };
  const put = (dir: string, f: string, bytes: string | Buffer = "photo") => { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), bytes); };
  const published = (dir: string) => readdirSync(join(dir, "public/images/uploads")).sort();

  for (const file of ["r-0001.json?x.json", "r-0001.json#x.json", "r%2D0001.json", "r-0009#x.json"])
    it(`attack: the private record is in ${file}: the build reads that file, not another, and publishes nothing of it`, () => {
      const dir = bare("nm-rec");
      rec(dir, file, { ...hiddenRec, media: ["private/scan.jpg"] });
      for (const f of ["r-0009.jpg", "scan.jpg", "mill.jpg"]) for (const u of ["media/uploads", "public/images/uploads"]) put(dir, `${u}/${f}`);
      const built = run(dir, "scripts/build-public.ts");
      assert.equal(built.code, 0, built.out);
      assert.deepEqual(published(dir), ["mill.jpg"]);
      const slice = readFileSync(join(dir, "public/data/museum.json"), "utf8");
      assert.ok(!slice.includes("Quillfeather"));
      assert.equal(slice.split('"id": "r-0001"').length, 2, "the record beside it is there once, not twice");
      assert.notEqual(run(dir, "scripts/check-model.ts").code, 0, "the model check still refuses the file's name");
    });

  for (const [listed, real] of [["scan%20one.jpg", "scan one.jpg"], ["Scan%20One.JPG", "scan one.jpg"], ["caf%C3%A9.jpg", "caf\u00e9.jpg"], ["scan.jpg?v=2", "scan.jpg"], ["scan.jpg#front/x", "scan.jpg"], ["100%/scan%20b.jpg", "scan b.jpg"], ["a%2Fscan.jpg", "scan.jpg"], ["scan%20one.jpg", "scan%20one.jpg"], ["scan#one.jpg", "scan#one.jpg"]])
    it(`attack: a private record lists ${listed} and the photograph is ${real}: kept back by the build and by the rule the box and the shareable copy use, and the check says so`, () => {
      const dir = bare("nm-list");
      rec(dir, "r-0009.json", { ...hiddenRec, media: [`private/${listed}`] });
      for (const u of ["media/uploads", "public/images/uploads"]) { put(dir, `${u}/${real}`); put(dir, `${u}/mill.jpg`); }
      const built = run(dir, "scripts/build-public.ts");
      assert.equal(built.code, 0, built.out);
      assert.deepEqual(published(dir), ["mill.jpg"]);
      const kept = [...hiddenFiles(dir, withheld(dir))].map((f) => f.toLowerCase());
      for (const u of ["media/uploads", "public/images/uploads"]) { assert.ok(kept.includes(`${u}/${real.toLowerCase()}`), kept.join()); assert.ok(!kept.includes(`${u}/mill.jpg`)); }
      if (listed.toLowerCase() === listed) assert.match(run(dir, "scripts/check-model.ts").out, /private, but a copy of .* is in media\/uploads/);
    });

  it("attack: the shareable copy: neither spelling's photograph is in it, and a listing that opens a folder doesn't stop it", () => {
    const dir = bare("nm-copy");
    rec(dir, "r-0009.json", { ...hiddenRec, media: ["private/scan%20one.jpg", "media/uploads#x.jpg", "media/.#y"] });
    for (const f of ["scan one.jpg", "scan%20one.jpg", "mill.jpg"]) put(dir, `media/uploads/${f}`);
    save(dir);
    const tgz = shareableArchive(dir, (into) => extractHead(dir, into));
    const files = execFileSync("tar", ["-tzf", "-"], { input: tgz, encoding: "utf8" });
    assert.ok(files.includes("src/model/museum.json") && !files.includes("uploads/scan"), files);
  });

  it("attack: a shown photograph with # in its name is looked at for a camera's data too", () => {
    const dir = bare("nm-exif");
    const at = join(dir, "src/model/museum.json"), m = JSON.parse(readFileSync(at, "utf8"));
    writeFileSync(at, JSON.stringify({ ...m, media_policy: "strip" }));
    const exif = Buffer.from("http://ns.adobe.com/xap/1.0/\0", "latin1"), len = Buffer.alloc(2); len.writeUInt16BE(exif.length + 2);
    const photo = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe1]), len, exif, Buffer.from([0xff, 0xd9])]);
    for (const f of ["a.jpg", "b#1.jpg"]) put(dir, `media/uploads/${f}`, photo);
    rec(dir, "r-0001.json", { ...v, id: "r-0001", title: "Mill ledger", media: ["media/uploads/a.jpg", "media/uploads/b#1.jpg"] });
    const said = run(dir, "scripts/check-model.ts").out;
    assert.match(said, /a\.jpg carries/); assert.match(said, /b#1\.jpg carries/);
  });

  it("control: a shown record may list its photograph either way, and a file it doesn't name is still missing", () => {
    const dir = bare("nm-ok");
    for (const f of ["one two.jpg", "b#1.jpg", "c.jpg"]) put(dir, `media/uploads/${f}`);
    rec(dir, "r-0001.json", { ...v, id: "r-0001", title: "Mill ledger", media: ["media/uploads/one%20two.jpg", "media/uploads/one two.jpg", "./media/uploads/b#1.jpg", "media/uploads/c.jpg"] });
    assert.ok(!/ missing/.test(run(dir, "scripts/check-model.ts").out));
    assert.equal(run(dir, "scripts/build-public.ts").code, 0);
    assert.deepEqual(published(dir), ["b#1.jpg", "c.jpg", "one two.jpg"]);
    rec(dir, "r-0001.json", { ...v, id: "r-0001", title: "Mill ledger", media: ["media/uploads/#gone.jpg", "media/uploads/gone%20.jpg"] });
    assert.equal(run(dir, "scripts/check-model.ts").out.match(/ missing/g)?.length, 2);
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
