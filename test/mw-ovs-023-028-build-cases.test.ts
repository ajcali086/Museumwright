/**
 * Build's own cases for MW-OVS-023 to 028, beside the designers' proof tests: what the fixes must also hold once held files live in
 * media/uploads (MW-OVS-018), and what they must not break.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, type Box } from "./admin/box.ts";
import { freshMuseum, run, tmp } from "./helpers.ts";
import { shareableArchive } from "../src/serve/shareable.ts";

process.env.MW_VAULT_FAST = "1";
const SECRET = "Zebulon Quarrytown";
const OUTSIDE = "OUTSIDE-THE-MUSEUM";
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

describe("MW-OVS-023 with held files in media/uploads", () => {
  let dir: string;
  let b: Box;
  before(async () => {
    dir = freshMuseum("ovs023-media");
    write(dir, "src/model/records/r-0001.json", { ...base, status: "verified", id: "r-0001", title: "Letter", media: ["media/uploads/r-0001.txt"], passages: [{ id: "p1", text: "Sam flew out of Martinez in 1941." }] });
    write(dir, "src/model/records/r-0002.json", { ...base, status: "unverified", id: "r-0002", title: "Diary", media: ["media/uploads/r-0002.txt"], passages: [{ id: "p1", text: `Uncle ${SECRET} hid the deed.` }] });
    writeFileSync(join(dir, "media/uploads/r-0001.txt"), "SHOWN LETTER\n");
    writeFileSync(join(dir, "media/uploads/r-0002.txt"), `Uncle ${SECRET} hid the deed.\n`);
    const outside = join(mkdtempSync(join(tmpdir(), "mw-ovs023-out-")), "elsewhere.txt");
    writeFileSync(outside, `${OUTSIDE}\n`);
    run(dir, "scripts/build-public.ts");
    // Links someone could commit (git keeps them; a pull brings them), each with an ordinary name.
    symlinkSync("../../../media/uploads/r-0002.txt", join(dir, "public/images/uploads/scan.txt"));
    symlinkSync(join(dir, "media/uploads/r-0002.txt"), join(dir, "public/images/uploads/scan-abs.txt"));
    symlinkSync(outside, join(dir, "public/images/uploads/notes.txt"));
    symlinkSync(join(dir, "src/model/records/r-0002.json"), join(dir, "public/record.json"));
    symlinkSync("r-0002.txt", join(dir, "media/uploads/thumb.txt"));
    symlinkSync("r-0001.txt", join(dir, "public/images/uploads/shown-link.txt"));
    git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "fixture");
    b = await box(dir, tmp("ovs023-media-state"));
  });
  after(() => b?.server.close());

  for (const [what, path, words] of [
    ["a relative link from public/ into media/uploads", "/images/uploads/scan.txt", SECRET],
    ["an absolute link from public/ into media/uploads", "/images/uploads/scan-abs.txt", SECRET],
    ["a link that leaves the museum", "/images/uploads/notes.txt", OUTSIDE],
    ["a link from public/ to a hidden record's JSON", "/record.json", SECRET],
    ["a link inside media/uploads, served at /images/uploads/", "/images/uploads/thumb.txt", SECRET],
  ] as const) {
    it(`${what} is not served`, async () => {
      const r = await get(b, path);
      assert.ok(!(r.status === 200 && r.text.includes(words)), `${path} answered ${r.status}`);
    });
  }

  it("a shown file is still served, and a link to a shown file inside public/ too", async () => {
    assert.equal((await get(b, "/images/uploads/r-0001.txt")).text, "SHOWN LETTER\n");
    assert.equal((await get(b, "/images/uploads/shown-link.txt")).status, 200);
  });

  it("a record made private by hand (outside the Desk) hides its file on the very next request: no cache delay (MW-OVS-025)", async () => {
    assert.equal((await get(b, "/images/uploads/r-0001.txt")).status, 200);
    const f = join(dir, "src/model/records/r-0001.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), visibility: "private" }, null, 2) + "\n");
    assert.equal((await get(b, "/images/uploads/r-0001.txt")).status, 404);
  });
});

describe("MW-OVS-026 what still works under /images/", () => {
  let b: Box;
  before(async () => {
    const dir = freshMuseum("ovs026-keep");
    run(dir, "scripts/build-public.ts");
    writeFileSync(join(dir, "public/images/uploads/logo.svg"), '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1" height="1"/></svg>');
    writeFileSync(join(dir, "public/images/uploads/deed.pdf"), "%PDF-1.4\n%%EOF\n");
    mkdirSync(join(dir, "public/images/uploads/sub"), { recursive: true });
    writeFileSync(join(dir, "public/images/uploads/sub/page.xml"), "<?xml version='1.0'?><x/>");
    b = await box(dir, tmp("ovs026-keep-state"));
  });
  after(() => b?.server.close());

  it("an SVG stays an image, under a sandbox with no script", async () => {
    const r = await get(b, "/images/uploads/logo.svg");
    assert.match(String(r.headers["content-type"]), /image\/svg\+xml/);
    assert.match(String(r.headers["content-security-policy"]), /sandbox/);
    assert.match(String(r.headers["content-security-policy"]), /default-src 'none'/);
  });
  it("a PDF keeps the museum's policy, unsandboxed, so it still shows", async () => {
    const r = await get(b, "/images/uploads/deed.pdf");
    assert.equal(r.status, 200);
    assert.doesNotMatch(String(r.headers["content-security-policy"]), /sandbox/);
  });
  it("XML there goes out as plain text to download", async () => {
    const r = await get(b, "/images/uploads/sub/page.xml");
    assert.match(String(r.headers["content-type"]), /text\/plain/);
    assert.equal(r.headers["content-disposition"], "attachment");
  });
  it("the museum's own pages outside /images/ are unchanged", async () => {
    const r = await get(b, "/");
    assert.equal(r.status, 200);
    assert.match(String(r.headers["content-type"]), /text\/html/);
    assert.doesNotMatch(String(r.headers["content-security-policy"]), /sandbox/);
  });
});

describe("MW-OVS-024 in the shareable copy", () => {
  it("an entity of shown records keeps a sourceless alias only if one of its records spells it", () => {
    const dir = freshMuseum("ovs024-share");
    write(dir, "src/model/records/r-0001.json", { ...base, status: "verified", id: "r-0001", title: "Letter", passages: [{ id: "p1", text: "Sam (Billy to his brothers) flew out of Martinez in 1941." }] });
    write(dir, "src/model/records/r-0002.json", { ...base, status: "unverified", id: "r-0002", title: "Diary", passages: [{ id: "p1", text: `Uncle ${SECRET} hid the deed.` }] });
    write(dir, "src/model/entities/sam.json", { id: "5a3c0004", slug: "sam", kind: "person", label: "Sam", anchors: ["r-0001"], aliases: [{ name: SECRET, sources: [] }, { name: "Billy", sources: [] }], notes: [] });
    assert.equal(run(dir, "scripts/check-model.ts").code, 0);
    git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "fixture");
    const tgz = shareableArchive(dir, (into) => execFileSync("sh", ["-c", `git archive HEAD | tar -x -C '${into}'`], { cwd: dir }));
    const out = mkdtempSync(join(tmpdir(), "mw-ovs024-out-"));
    execFileSync("tar", ["-xzf", "-", "-C", out], { input: tgz });
    const sam = JSON.parse(readFileSync(join(out, "src/model/entities/sam.json"), "utf8"));
    assert.deepEqual(sam.aliases, [{ name: "Billy", sources: [] }]);
    assert.ok(!readFileSync(join(out, "src/model/entities/sam.json"), "utf8").includes(SECRET));
  });
});
