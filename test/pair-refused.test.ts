/**
 * MW-OVS-040, the same fault in pairing: a pairing the check refuses must leave both items' private files where they were. The photographs and
 * their sealed words are not in git, so taking the write back never brought them back. Data: SYNTHETIC.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { createHash } from "node:crypto";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";

const fx = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/angie/${n}`, import.meta.url)));
const PRIVATE = ["private/media", "private/ocr", "private/faces"];

describe("a pairing the check refuses changes no private file (SYNTHETIC)", () => {
  let dir: string, b: Box, owner: ReturnType<typeof client>, a = "", z = "";
  const git = (...x: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...x], { cwd: dir, encoding: "utf8", stdio: "pipe" }).trim();
  const files = () => Object.fromEntries(PRIVATE.flatMap((d) => { try { return readdirSync(join(dir, d)).map((f) => [`${d}/${f}`, createHash("sha256").update(readFileSync(join(dir, d, f))).digest("hex")]); } catch { return []; } }).sort());
  const upload = async (name: string, bytes: Uint8Array, n: number) => {
    const intake = n.toString(16).padStart(12, "0");
    assert.equal((await owner.upload(intake, name, bytes)).status, 200);
    const r = await owner.req("ingest", { intake });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    return r.body.made[0] as string;
  };
  const question = join("src/model/questions", "who-took-it.json");

  before(async () => {
    dir = freshMuseum("pair-refused");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_ocr: true, media_policy: "strip" }, null, 2));
    git("init", "-q"); git("add", "-A"); git("commit", "-qm", "m");
    const engine = join(tmp("pair-refused-engine"), "ocr.sh");
    writeFileSync(engine, "#!/bin/sh\necho 'SYNTHETIC words'\n");
    chmodSync(engine, 0o755);
    process.env.MW_OCR_CMD = engine;
    process.env.MW_MODEL_URL = "http://127.0.0.1:9";
    b = await box(dir, tmp("pair-refused-state"));
    owner = client(b.url);
    assert.equal((await owner.req("setup", { code: b.setupCode, passcode: "owner passcode ok", name: "Owner" })).status, 200);
    a = await upload("one.jpg", fx("plate-01.jpg"), 1);
    z = await upload("two.jpg", fx("plate-02.jpg"), 2);
    mkdirSync(join(dir, "src/model/questions"), { recursive: true });
    writeFileSync(join(dir, question), JSON.stringify({ id: "who-took-it", title: "Who took it?", what_we_know: "A photograph.", what_we_dont: "Who.", what_might_answer_it: "A letter.", evidence_needed: "A name.", last_known_source: [z], entities: [], status: "open", evidence: [], curator: "Owner", date: "2026-12-27", visibility: "private" }, null, 2) + "\n");
    git("add", "-A"); git("commit", "-qm", "a question that rests on the item that would go");
    const c = (await owner.req("state")).body.check;
    assert.equal(c.ok, true, JSON.stringify(c.problems));
  });
  after(() => { b?.server.close(); delete process.env.MW_OCR_CMD; delete process.env.MW_MODEL_URL; });

  it("the photographs and their sealed words are as they were, and the museum still passes its check", async () => {
    const was = files(), head = git("rev-parse", "HEAD");
    assert.ok(Object.keys(was).some((f) => f.startsWith("private/media/")) && Object.keys(was).some((f) => f.startsWith("private/ocr/")), JSON.stringify(was));
    const r = await owner.req("pair", { id: z, into: a, confirmConflict: true });
    assert.match(String(r.body.refusal), /nothing was kept.*no such record/s, JSON.stringify(r.body));
    assert.equal(git("rev-parse", "HEAD"), head);
    assert.deepEqual(files(), was);
    assert.equal((await owner.req("state")).body.check.ok, true);
  });

  it("a photograph an earlier version's refused pairing left under the other item's name is never written over", async () => {
    const left = `private/media/${a}-2.jpg`;
    writeFileSync(join(dir, left), "SYNTHETIC: somebody's only copy");
    const was = files();
    assert.ok(!(await owner.req("pair", { id: z, into: a, confirmConflict: true })).body.ok);
    assert.deepEqual(files(), was);
    const intake = "3".padStart(12, "0");
    assert.equal((await owner.upload(intake, "three.jpg", fx("plate-03.jpg"))).status, 200);
    const r = await owner.req("ingest", { intake, attach: a });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    assert.equal(files()[left], was[left], "adding a photograph leaves it alone too");
  });

  it("one the check lets through moves them, and leaves nothing behind", async () => {
    git("rm", "-q", question); git("commit", "-qm", "the question goes");
    const was = files();
    const r = await owner.req("pair", { id: z, into: a, confirmConflict: true });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    const now = files();
    assert.deepEqual(Object.values(now).sort(), Object.values(was).sort(), "the same sealed files, under the other item's names");
    assert.ok(!Object.keys(now).some((f) => f.startsWith(`private/media/${z}`)));
    assert.equal(JSON.parse(readFileSync(join(dir, `src/model/records/${a}.json`), "utf8")).media.length, 3);
  });
});
