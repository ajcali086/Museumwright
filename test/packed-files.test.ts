/** A push stops and names each PDF, Word file or zip in public/ until the owner approves that file, and again if it changes (Andrew, 2026-12-30). Data: SYNTHETIC. */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, describe, it } from "node:test";
import { deflateRawSync } from "node:zlib";
import { chromium } from "playwright-core";
import { box, client, type Box } from "./admin/box.ts";
import { executablePath, noBrowser } from "./admin/browser.ts";
import { isPacked, packedIn, packedWaiting } from "../src/packedfiles.ts";
import { commitToSend } from "../src/pushcheck.ts";
import { freshMuseum, MW, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const PASS = "owner passcode ok";
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" }).trim();
/** A zip of one compressed file, as a Word file is. */
function zip(words: string): Buffer {
  const name = Buffer.from("word/document.xml"), body = deflateRawSync(words), n = (size: 2 | 4, v: number) => { const b = Buffer.alloc(size); b.writeUIntLE(v, 0, size); return b; };
  const head = Buffer.concat([n(2, 20), n(2, 0), n(2, 8), n(4, 0), n(4, 0), n(4, body.length), n(4, Buffer.byteLength(words)), n(2, name.length), n(2, 0)]);
  const local = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), head, name, body]);
  const list = Buffer.concat([Buffer.from("PK\x01\x02", "latin1"), n(2, 20), head, n(2, 0), n(2, 0), n(2, 0), n(4, 0), n(4, 0), name]);
  return Buffer.concat([local, list, Buffer.from("PK\x05\x06", "latin1"), n(2, 0), n(2, 0), n(2, 1), n(2, 1), n(4, list.length), n(4, local.length), n(2, 0)]);
}
const PDF = Buffer.from("%PDF-1.7\n1 0 obj\n<</Filter/FlateDecode>>\nendobj\n");
const JPG = readFileSync(new URL("./fixtures/angie/plate-01.jpg", import.meta.url));

function place(name: string) {
  const dir = freshMuseum(name), bare = tmp(`${name}-remote`);
  const put = (rel: string, bytes: Uint8Array | string) => { mkdirSync(dirname(join(dir, rel)), { recursive: true }); writeFileSync(join(dir, rel), bytes); };
  const commit = (...more: string[]) => { git(dir, "add", "-A", ...more); git(dir, "commit", "-qm", "x"); };
  git(dir, "init", "-q", "-b", "main"); commit();
  git(bare, "init", "-q", "--bare", "-b", "main");
  return { dir, bare, put, commit, sent: () => { try { return git(bare, "rev-parse", "main"); } catch { return ""; } }, head: () => git(dir, "rev-parse", "HEAD") };
}
const open: Box[] = [];
after(() => { for (const b of open) b.server.close(); });
async function desk(p: ReturnType<typeof place>, state = tmp("pf-state")) {
  const b = await box(p.dir, state, { repoVisibility: async () => "private" });
  open.push(b);
  const owner = client(b.url);
  await owner.req("setup", { code: b.setupCode, passcode: PASS, name: "Owner" });
  await owner.req("vault-init", { passcode: PASS });
  await owner.req("remote", { repo: p.bare });
  return { b, owner, state, push: async () => (await owner.req("sync", { action: "push", exposureOk: true })).body };
}

describe("which files are packed", () => {
  it("attack: by what is in it, whatever it is called", () => {
    for (const [what, b] of Object.entries({
      pdf: PDF, "a PDF that begins a little way in": Buffer.concat([Buffer.alloc(900, 32), PDF]), zip: zip("x"), "a zip behind a photograph": Buffer.concat([JPG, zip("x")]),
      "an old Word file": Buffer.from("d0cf11e0a1b11ae1", "hex"), rtf: Buffer.from("{\\rtf1 x}"), gzip: Buffer.from("1f8b0800", "hex"), "7z": Buffer.from("377abcaf271c", "hex"), rar: Buffer.from("Rar!\x1a\x07\x00", "latin1"),
    })) assert.equal(isPacked("notes.txt", b), true, what);
    for (const n of ["a.PDF", "a.docx", "a.doc", "a.zip", "a.xlsx", "a.pptx", "a.odt", "a.epub", "a.tar.gz"]) assert.equal(isPacked(n, Buffer.from("x")), true, n);
  });
  it("control: photographs, pages and the program's own files aren't", () => {
    assert.equal(isPacked("a.jpg", JPG), false);
    assert.equal(isPacked("a.html", Buffer.from("<p>Download the PDF or the zip. PK\x05\x06</p>")), false);
    assert.equal(isPacked("empty.txt", Buffer.alloc(0)), false);
    const p = place("pf-template");
    assert.deepEqual(packedIn(p.dir, p.head()), []);
  });
});

describe("a push from the desk", () => {
  it("attack: stops and names each file; goes once each is approved; asks again when one changes, moves or is approved elsewhere", async () => {
    const p = place("pf-desk"), d = await desk(p);
    assert.equal((await d.push()).ok, true, "control: nothing packed, nothing asked");
    const before = p.sent();
    p.put("public/papers/deed.docx", zip("Bought from Quillfeather")); p.put("public/list.pdf", PDF); p.put("public/images/uploads/scan.jpg", Buffer.concat([JPG, zip("y")]));
    p.commit("-f");
    let r = await d.push();
    assert.equal(r.ok, false);
    assert.equal(r.needsFiles, true);
    assert.deepEqual(r.files.map((f: { path: string }) => f.path), ["public/images/uploads/scan.jpg", "public/list.pdf", "public/papers/deed.docx"]);
    for (const f of r.files) assert.ok(r.refusal.includes(f.path));
    assert.equal(p.sent(), before, "nothing was sent");

    const [scan, list, deed] = r.files;
    assert.equal((await d.owner.req("sync", { action: "approve-file", ...scan })).body.ok, true);
    assert.equal((await d.owner.req("sync", { action: "approve-file", ...list })).body.ok, true);
    assert.deepEqual((await d.push()).files.map((f: { path: string }) => f.path), [deed.path], "only the one that is left");
    // an approval is for the content the owner was asked about
    p.put(deed.path, zip("Bought from Quillfeather for 82746193")); p.commit();
    assert.equal((await d.owner.req("sync", { action: "approve-file", ...deed })).status, 409);
    r = await d.push();
    assert.equal((await d.owner.req("sync", { action: "approve-file", ...r.files[0] })).body.ok, true);
    assert.equal((await d.push()).ok, true);
    assert.equal(p.sent(), p.head());

    p.put("public/note.txt", "Ordinary."); p.commit();
    assert.equal((await d.push()).ok, true, "approved once is enough while it stays as it is");
    p.put(list.path, Buffer.concat([PDF, Buffer.from("more")])); p.commit();
    assert.deepEqual((await d.push()).files.map((f: { path: string }) => f.path), [list.path], "changed");
    rmSync(join(p.dir, list.path)); p.put("public/other.pdf", PDF); p.commit();
    assert.deepEqual((await d.push()).files.map((f: { path: string }) => f.path), ["public/other.pdf"], "another name");
    assert.equal(packedWaiting(p.dir, commitToSend(p.dir)!, tmp("pf-elsewhere")).length, 3, "approvals stay on this computer, outside the museum");
    writeFileSync(join(d.state, "approved-files.json"), "{ damaged");
    assert.equal((await d.push()).files.length, 3, "a damaged list approves nothing");
    rmSync(join(p.dir, "public/papers"), { recursive: true }); rmSync(join(p.dir, "public/other.pdf")); rmSync(join(p.dir, "public/images/uploads"), { recursive: true }); p.commit();
    assert.equal((await d.push()).ok, true, "taken out");
  });

  it("attack: no one but the owner approves, and what is on disk but not committed is neither asked about nor sent", async () => {
    const p = place("pf-who"), d = await desk(p);
    p.put("public/list.pdf", PDF); p.commit();
    const [f] = (await d.push()).files;
    assert.ok([401, 403].includes((await client(d.b.url).req("sync", { action: "approve-file", ...f })).status), "not signed in");
    await d.owner.req("tier-set", { tier: "operator", passcode: "operator passcode ok" });
    const op = client(d.b.url);
    await op.req("login", { passcode: "operator passcode ok", name: "Op" });
    assert.equal((await op.req("sync", { action: "approve-file", ...f })).status, 403);
    assert.equal(existsSync(join(d.state, "approved-files.json")), false);
    await d.owner.req("sync", { action: "approve-file", ...f });
    p.put("public/later.pdf", PDF);
    assert.equal((await d.push()).ok, true);
    assert.equal(git(p.bare, "ls-tree", "-r", "--name-only", "main", "--", "public/later.pdf"), "");
  });
});

describe("the Sync screen, in Chromium", { skip: noBrowser }, () => {
  it("asks about each file by name; saying no to one sends nothing, and yes to all sends", async () => {
    const p = place("pf-screen"), d = await desk(p);
    p.put("public/deed.docx", zip("x")); p.put("public/list.pdf", PDF); p.commit();
    const browser = await chromium.launch({ executablePath });
    try {
      const page = await browser.newPage(), asked: string[] = [];
      let no = "list.pdf";
      page.on("dialog", (x) => { asked.push(x.message()); void (no && x.message().includes(no) ? x.dismiss() : x.accept()); });
      await page.goto(`${d.b.url}/desk/`);
      await page.getByLabel("Passcode").fill(PASS);
      await page.getByLabel(/Your name/).fill("Owner");
      await page.getByRole("button", { name: "Sign in" }).click();
      await page.locator("#nav").waitFor();
      await page.goto(`${d.b.url}/desk/#/sync`);
      const send = page.getByRole("button", { name: "Send the box's commits" });
      await send.click();
      await page.getByText(/can't read inside these files.*Nothing was sent/).first().waitFor();
      assert.equal(asked.length, 2);
      assert.match(asked[0], /^public\/deed\.docx\n/);
      assert.equal(p.sent(), "");
      no = "";
      await send.click();
      await page.getByText("Sent the box's commits to GitHub").first().waitFor();
      assert.equal(asked.length, 3, "only the file that was left is asked about");
      assert.equal(p.sent(), p.head());
    } finally { await browser.close(); }
  });
});

describe("mw sync", () => {
  it("attack: stops and names each file; --approve lets that file go, as it is", () => {
    const p = place("pf-cli"), home = tmp("pf-cli-home");
    git(p.dir, "remote", "add", "origin", p.bare);
    const sync = (...a: string[]) => { const r = spawnSync(process.execPath, [MW, "sync", "--exposure-ok", ...a], { cwd: p.dir, encoding: "utf8", input: "", env: { ...process.env, XDG_STATE_HOME: home, MW_REPO_VISIBILITY_FOR_TESTS: "private" } }); return { code: r.status, out: r.stdout + r.stderr }; };
    p.put("public/a list.pdf", PDF); p.put("public/deed.docx", zip("x")); p.commit();
    let r = sync();
    assert.notEqual(r.code, 0);
    assert.match(r.out, /mw sync --approve "public\/a list\.pdf" --approve "public\/deed\.docx"/);
    r = sync("--approve", "public/a list.pdf");
    assert.notEqual(r.code, 0);
    assert.ok(!r.out.includes("a list.pdf") && r.out.includes("public/deed.docx"), r.out);
    assert.equal(p.sent(), "");
    r = sync("--approve=public/deed.docx");
    assert.equal(r.code, 0, r.out);
    assert.equal(p.sent(), p.head());
    p.put("public/deed.docx", zip("changed")); p.commit();
    assert.notEqual(sync().code, 0);
    assert.equal(sync("--approve", "public/deed.docx", "--approve", "public/a list.pdf").code, 0);
  });
});
