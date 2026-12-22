/**
 * Words OCR reads off a photograph can hold anything the label does, a slab's
 * certificate number among them. They are sealed in private/ocr, never in an
 * item's record (which lives in git and may be shown). These tests plant a
 * marker in the words and look for it everywhere it must not be: the repo
 * tree and its history, public/, cite.json, the state each tier is sent, the
 * audit log, the backup, error messages, the state dir, the command's output.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { migrateOcr, ocrSpansOf, readOcr } from "../src/ocrstore.ts";
import { createVault, unlockOwner } from "../src/vault.ts";
import { claimedIds, freshMuseum, jsonIn, MW, mw, run, stubModel, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const MARK = "ZQCERT7741";
const WORDS = `1952 TOPPS MICKEY MANTLE No. 311 PSA 7 NM Cert ${MARK}`;
const fx = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/angie/${n}`, import.meta.url)));
const write = (path: string, data: unknown) => writeFileSync(path, JSON.stringify(data, null, 2) + "\n");

/** Every file under a folder, .git and node_modules left out. */
const files = (d: string): string[] =>
  existsSync(d)
    ? readdirSync(d).flatMap((n) => {
        const p = join(d, n);
        if (n === ".git" || n === "node_modules") return [];
        let st;
        try {
          st = statSync(p);
        } catch {
          return [];
        }
        return st.isDirectory() ? files(p) : st.isFile() ? [p] : [];
      })
    : [];
/** The files under `d` that hold the marker, as readable text or as raw bytes. */
const holding = (d: string, mark = MARK) => files(d).filter((f) => readFileSync(f).includes(Buffer.from(mark)) || readFileSync(f, "utf8").includes(mark));
const historyHas = (dir: string, mark = MARK) => execFileSync("git", ["log", "-p", "--all"], { cwd: dir, encoding: "utf8", maxBuffer: 1 << 28 }).includes(mark);
const git = (dir: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe", encoding: "utf8" });

function engine(words: string) {
  const f = join(tmp("ocr-engine"), "ocr.sh");
  writeFileSync(f, `#!/bin/sh\necho "${words}"\n`);
  chmodSync(f, 0o755);
  return f;
}
function collector(name: string) {
  const dir = freshMuseum(name);
  mkdirSync(join(dir, "packs"), { recursive: true });
  copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
  const f = join(dir, "src/model/museum.json");
  write(f, { ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_ocr: true, media_policy: "strip" });
  git(dir, "init", "-q");
  git(dir, "add", "-A");
  git(dir, "commit", "-qm", "a collector museum");
  return dir;
}
const items = (dir: string) => jsonIn(join(dir, "src/model/records")).filter((r) => r.kind === "object");

describe("sealed OCR: a locked upload", () => {
  it("probe 1: seals the words at once, with no key, and no clear copy lands in the repo, the state, the output or history", async () => {
    const dir = collector("ocr-locked");
    createVault(dir, "a passcode for the vault"); // the vault exists, and no one holds its key: it is locked
    const model = await stubModel([], (task) => (task === "fields" ? { fields: [{ field: "player", value: "MICKEY MANTLE" }, { field: "cert_number", value: MARK }] } : { pairs: [], questions: [], gaps: [], links: [] }));
    try {
      const intake = join(tmp("ocr-locked-in"), "in");
      mkdirSync(intake, { recursive: true });
      copyFileSync(new URL("./fixtures/angie/plate-01.jpg", import.meta.url), join(intake, "card.jpg"));
      const scratch = tmp("ocr-locked-tmp");
      const out = await mw(["add", intake, "--museum", dir], { MW_MODEL_URL: model.url, MW_OCR_CMD: engine(WORDS), TMPDIR: scratch });
      assert.equal(out.code, 0, out.out);
      assert.ok(!out.out.includes(MARK), "the command's output shows the words");
      const r = items(dir)[0];
      assert.deepEqual(ocrSpansOf(dir, r.source.input_hash), ["ocr"], "the words are sealed");
      assert.deepEqual(holding(dir), [], "a clear copy is in the museum folder");
      assert.equal(historyHas(dir), false);
      assert.ok(!JSON.stringify(jsonIn(join(dir, "src/data/corrections"))).includes(MARK), "a proposal holds the value");
      assert.deepEqual(holding(scratch), [], "the temp folder");
    } finally {
      model.server.close();
    }
  });
});

describe("sealed OCR at the desk: tiers, leaks, audit, backup", () => {
  let dir: string;
  let b: Box;
  let owner: ReturnType<typeof client>;
  let state: string;
  let model: Awaited<ReturnType<typeof stubModel>>;
  const as = async (passcode: string, name: string) => {
    const x = client(b.url);
    const r = await x.req("login", { passcode, name });
    assert.equal(r.status, 200, `${name}: ${JSON.stringify(r.body)}`);
    return x;
  };
  const slice = () => readFileSync(join(dir, "public/data/museum.json"), "utf8");
  const sweep = (label: string) => {
    assert.deepEqual(holding(dir), [], `${label}: the repo tree (private/ included) holds the words`);
    assert.deepEqual(holding(join(dir, "public")), [], `${label}: public/`);
    assert.ok(!(existsSync(join(dir, "public/data/cite.json")) && readFileSync(join(dir, "public/data/cite.json"), "utf8").includes(MARK)), `${label}: cite.json`);
    assert.equal(historyHas(dir), false, `${label}: git history`);
  };

  before(async () => {
    process.env.MW_OCR_CMD = engine(WORDS);
    model = await stubModel([], (task) =>
      task === "fields"
        ? { fields: [{ field: "player", value: "MICKEY MANTLE" }, { field: "year", value: "1952" }, { field: "grader", value: "PSA" }, { field: "cert_number", value: MARK }] }
        : { pairs: [], questions: [], gaps: [], links: [] },
    );
    process.env.MW_MODEL_URL = model.url;
    dir = collector("ocr-desk");
    state = tmp("ocr-desk-state");
    b = await box(dir, state);
    owner = client(b.url);
    assert.equal((await owner.req("setup", { code: b.setupCode, passcode: "owner passcode ok", name: "Owner" })).status, 200);
    for (const [tier, pass] of [["family", "family passcode ok"], ["appraiser", "appraiser passcode ok"], ["operator", "operator passcode ok"]]) assert.equal((await owner.req("tier-set", { tier, passcode: pass })).status, 200, tier);
    const up = await owner.upload("aaaaaaaaaaaa", "front.jpg", fx("plate-01.jpg"));
    assert.equal(up.status, 200);
    assert.equal((await owner.req("ingest", { intake: "aaaaaaaaaaaa", propose: true })).body.ok, true);
  });
  after(() => {
    b.server.close();
    model.server.close();
    delete process.env.MW_OCR_CMD;
    delete process.env.MW_MODEL_URL;
  });

  it("probe 1 (at the desk): an operator's upload, with no key in hand, seals the words too, and the vault key is never needed", async () => {
    const op = await as("operator passcode ok", "Op");
    assert.equal((await op.upload("bbbbbbbbbbbb", "second.jpg", fx("plate-02.jpg"))).status, 200);
    const r = await op.req("ingest", { intake: "bbbbbbbbbbbb", propose: true });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    assert.equal(items(dir).length, 2);
    assert.ok(items(dir).every((i) => ocrSpansOf(dir, i.source.input_hash).length === 1));
    sweep("after the operator's upload");
    assert.deepEqual(holding(state), [], "the state folder");
  });

  it("probe 2: owner and family resolve the cited words; operator and appraiser never do, by state, queue, or error", async () => {
    const fam = await as("family passcode ok", "Anna");
    const op = await as("operator passcode ok", "Op");
    const app = await as("appraiser passcode ok", "Val");
    for (const tier of ["family", "operator"]) assert.equal((await owner.req("register-private-share", { tier, on: true })).status, 200, "the owner allows this way in to see private records");
    const seen = async (x: ReturnType<typeof client>) => JSON.stringify((await x.req("state")).body);
    assert.ok((await seen(owner)).includes(MARK), "the owner sees the words");
    assert.ok((await seen(fam)).includes(MARK), "the family sees the words");
    assert.ok(!(await seen(op)).includes(MARK), "the operator is sent the words");
    assert.ok(!(await seen(app)).includes(MARK), "the appraiser is sent the words");
    // The operator still sees that there are chips, never the words they rest on.
    const queue = JSON.stringify((await op.req("state")).body);
    assert.ok(queue.includes("MICKEY MANTLE") || queue.includes("player"), "the operator still works the queue");
    // Refusals say nothing of the words.
    const field = jsonIn(join(dir, "src/data/corrections")).find((c) => c.kind === "field" && c.status === "proposed");
    for (const [who, x] of [["operator", op], ["appraiser", app], ["family", fam]] as const) {
      const r = await x.req("keep", { id: field.id });
      assert.ok(!JSON.stringify(r.body).includes(MARK), `${who}'s refusal shows the words`);
      assert.notEqual(r.status, 200, `${who} kept a proposal on sealed words`);
    }
  });

  it("probe 3: the planted words are nowhere in public/, cite.json, the slice, the repo tree or history: private, shown, public-no-value, and show-then-hide", async () => {
    sweep("private");
    const item = claimedIds(dir)[0]; // the one item added
    for (const v of ["public", "public-no-value", "private"]) {
      const r = await owner.req("visibility", { id: item, visibility: v });
      assert.equal(r.status, 200, JSON.stringify(r.body));
      sweep(v === "private" ? "show-then-hide" : v);
      assert.ok(!slice().includes(MARK));
      if (v === "public") assert.ok(slice().includes(item), "the item is shown");
    }
    assert.ok(!slice().includes(item), "hidden again");
  });

  it("probe 7: the audit log records that the words were opened, by kind and tier, and holds no value", async () => {
    const log = (await owner.req("audit")).body;
    assert.equal(log.intact, true);
    const opened = log.entries.filter((e: { action: string }) => e.action === "ocr-read");
    assert.ok(opened.some((e: { tier: string }) => e.tier === "owner"));
    assert.ok(opened.some((e: { tier: string }) => e.tier === "family"));
    assert.ok(!opened.some((e: { tier: string }) => e.tier === "operator" || e.tier === "appraiser"), "an operator or appraiser opened words");
    assert.ok(opened.every((e: { field?: string }) => e.field && !/\s/.test(e.field)), "each says which kind of read, by route name");
    const raw = readFileSync(join(dir, "private/audit.log"), "utf8");
    for (const s of [MARK, "MANTLE", "TOPPS"]) assert.ok(!raw.includes(s), `the audit log holds ${s}`);
  });

  it("probe 6: the sealed backup carries the words into a fresh clone; a wrong passcode reveals none", async () => {
    spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-qam", "now"], { cwd: dir });
    const got = await owner.req("backup");
    assert.equal(got.status, 200);
    const file = join(tmp("ocr-backup"), "mine.mwbackup");
    writeFileSync(file, Buffer.from(got.body as ArrayBuffer));
    assert.ok(!readFileSync(file).includes(Buffer.from(MARK)), "the backup shows the words");
    const fresh = join(tmp("ocr-fresh"), "m");
    execFileSync("git", ["clone", "-q", dir, fresh]);
    assert.equal(existsSync(join(fresh, "private")), false);
    const restore = (pass: string) => spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", MW, "restore", file, "--into", fresh], { env: { ...process.env, MW_PASSCODE: pass }, encoding: "utf8" });
    const bad = restore("not the passcode");
    assert.notEqual(bad.status, 0);
    assert.ok(!(bad.stdout + bad.stderr).includes(MARK));
    assert.deepEqual(holding(fresh), [], "a refused restore left words");
    assert.equal(existsSync(join(fresh, "private")), false);
    assert.equal(restore("owner passcode ok").status, 0);
    const item = items(fresh)[0];
    assert.deepEqual(readOcr(fresh, unlockOwner(fresh, "owner passcode ok"), item.source.input_hash).map((s) => s.text), [WORDS]);
    assert.deepEqual(holding(fresh), [], "restored words are still sealed on disk");
    const b2 = await box(fresh, tmp("ocr-fresh-state"));
    try {
      const x = client(b2.url);
      assert.equal((await x.req("setup", { code: b2.setupCode, passcode: "owner passcode ok", name: "Owner" })).status, 200);
      assert.ok(JSON.stringify((await x.req("state")).body).includes(MARK), "the restored desk resolves the words");
    } finally {
      b2.server.close();
    }
  });
});

describe("sealed OCR: migration and the check", () => {
  const legacy = async (name: string) => {
    // Make a real item, then put its words back into the record in the clear, as an older version kept them.
    const dir = collector(name);
    createVault(dir, "a passcode for the vault");
    const intake = join(tmp(`${name}-in`), "in");
    mkdirSync(intake, { recursive: true });
    copyFileSync(new URL("./fixtures/angie/plate-01.jpg", import.meta.url), join(intake, "card.jpg"));
    const out = await mw(["add", intake, "--museum", dir], { MW_OCR_CMD: engine(WORDS), MW_MODEL_URL: "http://127.0.0.1:1" });
    assert.equal(out.code, 0, out.out);
    const rec = items(dir)[0];
    const path = join(dir, `src/model/records/${rec.id}.json`);
    write(path, { ...rec, passages: [{ id: "ocr", text: WORDS, machine_read: true }] });
    rmSync(join(dir, "private/ocr"), { recursive: true, force: true });
    git(dir, "add", "-A");
    git(dir, "commit", "-qm", "an older version's record, with the words in the clear");
    return { dir, path, hash: rec.source.input_hash as string };
  };

  it("probe 4: migration seals each clear passage, strips the record, and is idempotent", async () => {
    const { dir, path, hash } = await legacy("ocr-mig");
    assert.equal(run(dir, "scripts/check-model.ts").code !== 0, true, "the check refuses the clear record");
    const first = migrateOcr(dir);
    assert.equal(first.length, 1);
    assert.equal(readFileSync(path, "utf8").includes(MARK), false);
    assert.deepEqual(readOcr(dir, unlockOwner(dir, "a passcode for the vault"), hash).map((s) => s.text), [WORDS]);
    assert.deepEqual(holding(dir), [], "no clear copy in the tree");
    const snapshot = files(dir).map((f) => [f, statSync(f).mtimeMs, readFileSync(f).length].join());
    assert.deepEqual(migrateOcr(dir), [], "a second run finds nothing");
    assert.deepEqual(files(dir).map((f) => [f, statSync(f).mtimeMs, readFileSync(f).length].join()), snapshot, "and changes nothing");
    assert.equal(run(dir, "scripts/check-model.ts").code, 0, run(dir, "scripts/check-model.ts").out);
    // The plain truth the owner is told: git history is not rewritten.
    assert.equal(historyHas(dir), true, "the earlier commit still holds the old words; sealing before pilot data is why this matters");
  });

  it("probe 4: an interrupted migration loses nothing, and a retry leaves no clear copy and no strays", async () => {
    const { dir, path, hash } = await legacy("ocr-mig-stop");
    assert.throws(() => migrateOcr(dir, { stopAfter: 1 }), /interrupted/);
    assert.deepEqual(readOcr(dir, unlockOwner(dir, "a passcode for the vault"), hash).map((s) => s.text), [WORDS], "sealed before it stopped");
    assert.ok(readFileSync(path, "utf8").includes(MARK), "the record is whole: the old words still there, nothing half-written");
    JSON.parse(readFileSync(path, "utf8"));
    assert.equal(migrateOcr(dir).length, 1, "the retry finishes it");
    assert.deepEqual(holding(dir), []);
    assert.ok(files(join(dir, "private")).every((f) => !f.endsWith(".tmp")), "no stray temp files");
    assert.equal(run(dir, "scripts/check-model.ts").code, 0);
  });

  it("probe 4: a desk that starts over an older museum seals it, commits it, and notes it in the audit log", async () => {
    const { dir } = await legacy("ocr-mig-box");
    const b = await box(dir, tmp("ocr-mig-state"));
    try {
      assert.deepEqual(holding(dir), []);
      assert.match(git(dir, "log", "-1", "--format=%s"), /Seal OCR text out of 1 item record/);
      assert.equal(git(dir, "status", "--porcelain").trim(), "");
      const audit = readFileSync(join(dir, "private/audit.log"), "utf8");
      assert.match(audit, /"action":"ocr-migrated"/);
      assert.ok(!audit.includes(MARK));
    } finally {
      b.server.close();
    }
  });

  it("probe 5: the check refuses OCR text in an item record: as passages, nested, renamed, or just long", async () => {
    const dir = collector("ocr-check");
    createVault(dir, "a passcode for the vault");
    const intake = join(tmp("ocr-check-in"), "in");
    mkdirSync(intake, { recursive: true });
    copyFileSync(new URL("./fixtures/angie/plate-01.jpg", import.meta.url), join(intake, "card.jpg"));
    assert.equal((await mw(["add", intake, "--museum", dir], { MW_OCR_CMD: engine(WORDS), MW_MODEL_URL: "http://127.0.0.1:1" })).code, 0);
    const rec = items(dir)[0];
    const path = join(dir, `src/model/records/${rec.id}.json`);
    const good = readFileSync(path, "utf8");
    assert.equal(run(dir, "scripts/check-model.ts").code, 0, "the sealed item passes");
    const planted: [string, Record<string, unknown>][] = [
      ["passages", { ...rec, passages: [{ id: "ocr", text: WORDS, machine_read: true }] }],
      ["a renamed top-level field", { ...rec, label_words: WORDS }],
      ["an unlisted field", { ...rec, extra: "x" }],
      ["nested in source", { ...rec, source: { ...rec.source, scan_text: WORDS } }],
      ["nested deeper", { ...rec, fields: { nested: { ocr_result: [WORDS] } } }],
      ["an innocent name, a long text", { ...rec, notes: "x ".repeat(200) + WORDS }],
      ["under source with a new name", { ...rec, source: { ...rec.source, words: WORDS } }],
    ];
    for (const [label, bad] of planted) {
      write(path, bad);
      const r = run(dir, "scripts/check-model.ts");
      assert.notEqual(r.code, 0, `${label} was accepted`);
    }
    writeFileSync(path, good);
    assert.equal(run(dir, "scripts/check-model.ts").code, 0);
  });
});
