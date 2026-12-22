/**
 * MW-OVS-018, Build's own edges: the box refuses a hidden record's file however it is asked for, and still serves a shown one.
 * Attacks named: a held-off record's upload fetched by guessing the next id, with the path's letters changed in case, with its dots
 * percent-encoded, through a dot-segment, by a second file named for the record (<id>-1.jpg), and a private record's file listed
 * in its media. The shareable copy leaves each of them out, and keeps the shown record's file.
 * nameByShown (MW-OVS-017 in the copy): the label goes to a name a shown anchor spells, or the entity goes.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, run, tmp } from "./helpers.ts";
import { nameByShown } from "../src/serve/shareable.ts";
import { hiddenFiles, namedFor } from "../src/serve/withheld.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });
const base = { rights_holder: "unknown", held: true, credit: "", kind: "document" };

const get = (b: Box, path: string) =>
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

describe("MW-OVS-018 the box and the shareable copy keep a hidden record's files off", () => {
  let dir: string;
  let b: Box;
  let copy: string;

  before(async () => {
    dir = freshMuseum("ovs018-edges");
    write(dir, "src/model/records/r-0001.json", { ...base, status: "verified", id: "r-0001", title: "Letter", media: ["media/uploads/r-0001.txt"], passages: [{ id: "p1", text: "shown words" }] });
    write(dir, "src/model/records/r-0002.json", { ...base, status: "unverified", id: "r-0002", title: "Diary", media: ["media/uploads/r-0002.txt"], passages: [{ id: "p1", text: "held words" }] });
    write(dir, "src/model/records/r-0003.json", { ...base, status: "verified", visibility: "private", id: "r-0003", title: "Will", media: ["media/uploads/will-scan.txt"], passages: [{ id: "p1", text: "private words" }] });
    writeFileSync(join(dir, "media/uploads/r-0001.txt"), "SHOWN-FILE\n");
    writeFileSync(join(dir, "media/uploads/r-0002.txt"), "HELD-FILE\n");
    writeFileSync(join(dir, "media/uploads/r-0002-1.jpg"), "HELD-SECOND\n");
    writeFileSync(join(dir, "media/uploads/will-scan.txt"), "PRIVATE-FILE\n");
    const seq = JSON.parse(readFileSync(join(dir, "meta/sequences.json"), "utf8"));
    seq.record.next = 4;
    write(dir, "meta/sequences.json", seq);
    run(dir, "scripts/build-public.ts");
    git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "fixture");
    b = await box(dir, tmp("ovs018-edges-state"));
    const owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    const r = await owner.req("export?shareable=1");
    assert.equal(r.status, 200);
    const at = tmp("ovs018-edges-x");
    writeFileSync(join(at, "x.tar.gz"), Buffer.from(r.body as ArrayBuffer));
    copy = join(at, "out");
    mkdirSync(copy);
    execFileSync("tar", ["-xzf", join(at, "x.tar.gz"), "-C", copy]);
  });
  after(() => b?.server.close());

  it("lists the hidden records' files, and not the shown one's", () => {
    assert.deepEqual([...hiddenFiles(dir)].sort(), ["media/uploads/r-0002-1.jpg", "media/uploads/r-0002.txt", "media/uploads/will-scan.txt", "public/images/uploads/r-0002.txt", "public/images/uploads/will-scan.txt"]);
  });

  // Andrew, 2026-12-21: "uploads out, deploy". The host deploys public/; the build copies only what a visitor may see.
  it("the build copies the shown record's file into public/ for the host, and no hidden one", () => {
    assert.equal(readFileSync(join(dir, "public/images/uploads/r-0001.txt"), "utf8"), "SHOWN-FILE\n");
    for (const f of ["r-0002.txt", "r-0002-1.jpg", "will-scan.txt"]) assert.ok(!existsSync(join(dir, "public/images/uploads", f)), f);
  });

  for (const path of ["/images/uploads/r-0002.txt", "/images/uploads/R-0002.TXT", "/images/uploads/r-0002%2etxt", "/images/x/../uploads/r-0002.txt", "/images/uploads/./r-0002.txt", "/images/uploads/r-0002-1.jpg", "/images/uploads/will-scan.txt"])
    it(`refuses ${path}`, async () => {
      const r = await get(b, path);
      assert.ok(!/HELD|PRIVATE/.test(r.text), `${path} answered ${r.status}: ${r.text}`);
    });

  it("still serves the shown record's file", async () => {
    const r = await get(b, "/images/uploads/r-0001.txt");
    assert.equal(r.status, 200);
    assert.match(r.text, /SHOWN-FILE/);
  });

  it("the shareable copy leaves the hidden files out and keeps the shown one", () => {
    // The copy renames every ID (Shuck, 2026-12-21), so the files are told apart by what they hold, not by name.
    for (const u of ["media/uploads", "public/images/uploads"]) {
      const there = existsSync(join(copy, u)) ? readdirSync(join(copy, u)) : [];
      const held = there.map((f) => readFileSync(join(copy, u, f), "utf8")).filter((t) => /HELD-FILE|HELD-SECOND|PRIVATE-FILE/.test(t));
      assert.deepEqual(held, [], `${u}: a hidden record's file is in the copy`);
    }
    const kept = readdirSync(join(copy, "media/uploads")).filter((f) => f !== ".gitkeep");
    assert.deepEqual(kept.map((f) => readFileSync(join(copy, "media/uploads", f), "utf8")), ["SHOWN-FILE\n"]);
    assert.match(kept[0], /^r-[0-9a-z]{10}\.txt$/, "renamed, no sequential ID");
  });

  // MW-OVS-022 keeps the hidden list between requests: it must still follow a record the owner hides (run last; it changes the fixture).
  it("refuses a shown record's file as soon as the record is made private", async () => {
    assert.equal((await get(b, "/images/uploads/r-0001.txt")).status, 200);
    const f = join(dir, "src/model/records/r-0001.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), visibility: "private" }, null, 2) + "\n");
    const r = await get(b, "/images/uploads/r-0001.txt");
    assert.ok(!/SHOWN-FILE/.test(r.text), `answered ${r.status}: ${r.text}`);
  });
});

describe("nameByShown: an entity that lost an anchor is named as its shown records spell it", () => {
  const shown = new Map([["r-0001", "Sam flew out of Martinez."]]);
  it("keeps a label a shown anchor spells", () => {
    const e = { label: "Sam", anchors: ["r-0001"] };
    assert.equal(nameByShown(e, ["r-0001"], shown), e);
  });
  it("namedFor: the id in any case, then anything but a letter or digit (MW-OVS-021)", () => {
    for (const n of ["r-0002.txt", "R-0002.TXT", "r-0002 copy.txt", "r-0002_back.jpg", "r-0002-1.jpg", "r-0002"]) assert.ok(namedFor(n, "r-0002"), n);
    for (const n of ["r-00021.jpg", "r-0002a.jpg", "r-000.jpg", "xr-0002.jpg"]) assert.ok(!namedFor(n, "r-0002"), n);
  });
  it("swaps in the first alias a shown anchor spells, and drops a sourceless alias no shown anchor spells (MW-OVS-020)", () => {
    const e = { label: "Hidden Name", aliases: [{ name: "Nobody" }, { name: "Sam" }], anchors: ["r-0001"] };
    assert.deepEqual(nameByShown(e, ["r-0001#p1"], shown), { label: "Sam", aliases: [], anchors: ["r-0001"] });
  });
  it("keeps an alias that still lists a shown source, and a label a shown anchor spells", () => {
    const e = { label: "Sam", aliases: [{ name: "Samuel", sources: ["r-0001"] }, { name: "Typed only", sources: [] }], anchors: ["r-0001"] };
    assert.deepEqual(nameByShown(e, ["r-0001"], shown), { label: "Sam", aliases: [{ name: "Samuel", sources: ["r-0001"] }], anchors: ["r-0001"] });
  });
  it("drops the entity when no name of it is spelled by a shown anchor", () => {
    assert.equal(nameByShown({ label: "Hidden Name", aliases: [{ name: "Nobody" }] }, ["r-0001"], shown), undefined);
  });
});
