/**
 * Helpers the program starts never hold the desk still and never run for ever.
 * (The 0.1.x text reader ran with spawnSync, so a slow reader froze every
 * request, the face scan's progress and the phone-access switch with it.)
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { runLimited } from "../src/limits.ts";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const PASS = "owner passcode ok";
const fx = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/angie/${n}`, import.meta.url)));

describe("runLimited", () => {
  it("runs a helper without blocking, and returns what it said", async () => {
    const r = await runLimited(process.execPath, ["-e", "console.log('hello')"], { name: "test helper", ms: 5000 });
    assert.equal(r.ok, true);
    assert.equal(r.stdout.trim(), "hello");
  });
  it("kills a helper that never answers, and says so in plain words", async () => {
    const t0 = Date.now();
    const r = await runLimited(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { name: "The text reader", ms: 300 });
    assert.equal(r.timedOut, true);
    assert.equal(r.ok, false);
    assert.match(r.message!, /The text reader did not answer in less than a second, so it was stopped\./);
    assert.ok(Date.now() - t0 < 3000);
  });
  it("MW_LIMIT_<NAME>_MS overrides the limit", async () => {
    process.env.MW_LIMIT_SLOW_THING_MS = "250";
    try {
      const r = await runLimited(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { name: "slow thing", ms: 60_000 });
      assert.equal(r.timedOut, true);
    } finally {
      delete process.env.MW_LIMIT_SLOW_THING_MS;
    }
  });
});

describe("a slow text reader", () => {
  let b: Box;
  let owner: ReturnType<typeof client>;
  const intake = () => Array.from({ length: 12 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
  const reader = (body: string) => {
    const f = join(tmp("lim-ocr"), "ocr.sh");
    writeFileSync(f, `#!/bin/sh\n${body}\n`);
    chmodSync(f, 0o755);
    process.env.MW_OCR_CMD = f;
  };
  before(async () => {
    const dir = freshMuseum("lim");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_ocr: true, media_policy: "strip" }, null, 2) + "\n");
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    g("init", "-q");
    g("add", "-A");
    g("commit", "-qm", "a collector museum");
    b = await box(dir, tmp("lim-state"));
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: PASS, name: "Owner" });
  });
  after(() => {
    b?.server.close();
    delete process.env.MW_OCR_CMD;
    delete process.env.MW_LIMIT_OCR_MS;
  });

  it("does not hold the desk still while it reads: other requests are answered in under a second, and a second intake is told to wait (409)", async () => {
    reader(`sleep 3\necho "1952 TOPPS MICKEY MANTLE PSA 7"`);
    const a = intake();
    await owner.upload(a, "plate-01.jpg", fx("plate-01.jpg"));
    const taking = owner.req("ingest", { intake: a, propose: false });
    await new Promise((ok) => setTimeout(ok, 700)); // the reader is running now
    const t0 = Date.now();
    const r = await fetch(`${b.url}/desk/api/first-run`);
    assert.equal(r.status, 200);
    assert.ok(Date.now() - t0 < 1000, `the desk answered while the reader worked (${Date.now() - t0} ms)`);
    const second = intake();
    await owner.upload(second, "plate-02.jpg", fx("plate-02.jpg"));
    assert.equal((await owner.req("ingest", { intake: second, propose: false })).status, 409);
    assert.equal((await taking).body.ok, true, "the first one finishes");
  });

  it("a reader that never answers is stopped at its limit, and the photograph goes in unread", async () => {
    reader(`sleep 30`);
    process.env.MW_LIMIT_OCR_MS = "400";
    const c = intake();
    await owner.upload(c, "plate-03.jpg", fx("plate-03.jpg"));
    const t0 = Date.now();
    const r = await owner.req("ingest", { intake: c, propose: false });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    assert.ok(Date.now() - t0 < 10000, "it did not wait the reader out");
  });
});
