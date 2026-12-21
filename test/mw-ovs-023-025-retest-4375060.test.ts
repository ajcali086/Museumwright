/**
 * MW-OVS-023: a link in public/ to a hidden record's file. MW-OVS-024: sourceless alias on an entity anchored only to shown records is published.
 * MW-OVS-025: the hidden-files cache stats every record and upload on every public request.
 * Each check fails on 4375060 and passes after a fix.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, type Box } from "./admin/box.ts";
import { freshMuseum, run, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const SECRET = "Zebulon Quarrytown";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });
const v = { rights_holder: "unknown", held: true, status: "verified", credit: "" };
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

describe("retest of 4375060", () => {
  let dir: string;
  let b: Box;
  let checked: { code: number | null; out: string };
  before(async () => {
    dir = freshMuseum("retest-4375");
    write(dir, "src/model/records/r-0001.json", { ...v, id: "r-0001", kind: "document", title: "Letter", passages: [{ id: "p1", text: "Sam flew out of Martinez in 1941." }] });
    write(dir, "src/model/records/r-0002.json", { rights_holder: "unknown", held: true, credit: "", status: "unverified", id: "r-0002", kind: "document", title: "Diary", media: ["public/images/uploads/r-0002.txt"], passages: [{ id: "p1", text: `Uncle ${SECRET} hid the deed in 1941.` }] });
    writeFileSync(join(dir, "public/images/uploads/r-0002.txt"), `Uncle ${SECRET} hid the deed in 1941.\n`);
    symlinkSync("r-0002.txt", join(dir, "public/images/uploads/letter-scan.txt"));
    write(dir, "src/model/entities/sam.json", { id: "5a3c0004", slug: "sam", kind: "person", label: "Sam", anchors: ["r-0001"], aliases: [{ name: SECRET, sources: [] }], notes: [] });
    checked = run(dir, "scripts/check-model.ts");
    run(dir, "scripts/build-public.ts");
    git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "fixture");
    b = await box(dir, tmp("retest-4375-state"));
  });
  after(() => b?.server.close());

  it("the fixture is a museum the check accepts", () => assert.equal(checked.code, 0, checked.out));

  it("MW-OVS-023 a link with an ordinary name does not serve a hidden record's file", async () => {
    const r = await getRaw(b, "/images/uploads/letter-scan.txt");
    assert.ok(!(r.status === 200 && r.text.includes(SECRET)), `answered ${r.status} with the diary's words`);
  });

  it("MW-OVS-024 an alias spelled by no record is not published", () => {
    assert.ok(!readFileSync(join(dir, "public/data/museum.json"), "utf8").includes(SECRET), "public/data/museum.json carries the typed alias");
  });
});

describe("MW-OVS-025 a public request does not stat the whole collection", () => {
  let b: Box;
  before(async () => {
    const dir = freshMuseum("retest-4375-big");
    for (let i = 1; i <= 2000; i++) {
      const id = `r-${String(i).padStart(4, "0")}`;
      writeFileSync(join(dir, `src/model/records/${id}.json`), JSON.stringify({ id, kind: "image", title: `Photo ${i}`, caption: "x".repeat(400), held: true, status: i % 2 ? "unverified" : "verified", media: [`public/images/uploads/${id}.jpg`] }));
      writeFileSync(join(dir, `public/images/uploads/${id}.jpg`), "x");
    }
    run(dir, "scripts/build-public.ts");
    b = await box(dir, tmp("retest-4375-big-state"));
  });
  after(() => b?.server.close());

  it("50 requests for a public file take under 150 ms (3 ms each)", async () => {
    await getRaw(b, "/viewer.css");
    const t0 = performance.now();
    for (let i = 0; i < 50; i++) await getRaw(b, "/viewer.css");
    const ms = performance.now() - t0;
    assert.ok(ms < 150, `50 requests took ${Math.round(ms)} ms`);
  });
});
