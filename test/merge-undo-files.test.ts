/**
 * MW-OVS-040: a merge or a retire, and the files git doesn't hold (a photograph kept in private/, the faces found in it).
 *
 * Named for what went wrong: a merge the check refused had already deleted them, while saying nothing was kept; and an undo that couldn't bring
 * them back said the museum was exactly as it was. Data: SYNTHETIC.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { createVault } from "../src/vault.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";

const boxes: Box[] = [];
after(() => { for (const b of boxes) b.server.close(); });
const HASH = "f".repeat(64), INPUT = `sha256:${"e".repeat(64)}`;
const FACES = `private/faces/${HASH}.sealed`;
const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);
const read = (dir: string, p: string) => readFileSync(join(dir, p), "utf8");
const write = (dir: string, p: string, data: unknown) => { mkdirSync(join(dir, p, ".."), { recursive: true }); writeFileSync(join(dir, p), JSON.stringify(data, null, 2) + "\n"); };
const git = (dir: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, encoding: "utf8", stdio: "pipe" }).trim();

type Opts = { where?: string; faces?: boolean; photo?: boolean; /** something still names r-0002, so the check refuses to let it go */ leaned?: boolean };
/** Two records of the same photograph, marked for merging. r-0002 is the one that goes. */
async function museum(name: string, { where = "public/images/uploads", faces = true, photo = true, leaned = false }: Opts = {}) {
  const dir = freshMuseum(name);
  const held = where === "private/media";
  if (where === "public/images/uploads") {
    rmSync(join(dir, "media/uploads"), { recursive: true, force: true });
    writeFileSync(join(dir, ".gitignore"), read(dir, ".gitignore").split("\n").filter((l) => l.trim() !== "public/images/uploads/").join("\n"));
  }
  mkdirSync(join(dir, where), { recursive: true });
  for (const id of photo ? ["r-0001", "r-0002"] : []) writeFileSync(join(dir, where, `${id}.jpg`), JPEG);
  createVault(dir, "owner passcode ok"); // what is sealed always has its key file: without it, nothing is published
  if (faces) { mkdirSync(join(dir, "private/faces"), { recursive: true }); writeFileSync(join(dir, FACES), "SYNTHETIC sealed faces"); }
  const rec = (id: string, more: object = {}) => ({ id, kind: held ? "object" : photo ? "image" : "document", rights_holder: "unknown", held: true, status: "verified", credit: "", title: `Photo ${id}`, ...(photo ? { caption: "The same photograph", media: [`${where}/${id}.jpg`] } : { passages: [{ id: "p1", text: "The same words" }] }), ...(held ? { visibility: "private" } : {}), ...more });
  write(dir, "src/model/records/r-0001.json", rec("r-0001"));
  write(dir, "src/model/records/r-0002.json", rec("r-0002", photo ? { source: { file: "r-0002.jpg", extracted_at: "2026-12-22T00:00:00Z", input_hash: INPUT, bytes_hashes: [`sha256:${HASH}`] } } : {}));
  if (leaned) write(dir, "src/model/entities/photo.json", { id: "0a1b2c3d", slug: "photo", kind: "person", label: "Photo", aliases: [], anchors: ["r-0002"], notes: [] });
  const span = (id: string) => (photo ? `plate:${id}` : `${id}#p1`);
  write(dir, "src/data/corrections/c-0001.json", { id: "c-0001", kind: "duplicate", target: "r-0001", proposed_text: "r-0001 and r-0002", pair: { a: "r-0001", b: "r-0002" }, cites: ["r-0001", "r-0002"].map((id) => ({ span: span(id), quote: "same" })), reason: "SYNTHETIC: the same thing twice", proposed_by: "mw", date: "2026-12-22", status: "accepted", decided_by: "Owner", decided_on: "2026-12-22" });
  const seq = JSON.parse(read(dir, "meta/sequences.json"));
  seq.record.next = 3; seq.correction.next = 2;
  if (photo) seq.claims = { ...seq.claims, [INPUT]: "r-0002" };
  write(dir, "meta/sequences.json", seq);
  git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "fixture");
  const b = await box(dir, tmp("mw-undo-state"));
  boxes.push(b);
  const owner = client(b.url);
  assert.equal((await owner.req("setup", { code: b.setupCode, passcode: "owner passcode ok", name: "Owner" })).status, 200);
  const c = (await owner.req("state")).body.check;
  assert.equal(c.ok, true, JSON.stringify(c.problems));
  return { dir, owner, before: git(dir, "rev-parse", "HEAD") };
}
const merge = (o: Awaited<ReturnType<typeof museum>>["owner"], more = {}) => o.req("merge", { id: "c-0001", keep: "r-0001", ...more });
const retire = (o: Awaited<ReturnType<typeof museum>>["owner"], more = {}) => o.req("retire", { id: "r-0002", reason: "SYNTHETIC: a copy", ...more });

describe("a merge or a retire the check refuses has deleted nothing (SYNTHETIC)", () => {
  for (const [what, act] of [["merge", merge], ["retire", retire]] as const)
    it(`${what}: the faces found in the photograph are still there`, async () => {
      const { dir, owner, before } = await museum(`mw040-refused-${what}`, { leaned: true });
      const r = await act(owner);
      assert.match(r.body.refusal, /nothing was kept.*no such record/s, "something still names the record, so it can't go");
      assert.equal(git(dir, "rev-parse", "HEAD"), before);
      assert.equal(git(dir, "status", "--porcelain"), "");
      assert.ok(existsSync(join(dir, FACES)), "“nothing was kept” means nothing was lost either");
    });

  it("a photograph kept in private/media is still there", async () => {
    const { dir, owner } = await museum("mw040-refused-private", { where: "private/media", leaned: true });
    assert.match((await merge(owner)).body.refusal, /nothing was kept.*no such record/s);
    assert.ok(existsSync(join(dir, "private/media/r-0002.jpg")));
    assert.ok(existsSync(join(dir, FACES)));
  });

  it("one the check lets through still deletes them", async () => {
    const { dir, owner } = await museum("mw040-kept-private", { where: "private/media" });
    const r = await merge(owner);
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    assert.ok(!existsSync(join(dir, "private/media/r-0002.jpg")));
    assert.ok(!existsSync(join(dir, FACES)));
    assert.ok(existsSync(join(dir, "private/media/r-0001.jpg")), "the one that stays keeps its own");
  });
});

describe("undo never says a merge was put back exactly when it wasn't (SYNTHETIC)", () => {
  for (const [what, act] of [["merge", merge], ["retire", retire]] as const)
    it(`${what}: refused when the photograph's faces are gone, and nothing is touched`, async () => {
      const { dir, owner, before } = await museum(`mw040-undo-${what}`);
      assert.equal((await act(owner)).body.ok, true);
      const head = git(dir, "rev-parse", "HEAD");
      const u = await owner.req("queue-undo", { before });
      assert.equal(u.status, 409, JSON.stringify(u.body));
      assert.match(u.body.refusal ?? u.body.error, /can't be put back exactly/);
      assert.equal(git(dir, "rev-parse", "HEAD"), head);
      assert.equal(git(dir, "status", "--porcelain"), "");
    });

  it("still puts back a merge of two records with no photograph, exactly", async () => {
    const { dir, owner, before } = await museum("mw040-undo-words", { photo: false, faces: false });
    const tree = git(dir, "rev-parse", "HEAD^{tree}");
    assert.equal((await merge(owner)).body.ok, true);
    const u = await owner.req("queue-undo", { before });
    assert.equal(u.body.ok, true, JSON.stringify(u.body));
    assert.equal(git(dir, "rev-parse", "HEAD^{tree}"), tree);
  });

  it("still puts back a merge whose photograph git holds, where faces were never looked for", async () => {
    const { dir, owner, before } = await museum("mw040-undo-photo", { faces: false });
    const tree = git(dir, "rev-parse", "HEAD^{tree}");
    assert.equal((await merge(owner)).body.ok, true);
    const u = await owner.req("queue-undo", { before });
    assert.equal(u.body.ok, true, JSON.stringify(u.body));
    assert.equal(git(dir, "rev-parse", "HEAD^{tree}"), tree);
    assert.ok(existsSync(join(dir, "public/images/uploads/r-0002.jpg")));
  });
});

describe("the preview says what can't be undone (SYNTHETIC)", () => {
  it("for a merge and a retire of a record with a photograph, the same whether or not faces were found", async () => {
    const said = [];
    for (const faces of [true, false]) {
      const { dir, owner } = await museum(`mw040-preview-${faces}`, { faces });
      for (const act of [merge, retire]) {
        const p = await act(owner, { preview: true });
        assert.equal(p.body.preview, true, JSON.stringify(p.body));
        said.push(p.body.warning);
      }
      assert.ok(existsSync(join(dir, "src/model/records/r-0002.json")), "a preview changes nothing");
    }
    assert.equal(new Set(said).size, 1, "it doesn't tell whether there were faces");
    assert.match(said[0], /can't be undone/);
  });

  it("says nothing of the kind where there is no photograph", async () => {
    const { owner } = await museum("mw040-preview-words", { photo: false, faces: false });
    assert.equal((await merge(owner, { preview: true })).body.warning, undefined);
  });
});
