/**
 * Retest of the MW-OVS-017, 018 and 019 fixes (main at 5fce0ad).
 *
 * MW-OVS-020: an alias with no sources. The Desk's entity editor saves an alias the owner types without
 * picking a record as `sources: []`, and the check needs the label OR an alias to be spelled by ANY anchor.
 * So an entity "Sam", anchored to a shown letter and a hidden diary, can carry the alias "Zebulon Quarrytown"
 * that only the diary spells. The public slice and the shareable copy keep every alias that lists no source.
 *
 * MW-OVS-021: files named for a hidden record but not in its media list, and not "<id>." or "<id>-":
 * the guard matches the id prefix case-sensitively and only with those two separators, so "R-0002.txt"
 * (a different file on Linux), "r-0002 copy.txt" (what Finder calls a duplicate) and "r-0002_back.jpg" are
 * served by the box and kept in the shareable copy.
 *
 * Also measured (not a pass/fail): the box now reads every record file on every public request.
 *
 * Each check fails on 5fce0ad and passes after a fix.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, run, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const SECRET = "Zebulon Quarrytown";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });
const v = { rights_holder: "unknown", held: true, status: "verified", credit: "" };
const files = (root: string): string[] => readdirSync(root).flatMap((f) => (statSync(join(root, f)).isDirectory() ? files(join(root, f)) : [join(root, f)]));
const getRaw = (b: Box, path: string) =>
  new Promise<{ status: number; text: string }>((ok, fail) => {
    const u = new URL(b.url);
    const r = request({ host: "127.0.0.1", port: u.port, path, headers: { host: `127.0.0.1:${u.port}` } }, (res) => {
      let t = "";
      res.on("data", (c) => (t += c));
      res.on("end", () => ok({ status: res.statusCode ?? 0, text: t }));
    });
    r.on("error", fail);
    r.end();
  });

const ODD = ["R-0002.txt", "r-0002 copy.txt", "r-0002_back.jpg"];

describe("retest of 5fce0ad: ways round the MW-OVS-017 and 018 fixes", () => {
  let dir: string;
  let b: Box;
  let copy: string;
  let checked: { code: number | null; out: string };

  before(async () => {
    dir = freshMuseum("retest-5fce");
    write(dir, "src/model/records/r-0001.json", { ...v, id: "r-0001", kind: "document", title: "Letter", passages: [{ id: "p1", text: "Sam flew out of Martinez in 1941." }] });
    write(dir, "src/model/records/r-0002.json", { rights_holder: "unknown", held: true, credit: "", status: "unverified", id: "r-0002", kind: "document", title: "Diary", media: ["public/images/uploads/r-0002.txt"], passages: [{ id: "p1", text: `Uncle ${SECRET} hid the deed in 1941.` }] });
    writeFileSync(join(dir, "public/images/uploads/r-0002.txt"), `Uncle ${SECRET} hid the deed in 1941.\n`);
    for (const n of ODD) writeFileSync(join(dir, "public/images/uploads", n), `Uncle ${SECRET} hid the deed in 1941.\n`);
    // As the Desk's entity editor saves it: the owner typed an alias and picked no record for it.
    write(dir, "src/model/entities/sam.json", { id: "5a3c0003", slug: "sam", kind: "person", label: "Sam", anchors: ["r-0001", "r-0002"], aliases: [{ name: SECRET, sources: [] }], notes: [] });
    checked = run(dir, "scripts/check-model.ts");
    run(dir, "scripts/build-public.ts");
    git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "fixture");
    b = await box(dir, tmp("retest-5fce-state"));
    const owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    const r = await owner.req("export?shareable=1");
    assert.equal(r.status, 200);
    const at = tmp("retest-5fce-x");
    writeFileSync(join(at, "x.tar.gz"), Buffer.from(r.body as ArrayBuffer));
    copy = join(at, "out");
    mkdirSync(copy);
    execFileSync("tar", ["-xzf", join(at, "x.tar.gz"), "-C", copy]);
  });
  after(() => b?.server.close());

  it("the fixture is a museum the check accepts", () => assert.equal(checked.code, 0, checked.out));

  describe("MW-OVS-020 an alias with no sources, spelled only by a hidden anchor", () => {
    it("is not in the public slice", () => {
      assert.ok(!readFileSync(join(dir, "public/data/museum.json"), "utf8").includes(SECRET), "public/data/museum.json carries the alias");
    });
    it("is not in the shareable copy", () => {
      const hit = files(copy).filter((f) => f.endsWith(".json")).find((f) => readFileSync(f, "utf8").includes(SECRET));
      assert.equal(hit, undefined, `the shareable copy carries the alias in ${hit}`);
    });
  });

  describe("MW-OVS-021 a file named for a hidden record in another way", () => {
    for (const n of ODD) {
      it(`the box does not serve /images/uploads/${n}`, async () => {
        const r = await getRaw(b, `/images/uploads/${encodeURIComponent(n)}`);
        assert.ok(!(r.status === 200 && r.text.includes(SECRET)), `answered ${r.status} with the diary's words`);
      });
      it(`the shareable copy leaves out ${n}`, () => {
        assert.ok(!files(copy).some((f) => f.endsWith(`/${n}`)), `${n} is in the copy`);
      });
    }
  });
});

/**
 * MW-OVS-022: since 5fce0ad the box works out the hidden files (reading and parsing every record file,
 * synchronously) on every request for anything under public/. With 2,000 records one static request went from
 * about 1.4 ms (b104fb3) to about 125 ms here, and the Desk's one thread is blocked for that time, so a page
 * of thumbnails, or one visitor reloading, stalls everyone. The bound below is loose on purpose.
 */
describe("MW-OVS-022 the box stays quick with a big collection", () => {
  let b: Box;
  before(async () => {
    const dir = freshMuseum("retest-5fce-big");
    for (let i = 1; i <= 2000; i++) {
      const id = `r-${String(i).padStart(4, "0")}`;
      writeFileSync(join(dir, `src/model/records/${id}.json`), JSON.stringify({ id, kind: "image", title: `Photo ${i}`, caption: "x".repeat(400), held: true, status: i % 2 ? "unverified" : "verified", media: [`public/images/uploads/${id}.jpg`] }));
      writeFileSync(join(dir, `public/images/uploads/${id}.jpg`), "x");
    }
    run(dir, "scripts/build-public.ts");
    b = await box(dir, tmp("retest-5fce-big-state"));
  });
  after(() => b?.server.close());

  it("20 requests for a public file take well under a second", async () => {
    await getRaw(b, "/viewer.css");
    const t0 = performance.now();
    for (let i = 0; i < 20; i++) await getRaw(b, "/viewer.css");
    const ms = performance.now() - t0;
    assert.ok(ms < 1000, `20 requests took ${Math.round(ms)} ms`);
  });
});
