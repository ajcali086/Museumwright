/**
 * Retest of the MW-OVS-018 deploy side (main at 0ba992f, PR #109): held files in media/uploads, and each
 * build copies only shown records' files into public/images/uploads.
 *
 * MW-OVS-029 (the 023 symlink, now wider): a symbolic link committed in media/uploads with an ordinary name
 * (git keeps links, and a pull brings them) is followed twice. The box serves /images/uploads/<name> from
 * media/uploads and opens the link's target, which can be a hidden record's file or ANY file the box can read
 * outside the museum. The build copies the target's bytes into public/images/uploads, the deployed folder.
 *
 * MW-OVS-030: a folder inside media/uploads (the museum's /admin editor and people both make them) stops
 * the build: copyFileSync on a folder throws, so build-public fails and nothing after it runs.
 *
 * MW-OVS-026 check on the new layout: a page under /images/uploads served from media/uploads is still a
 * live page (no sandbox).
 *
 * Each check fails on 0ba992f and passes after a fix.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, type Box } from "./admin/box.ts";
import { freshMuseum, run, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const SECRET = "Zebulon Quarrytown";
const OUTSIDE = "OUTSIDE-THE-MUSEUM-7781";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const v = { rights_holder: "unknown", held: true, status: "verified", credit: "" };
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

describe("retest of 0ba992f: the new uploads layout", () => {
  let dir: string;
  let b: Box;
  let build: { code: number | null; out: string };
  before(async () => {
    dir = freshMuseum("retest-0ba9");
    const outside = join(tmp("retest-0ba9-outside"), "secret.txt");
    writeFileSync(outside, `${OUTSIDE}\n`);
    write(dir, "src/model/records/r-0001.json", { ...v, id: "r-0001", kind: "document", title: "Letter", media: ["media/uploads/r-0001.txt"], passages: [{ id: "p1", text: "Sam flew out of Martinez in 1941." }] });
    write(dir, "src/model/records/r-0002.json", { rights_holder: "unknown", held: true, credit: "", status: "unverified", id: "r-0002", kind: "document", title: "Diary", media: ["media/uploads/r-0002.txt"], passages: [{ id: "p1", text: `Uncle ${SECRET} hid the deed in 1941.` }] });
    writeFileSync(join(dir, "media/uploads/r-0001.txt"), "Sam flew out of Martinez in 1941.\n");
    writeFileSync(join(dir, "media/uploads/r-0002.txt"), `Uncle ${SECRET} hid the deed in 1941.\n`);
    symlinkSync("r-0002.txt", join(dir, "media/uploads/letter-scan.txt"));
    symlinkSync(outside, join(dir, "media/uploads/notes.txt"));
    writeFileSync(join(dir, "media/uploads/page.html"), '<!doctype html><script src="/images/uploads/page.js"></script>');
    b = await box(dir, tmp("retest-0ba9-state"));
  });
  after(() => b?.server.close());

  describe("MW-OVS-029 links in media/uploads", () => {
    it("the box does not serve a hidden record's file through a link", async () => {
      const r = await get(b, "/images/uploads/letter-scan.txt");
      assert.ok(!(r.status === 200 && r.text.includes(SECRET)), `answered ${r.status} with the diary's words`);
    });
    it("the box does not serve a file from outside the museum through a link", async () => {
      const r = await get(b, "/images/uploads/notes.txt");
      assert.ok(!(r.status === 200 && r.text.includes(OUTSIDE)), `answered ${r.status} with a file from outside the museum`);
    });
    it("the build copies neither target into the deployed folder", () => {
      build = run(dir, "scripts/build-public.ts");
      for (const f of ["letter-scan.txt", "notes.txt"]) {
        const p = join(dir, "public/images/uploads", f);
        const text = existsSync(p) ? readFileSync(p, "utf8") : "";
        assert.ok(!text.includes(SECRET) && !text.includes(OUTSIDE), `public/images/uploads/${f} holds the link's target after a build`);
      }
    });
  });

  describe("MW-OVS-026 on the new layout", () => {
    it("a page under /images/uploads served from media/uploads is not a live page", async () => {
      const r = await get(b, "/images/uploads/page.html");
      const csp = String(r.headers["content-security-policy"] ?? "");
      const live = r.status === 200 && /text\/html/.test(String(r.headers["content-type"])) && !/sandbox/.test(csp);
      assert.ok(!live, `served ${r.headers["content-type"]} with policy "${csp}"`);
    });
  });
});

describe("MW-OVS-030 a folder in media/uploads", () => {
  it("does not stop the build, and the shown file is still copied", () => {
    const dir = freshMuseum("retest-0ba9-folder");
    write(dir, "src/model/records/r-0001.json", { ...v, id: "r-0001", kind: "document", title: "Letter", media: ["media/uploads/r-0001.txt"], passages: [{ id: "p1", text: "Sam flew out of Martinez in 1941." }] });
    writeFileSync(join(dir, "media/uploads/r-0001.txt"), "Sam flew out of Martinez in 1941.\n");
    mkdirSync(join(dir, "media/uploads/2026"));
    writeFileSync(join(dir, "media/uploads/2026/scan.jpg"), "x");
    const r = run(dir, "scripts/build-public.ts");
    assert.equal(r.code, 0, r.out);
    assert.ok(existsSync(join(dir, "public/images/uploads/r-0001.txt")));
  });
});
