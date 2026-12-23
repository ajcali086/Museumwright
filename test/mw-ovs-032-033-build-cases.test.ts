/**
 * Build's own cases for MW-OVS-032 and 033, beside the designers' proof test: each names the attack it closes, and the ordinary cases the
 * fixes must not break.
 */
import assert from "node:assert/strict";
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, type Box } from "./admin/box.ts";
import { freshMuseum, mw, run, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const SECRET = "Zebulon Quarrytown";
const OUTSIDE = "OUTSIDE-THE-MUSEUM-032";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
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

describe("MW-OVS-032 folders the box answers with their index.html", () => {
  let dir: string;
  let b: Box;
  before(async () => {
    dir = freshMuseum("ovs032-build");
    write(dir, "src/model/records/r-0002.json", { ...base, status: "unverified", id: "r-0002", title: "Diary", media: ["media/uploads/r-0002.txt"], passages: [{ id: "p1", text: `Uncle ${SECRET} hid the deed.` }] });
    writeFileSync(join(dir, "media/uploads/r-0002.txt"), `Uncle ${SECRET} hid the deed.\n`);
    const outsideDir = mkdtempSync(join(tmpdir(), "mw-ovs032-out-"));
    writeFileSync(join(outsideDir, "index.html"), `${OUTSIDE}\n`);
    run(dir, "scripts/build-public.ts");
    // A whole folder that is a link out of the museum.
    symlinkSync(outsideDir, join(dir, "public/gallery"));
    // A folder under /images/uploads whose index.html is a link to a hidden record's file (git checks it out though the folder is ignored).
    mkdirSync(join(dir, "public/images/uploads/sub"), { recursive: true });
    symlinkSync("../../../../media/uploads/r-0002.txt", join(dir, "public/images/uploads/sub/index.html"));
    // Ordinary folders with a real index.html.
    mkdirSync(join(dir, "public/docs"), { recursive: true });
    writeFileSync(join(dir, "public/docs/index.html"), "<!doctype html><title>Docs</title>REAL DOCS PAGE");
    mkdirSync(join(dir, "public/images/uploads/page"), { recursive: true });
    writeFileSync(join(dir, "public/images/uploads/page/index.html"), "<!doctype html><script>alert(1)</script>");
    b = await box(dir, tmp("ovs032-build-state"));
  });
  after(() => b?.server.close());

  it("attack: a folder that is itself a link out of the museum answers 404 at /gallery/ and /gallery", async () => {
    for (const p of ["/gallery/", "/gallery"]) {
      const r = await get(b, p);
      assert.equal(r.status, 404, `${p}: ${r.text}`);
      assert.ok(!r.text.includes(OUTSIDE));
    }
  });
  it("attack: a folder under /images/uploads whose index.html links to a hidden record's file answers 404", async () => {
    for (const p of ["/images/uploads/sub/", "/images/uploads/sub"]) {
      const r = await get(b, p);
      assert.equal(r.status, 404, `${p}: ${r.text}`);
      assert.ok(!r.text.includes(SECRET));
    }
  });
  it("a real index.html in a folder is still served as the museum's page", async () => {
    const r = await get(b, "/docs/");
    assert.equal(r.status, 200);
    assert.match(r.text, /REAL DOCS PAGE/);
    assert.match(String(r.headers["content-type"]), /text\/html/);
  });
  it("attack: a real index.html in a folder under /images/ goes out as plain text to download, sandboxed (026 through a folder)", async () => {
    const r = await get(b, "/images/uploads/page/");
    assert.match(String(r.headers["content-type"]), /text\/plain/);
    assert.match(String(r.headers["content-disposition"]), /attachment/);
    assert.match(String(r.headers["content-security-policy"]), /sandbox/);
  });
  it("attack: the build takes links out of public/images/uploads, at any depth, and leaves real files", () => {
    writeFileSync(join(dir, "public/images/uploads/sub/real.txt"), "a real file\n");
    symlinkSync("../../../media/uploads/r-0002.txt", join(dir, "public/images/uploads/top-link.txt"));
    // The /gallery link out of the museum now stops the build (links in public/, S1, 2026-12-22); it goes, and the build clears the rest.
    const stopped = run(dir, "scripts/build-public.ts");
    assert.notEqual(stopped.code, 0);
    assert.match(stopped.out, /public\/gallery/);
    rmSync(join(dir, "public/gallery"));
    const r = run(dir, "scripts/build-public.ts");
    assert.equal(r.code, 0, r.out);
    assert.ok(!existsSync(join(dir, "public/images/uploads/sub/index.html")) && !lstatExists(join(dir, "public/images/uploads/sub/index.html")), "the link in sub/ is still there");
    assert.ok(!lstatExists(join(dir, "public/images/uploads/top-link.txt")), "the top-level link is still there");
    assert.equal(readFileSync(join(dir, "public/images/uploads/sub/real.txt"), "utf8"), "a real file\n");
  });
});

function lstatExists(p: string) {
  try {
    lstatSync(p);
    return true;
  } catch {
    return false;
  }
}

describe("MW-OVS-033 what a drive keeps on its own", () => {
  it("attack: deleted files in RECYCLER and a drive's system folder are not taken in; zip and Mac leftovers add no skip record", async () => {
    const dir = freshMuseum("ovs033-build");
    const src = tmp("ovs033-build-drive");
    writeFileSync(join(src, "letter.txt"), "A real letter.\n");
    for (const d of ["RECYCLER/S-1-5-21", "System Volume Information", "__MACOSX/photos", ".AppleDouble"]) mkdirSync(join(src, d), { recursive: true });
    writeFileSync(join(src, "RECYCLER/S-1-5-21/Dc1.txt"), "AN OLD DELETED FILE\n");
    writeFileSync(join(src, "System Volume Information/IndexerVolumeGuid"), "x");
    writeFileSync(join(src, "__MACOSX/photos/._letter.txt"), "x");
    writeFileSync(join(src, ".AppleDouble/letter.txt"), "x");
    mkdirSync(join(src, "Icon"));
    writeFileSync(join(src, "Icon/note.txt"), "A folder called Icon is the owner's own.\n");
    const r = await mw(["add", src], {}, dir);
    assert.equal(r.code, 0, r.out);
    const recs = readdirSync(join(dir, "src/model/records")).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(dir, "src/model/records", f), "utf8")));
    const said = JSON.stringify(recs);
    assert.ok(!said.includes("AN OLD DELETED FILE"), "a deleted file from RECYCLER became a record");
    assert.ok(!/__MACOSX|AppleDouble|System Volume|RECYCLER/.test(said), `a leftover is named: ${recs.map((x) => x.title).join(" ; ")}`);
    assert.equal(recs.length, 2, `expected the letter and Icon/note.txt; got: ${recs.map((x) => x.title).join(" ; ")}`);
  });
});
