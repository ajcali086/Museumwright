/**
 * Retest of the MW-OVS-011 and MW-OVS-016 fixes (main at b104fb3): three ways round them.
 *
 * MW-OVS-017: an entity's label is its name. The check lets a label be spelled by ANY of its anchors, so an
 * entity anchored to a shown record and a hidden one can carry, as its label, a name only the hidden record
 * holds (a shown alias satisfies the check). The fixes drop the hidden anchor and keep the label: the name
 * reaches the public slice and the shareable copy.
 *
 * MW-OVS-018: a held-off record's own file. Intake copies every document and photograph into
 * public/images/uploads/<id>.<ext> and commits it. Holding an unverified record off the visitor view hides its
 * JSON, not that file: the box serves it to anyone at /images/uploads/<id>.txt (ids are sequential), the host
 * deploys public/ as it is, and the shareable copy (a paired phone's export) keeps it, since only JSON is scrubbed.
 *
 * MW-OVS-019: the shareable copy drops meta/sequences.json, because its `claims` map names every record id,
 * hidden ones included, and a file that still names one is deleted. Without it the copy is not a museum
 * (isMuseum looks for meta/sequences.json), so whoever it is shared with can't open it.
 *
 * Each fails on b104fb3, passes after a fix.
 *
 * Build's note: the deploy check ("is not left in public/ for the host to deploy after a build") runs but is marked
 * todo. Uploads live inside public/, and moving them is a design question for Shuck (ruling pending, 2026-12-21);
 * the box and the shareable copy are fixed. Drop the todo when that ruling lands and is built.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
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

const files = (root: string): string[] =>
  readdirSync(root).flatMap((f) => (statSync(join(root, f)).isDirectory() ? files(join(root, f)) : [join(root, f)]));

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

describe("retest of b104fb3: ways round the MW-OVS-011 and MW-OVS-016 fixes", () => {
  let dir: string;
  let b: Box;
  let owner: ReturnType<typeof client>;
  let copy: string;
  let checked: { code: number | null; out: string };

  before(async () => {
    dir = freshMuseum("retest-b104");
    write(dir, "src/model/records/r-0001.json", { ...v, id: "r-0001", kind: "document", title: "Letter", passages: [{ id: "p1", text: "Sam flew out of Martinez in 1941." }] });
    // Unverified, no visibility of its own: held off the visitor view by the 2026-12-20 ruling. Its file is where intake puts it.
    write(dir, "src/model/records/r-0002.json", { rights_holder: "unknown", held: true, credit: "", status: "unverified", id: "r-0002", kind: "document", title: "Diary", media: ["public/images/uploads/r-0002.txt"], passages: [{ id: "p1", text: `Uncle ${SECRET} hid the deed in 1941.` }] });
    writeFileSync(join(dir, "public/images/uploads/r-0002.txt"), `Uncle ${SECRET} hid the deed in 1941.\n`);
    write(dir, "src/model/entities/uncle.json", { id: "5a3c0002", slug: "uncle", kind: "person", label: SECRET, anchors: ["r-0001", "r-0002"], aliases: [{ name: "Sam", sources: ["r-0001"] }] });
    const seq = JSON.parse(readFileSync(join(dir, "meta/sequences.json"), "utf8"));
    seq.record.next = 3;
    seq.claims = { ...(seq.claims ?? {}), "sha256:1111": "r-0001", "sha256:2222": "r-0002" };
    write(dir, "meta/sequences.json", seq);
    checked = run(dir, "scripts/check-model.ts");
    run(dir, "scripts/build-public.ts");
    git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "fixture");
    b = await box(dir, tmp("retest-b104-state"));
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    const r = await owner.req("export?shareable=1");
    assert.equal(r.status, 200);
    const at = tmp("retest-b104-x");
    writeFileSync(join(at, "x.tar.gz"), Buffer.from(r.body as ArrayBuffer));
    copy = join(at, "out");
    mkdirSync(copy);
    execFileSync("tar", ["-xzf", join(at, "x.tar.gz"), "-C", copy]);
  });
  after(() => b?.server.close());

  it("the fixture is a museum the check accepts (so a build publishes it)", () => {
    assert.equal(checked.code, 0, checked.out);
  });

  describe("MW-OVS-017 a label only a hidden anchor spells", () => {
    it("is not in the public slice", () => {
      const slice = readFileSync(join(dir, "public/data/museum.json"), "utf8");
      assert.ok(!slice.includes(SECRET), "public/data/museum.json carries the hidden record's name as an entity label");
    });
    it("is not in the shareable copy", () => {
      const hit = files(copy).filter((f) => f.endsWith(".json")).find((f) => readFileSync(f, "utf8").includes(SECRET));
      assert.equal(hit, undefined, `the shareable copy carries the name in ${hit}`);
    });
  });

  describe("MW-OVS-018 a held-off record's own file", () => {
    it("is not served by the box", async () => {
      const r = await getRaw(b, "/images/uploads/r-0002.txt");
      assert.ok(!(r.status === 200 && r.text.includes(SECRET)), `GET /images/uploads/r-0002.txt answered ${r.status} with the diary's words`);
    });
    it("is not left in public/ for the host to deploy after a build", { todo: "deploy side of MW-OVS-018: where uploads live awaits Shuck's ruling" }, () => {
      const hit = files(join(dir, "public")).find((f) => !f.includes("/admin/") && readFileSync(f).toString("latin1").includes(SECRET));
      assert.equal(hit, undefined, `public/ holds the diary's words in ${hit}`);
    });
    it("is not in the shareable copy", () => {
      const hit = files(copy).find((f) => readFileSync(f).toString("latin1").includes(SECRET));
      assert.equal(hit, undefined, `the shareable copy carries the diary's words in ${hit}`);
    });
  });

  describe("MW-OVS-019 the shareable copy is still a museum", () => {
    it("keeps meta/sequences.json, without the hidden record's claim", () => {
      const f = join(copy, "meta/sequences.json");
      assert.ok(existsSync(f), "meta/sequences.json was deleted from the shareable copy");
      assert.ok(!readFileSync(f, "utf8").includes("r-0002"));
    });
  });
});
