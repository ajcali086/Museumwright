/**
 * Hand-written files the notes gate used to pass over (Chief's probes D and E on #118; Andrew, 2026-12-22: fix in #118). A file saved as
 * UTF-16, or with one stray zero byte, counted as "not text"; one over 8 MB was skipped. Now the first two are read, and the last is refused
 * by name, on every surface: the site build, the box, the desk's push, `mw sync` and the shareable copy. Data: SYNTHETIC (made-up names).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { noteIndex, scanFile, SCAN_LIMIT } from "../src/notescan.ts";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, MW, run, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const TITLE = "The Quillfeather Letters";
const swap = (b: Buffer) => Buffer.from(b).swap16();
const le = (s: string) => Buffer.from(s, "utf16le"), be = (s: string) => swap(le(s));
const page = `<p>Ask about ${TITLE}.</p>`;
const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16]), Buffer.from("JFIF\0")]);
const pad = (b: Buffer, size: number) => Buffer.concat([b, Buffer.alloc(size - b.length, 0x20)]);
const READ: [string, string, Buffer][] = [
  ["UTF-16 LE with its mark", "le-mark.html", le("\ufeff" + page)],
  ["UTF-16 LE without", "le.html", le(page)],
  ["UTF-16 BE with its mark", "be-mark.html", be("\ufeff" + page)],
  ["UTF-16 BE without", "be.txt", be(page)],
  ["UTF-16 LE named .json", "le.json", le("\ufeff" + JSON.stringify({ note: TITLE }))],
  ["one zero byte at the start", "zero.html", Buffer.from("<!-- \0 -->" + page)],
  ["a zero byte inside the title", "zero-in.html", Buffer.from(page.replace("Quill", "Quill\0"))],
  ["exactly 8 MB", "limit.txt", pad(Buffer.from(page), SCAN_LIMIT)],
];
const BIG: [string, string, Buffer][] = [
  ["a page one byte over 8 MB", "big.html", pad(Buffer.from(page), SCAN_LIMIT + 1)],
  ["a UTF-16 text over 8 MB", "big16.txt", Buffer.concat([le("\ufeff" + page), Buffer.alloc(SCAN_LIMIT, le(" "))])],
  ["a page over 8 MB under a photograph's name", "big.jpg", pad(Buffer.from(page), SCAN_LIMIT + 1)],
];

describe("notes gate: which files are read, refused or passed over", () => {
  const idx = noteIndex({ titles: [TITLE, "Vera Löfgren", "Вера Соколова"], texts: [] });
  const scan = (name: string, b: Uint8Array) => scanFile(name, b.length, (n) => b.subarray(0, n), idx);
  for (const [what, name, b] of READ) it(`attack: ${what} is read`, () => assert.equal(scan(name, b), "mentions"));
  for (const [what, name, b] of BIG) it(`attack: ${what} is refused, not passed over`, () => assert.equal(scan(name, b), "unchecked"));
  it("attack: UTF-16 with a private title in Cyrillic, and with an unseen character inside", () => {
    for (const t of ["Вера Соколова", "The Quill\u200bfeather Letters"]) for (const b of [le(t), be(t), le("\ufeff" + t), be("\ufeff" + t)]) assert.equal(scan("x.txt", b), "mentions", t);
  });
  it("attack: an older Western encoding, and one the page names itself", () => {
    assert.equal(scan("x.html", Buffer.from("Vera Löfgren", "latin1")), "mentions");
    const koi = Buffer.concat([Buffer.from('<meta charset="koi8-r"><p>'), Buffer.from([0xf7, 0xc5, 0xd2, 0xc1, 0x20, 0xf3, 0xcf, 0xcb, 0xcf, 0xcc, 0xcf, 0xd7, 0xc1])]);
    assert.equal(scan("x.html", koi), "mentions");
  });
  it("attack: a page under a photograph's name, or a photograph's first bytes on a page", () => {
    assert.equal(scan("x.jpg", le(page)), "mentions");
    assert.equal(scan("x.html", Buffer.concat([Buffer.from("GIF89a\0"), Buffer.from(page)])), "mentions");
  });
  it("control: a clean UTF-16 page is clean; a real photograph or film passes at any size", () => {
    assert.equal(scan("x.html", le("\ufeff<p>About the mill.</p>")), "clean");
    assert.equal(scan("x.jpg", pad(JPEG, 9 << 20)), "clean");
    assert.equal(scan("x.mp4", pad(Buffer.from("\0\0\0\x18ftypmp42"), 9 << 20)), "clean");
  });
});

describe("notes gate: files that used to be passed over, on every surface", () => {
  let dir: string, bare: string;
  let b: Box;
  let owner: ReturnType<typeof client>;
  const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });
  const put = (files: [string, string, Buffer][]) => {
    for (const [, name, bytes] of files) for (const at of [join("public", name), join("papers", name)]) { mkdirSync(dirname(join(dir, at)), { recursive: true }); writeFileSync(join(dir, at), bytes); }
    git(dir, "add", "-A"); git(dir, "commit", "-qm", "files");
  };
  const drop = (files: [string, string, Buffer][], ...where: string[]) => {
    for (const [, name] of files) for (const w of where) rmSync(join(dir, w, name));
    git(dir, "add", "-A"); git(dir, "commit", "-qm", "files out");
  };
  const status = async (name: string) => { const r = await fetch(`${b.url}/${name}`); await r.arrayBuffer(); return r.status; };
  const copy = async () => {
    const r = await owner.req("export?shareable=1");
    if (r.status !== 200) return { status: r.status, body: r.body as Record<string, string>, has: () => false };
    const at = tmp("unread-x");
    writeFileSync(join(at, "x.tar.gz"), Buffer.from(r.body as ArrayBuffer));
    execFileSync("tar", ["-xzf", join(at, "x.tar.gz"), "-C", at]);
    return { status: 200, body: {} as Record<string, string>, has: (f: string) => existsSync(join(at, f)) };
  };
  const refusedPush = async (names: string[], say: RegExp) => {
    const r = await owner.req("sync", { action: "push" });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    const s = spawnSync(process.execPath, [MW, "sync", "--museum", dir], { encoding: "utf8", env: { ...process.env, MW_PASSCODE: OWNER } });
    assert.notEqual(s.status, 0);
    for (const out of [r.body.refusal as string, s.stdout + s.stderr]) {
      assert.match(out, say);
      for (const n of names) assert.ok(out.includes(`public/${n}`), `${n}: ${out}`);
      assert.ok(!out.includes("Quillfeather"));
    }
    assert.throws(() => git(bare, "rev-parse", "--verify", "main"), "nothing reached the remote");
  };
  before(async () => {
    dir = freshMuseum("unread-files");
    const v = { rights_holder: "unknown", held: true, status: "verified", credit: "", kind: "document" };
    writeFileSync(join(dir, "src/model/records/r-0001.json"), JSON.stringify({ ...v, id: "r-0001", title: "Mill ledger" }, null, 2) + "\n");
    writeFileSync(join(dir, "src/model/records/r-0009.json"), JSON.stringify({ ...v, id: "r-0009", title: TITLE, visibility: "private" }, null, 2) + "\n");
    git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "fixture");
    bare = join(tmp("unread-remote"), "r.git"); git(dir, "init", "-q", "--bare", bare);
    b = await box(dir, tmp("unread-state"));
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    git(dir, "add", "-A"); git(dir, "commit", "-qm", "vault", "--allow-empty");
    assert.equal((await owner.req("remote", { repo: bare })).body.ok, true);
  });
  after(() => b?.server.close());

  it("attack: UTF-16 and zero-byte files naming a private record: build, box, push, `mw sync` and copy", async () => {
    put(READ);
    const names = READ.map(([, n]) => n);
    const built = run(dir, "scripts/build-public.ts");
    assert.notEqual(built.code, 0);
    for (const n of names) { assert.ok(built.out.includes(`public/${n}`), `build: ${n}`); assert.equal(await status(n), 404, `box: ${n}`); }
    await refusedPush(names, /mentions something kept private/);
    const c = await copy();
    assert.equal(c.status, 200);
    for (const n of names) for (const w of ["public", "papers"]) assert.equal(c.has(`${w}/${n}`), false, `copy: ${w}/${n}`);
    assert.ok(c.has("package.json"));
    drop(READ, "public", "papers");
  });
  it("attack: files over 8 MB: each surface stops and names them; nothing is passed over in silence", async () => {
    put(BIG);
    const names = BIG.map(([, n]) => n);
    const built = run(dir, "scripts/build-public.ts");
    assert.notEqual(built.code, 0);
    assert.match(built.out, /over 8 MB, too big to check/);
    for (const n of names) { assert.ok(built.out.includes(`public/${n}`), `build: ${n}`); assert.equal(await status(n), 404, `box: ${n}`); }
    await refusedPush(names, /over 8 MB, too big to check/);
    const c = await copy();
    assert.equal(c.status, 409);
    for (const n of names) assert.ok(/\.jpe?g$/.test(n) || c.body.refusal.includes(`public/${n}`), c.body.refusal);
    const away = client(b.url);
    assert.equal((await owner.req("tier-set", { tier: "family", passcode: "family passcode ok" })).status, 200);
    await away.req("login", { passcode: "family passcode ok", name: "F" });
    const f = await away.req("export");
    assert.notEqual(f.status, 200);
    assert.ok(!JSON.stringify(f.body).includes("big"), "no one but the owner is told a file's name");
    drop(BIG, "public", "papers");
  });
  it("attack: a hand-written .json file, valid JSON, naming a private record: build, box, push, `mw sync` and copy", async () => {
    const J: [string, string, Buffer][] = [
      ["", "hand.json", Buffer.from(JSON.stringify({ note: `Ask about ${TITLE}.` }, null, 2))],
      ["", "deep.json", Buffer.from(JSON.stringify([{ a: { b: [1, { [TITLE]: true }] } }]))],
      ["", "escaped.json", Buffer.from('{"note":"The \\u0051uill\\u200bfeather Letters"}')],
      ["", "map.geojson", Buffer.from('{"type":"Feature","properties":{"name":"The \\u0051uillfeather Letters"}}')],
      ["", "hand16.json", le("\ufeff" + JSON.stringify({ note: TITLE }))],
    ];
    put(J);
    // In the program's own folders too, where only a file named for the ID it holds is the program's.
    const own = ["src/model/hand.json", "src/model/records/hand.json", "src/model/records/r-0044.json", "meta/hand.json", "hand.json"];
    const names = J.map(([, n]) => n);
    const built = run(dir, "scripts/build-public.ts");
    assert.notEqual(built.code, 0);
    for (const n of names) { assert.ok(built.out.includes(`public/${n}`), `build: ${n}`); assert.equal(await status(n), 404, `box: ${n}`); }
    await refusedPush(names, /mentions something kept private/);
    for (const f of own) writeFileSync(join(dir, f), JSON.stringify({ note: TITLE }));
    git(dir, "add", "-A"); git(dir, "commit", "-qm", "own");
    const c = await copy();
    assert.equal(c.status, 200, JSON.stringify(c.body));
    for (const n of names) for (const w of ["public", "papers"]) assert.equal(c.has(`${w}/${n}`), false, `copy: ${w}/${n}`);
    for (const f of own) assert.equal(c.has(f), false, `copy: ${f}`);
    for (const f of ["package.json", "src/model/museum.json", "src/model/evidence.json", "src/model/links.json", "meta/sequences.json", "meta/tombstones.json"]) assert.ok(c.has(f), `the program's own ${f} stays`);
    for (const f of own) rmSync(join(dir, f));
    drop(J, "public", "papers");
  });
  it("attack: a .json file over 8 MB stops the copy by name", async () => {
    const J: [string, string, Buffer][] = [["", "huge.json", Buffer.from(JSON.stringify({ note: TITLE, pad: " ".repeat(SCAN_LIMIT) }))]];
    put(J);
    const c = await copy();
    assert.equal(c.status, 409);
    assert.ok(c.body.refusal.includes("public/huge.json"), c.body.refusal);
    drop(J, "public", "papers");
  });
  it("control: a clean UTF-16 page and a large photograph build, are served, are sent and are in the copy", async () => {
    const OK: [string, string, Buffer][] = [["", "mill.html", le("\ufeff<p>About the mill.</p>")], ["", "mill.jpg", pad(JPEG, SCAN_LIMIT + 5)], ["", "mill.json", Buffer.from('{"note":"About the mill."}')]];
    put(OK);
    const built = run(dir, "scripts/build-public.ts");
    assert.equal(built.code, 0, built.out);
    for (const [, n] of OK) assert.equal(await status(n), 200, n);
    const c = await copy();
    assert.equal(c.status, 200, JSON.stringify(c.body));
    for (const [, n] of OK) { assert.equal(c.has(`public/${n}`), n !== "mill.jpg", n); assert.equal(c.has(`papers/${n}`), false, "not on the site, so not in the copy"); } // that .jpg has no picture in it
    git(dir, "add", "-A"); git(dir, "commit", "-qm", "built", "--allow-empty");
    const r = await owner.req("sync", { action: "push" });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
  });
});
