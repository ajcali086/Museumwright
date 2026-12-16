/**
 * Five review findings against 0.1.4: a lock ends a face scan, the synphorus
 * environment is checked once and strictly, and a corpus file ends mode 0600.
 * (Deleting the old folder needs the passcode: test/move-desk.test.ts. The
 * move's health check over https: test/app-move-https.test.ts.)
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { scannedHashes } from "../src/faces.ts";
import { enabled, takeFlag } from "../src/synphorus.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const PASS = "owner passcode ok";
const fx = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/angie/${n}`, import.meta.url)));

describe("a lock ends a face scan", () => {
  let b: Box;
  let dir: string;
  before(async () => {
    dir = freshMuseum("rf-faces");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_policy: "strip" }, null, 2) + "\n");
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    g("init", "-q");
    g("add", "-A");
    g("commit", "-qm", "a collector museum");
    const stub = join(tmp("rf-stub"), "slow.mjs");
    // Slow on purpose: each photograph takes 500ms, so the lock lands mid-scan.
    writeFileSync(stub, `const c = []; for await (const d of process.stdin) c.push(d);\nawait new Promise((ok) => setTimeout(ok, 500));\nconsole.log(JSON.stringify([{ box: [0.2, 0.1, 0.3, 0.4], score: 0.99, embedding: Array.from({ length: 16 }, (_, d) => 0.01 * d + 0.1) }]));\n`);
    b = await box(dir, tmp("rf-state"));
    const c = client(b.url);
    await c.req("setup", { code: b.setupCode, passcode: PASS, name: "Owner" });
    for (const p of ["plate-01.jpg", "plate-02.jpg", "plate-03.jpg"]) {
      const intake = Array.from({ length: 12 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
      await c.upload(intake, p, fx(p));
      assert.equal((await c.req("ingest", { intake })).body.ok, true);
    }
    process.env.MW_FACE_CMD = `"${process.execPath}" "${stub}"`;
  });
  after(() => {
    b?.server.close();
    delete process.env.MW_FACE_CMD;
  });
  it("locking the desk mid-scan stops it; nothing further is opened or kept", async () => {
    const c = client(b.url);
    await c.req("faces-scan", {});
    await new Promise((ok) => setTimeout(ok, 700)); // one photograph is read, the next is being looked at
    await c.req("lock", {});
    await new Promise((ok) => setTimeout(ok, 2500));
    const after = scannedHashes(dir).length;
    assert.ok(after < 3, `the scan did not finish (${after} of 3 kept)`);
    await new Promise((ok) => setTimeout(ok, 1500));
    assert.equal(scannedHashes(dir).length, after, "and it kept nothing after the lock");
  });
});

describe("the synphorus environment is checked once, strictly, and never midway", () => {
  it("a mistyped MW_SYNPHORUS_OFF is refused at the start, and ignored during a run", () => {
    const keep = process.env.MW_SYNPHORUS_OFF;
    try {
      process.env.MW_SYNPHORUS_OFF = "seam";
      assert.throws(() => takeFlag([]), /No such stage "seam"/);
      assert.doesNotThrow(() => enabled("seams"), "a run is never stopped by it");
      assert.equal(enabled("seams"), true, "the unknown name turns nothing off");
      process.env.MW_SYNPHORUS_OFF = " Seams , TYPOS ";
      assert.doesNotThrow(() => takeFlag([]));
      assert.equal(enabled("seams"), false, "names are lower-cased");
      assert.equal(enabled("typos"), false);
      assert.equal(enabled("pairing"), true);
    } finally {
      keep === undefined ? delete process.env.MW_SYNPHORUS_OFF : (process.env.MW_SYNPHORUS_OFF = keep);
    }
  });
});

describe("a corpus file is private even when it overwrites an older one", () => {
  it("a 0644 file ends 0600, with no temporary left behind", async () => {
    const dir = freshMuseum("rf-corpus");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_policy: "strip" }, null, 2) + "\n");
    const bx = await box(dir, tmp("rf-cstate"));
    try {
      await client(bx.url).req("setup", { code: bx.setupCode, passcode: PASS, name: "Owner" });
    } finally {
      bx.server.close();
    }
    const out = join(tmp("rf-out"), "corpus.json");
    writeFileSync(out, "old", { mode: 0o644 });
    chmodSync(out, 0o644);
    assert.equal(statSync(out).mode & 0o777, 0o644);
    const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", new URL("../src/cli.ts", import.meta.url).pathname, "experiment", "export-corpus", dir, "--out", out], { env: { ...process.env, MW_PASSCODE: PASS }, encoding: "utf8" });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.equal(statSync(out).mode & 0o777, 0o600);
    assert.equal(JSON.parse(readFileSync(out, "utf8")).label, "real");
    assert.deepEqual(readdirSync(join(out, "..")), ["corpus.json"]);
  });
});
