/**
 * Triage at the desk: a decision that tips the history past the threshold
 * retunes the cutoffs in the same commit, the state labels proposals by
 * the new cutoffs, and the owner can undo it.
 */
import assert from "node:assert/strict";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { execFileSync } from "node:child_process";
import { box, client, type Box } from "./admin/box.ts";
import { DEFAULTS, readTriage } from "../src/triage.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const fx = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/angie/${n}`, import.meta.url)));

describe("at the desk", () => {
  let dir: string;
  let b: Box;
  let owner: ReturnType<typeof client>;
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe", encoding: "utf8" });
  before(async () => {
    dir = freshMuseum("triage-desk");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_ocr: true, media_policy: "strip" }, null, 2));
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "m");
    const engine = join(tmp("triage-engine"), "ocr.sh");
    writeFileSync(engine, `#!/bin/sh\necho "1952 TOPPS MICKEY MANTLE No. 311 PSA 7"\n`);
    chmodSync(engine, 0o755);
    process.env.MW_OCR_CMD = engine;
    process.env.MW_MODEL_URL = "http://127.0.0.1:9";
    b = await box(dir, tmp("triage-state"));
    owner = client(b.url);
    assert.equal((await owner.req("setup", { code: b.setupCode, passcode: "owner passcode ok", name: "Owner" })).status, 200);
  });
  after(() => {
    b?.server.close();
    delete process.env.MW_OCR_CMD;
    delete process.env.MW_MODEL_URL;
  });

  it("enough real decisions retune the cutoffs in the commit of the decision that tips it; the desk labels by them; the owner can undo it", async () => {
    assert.deepEqual(readTriage(dir).cutoffs, DEFAULTS);
    let n = 0;
    let tuned = false;
    for (; n < 8 && !tuned; n++) {
      const intake = `${(n + 1).toString(16).padStart(12, "d")}`;
      const bytes = Uint8Array.from([...fx(n % 2 ? "plate-01.jpg" : "plate-02.jpg"), ...Array.from({ length: n + 1 }, (_, i) => i + 1)]);
      assert.equal((await owner.upload(intake, "first.jpg", bytes)).status, 200);
      const r = await owner.req("ingest", { intake, propose: true });
      assert.equal(r.body.ok, true, JSON.stringify(r.body));
      const st = (await owner.req("state")).body;
      const chips = st.queue.filter((q: any) => q.kind === "field" && q.status === "proposed").sort((a: any, b: any) => b.rank - a.rank);
      assert.ok(chips.every((q: any) => ["stage", "review", "low"].includes(q.triage)), "every open chip is labelled");
      // This owner keeps the better-ranked half and drops the rest.
      const half = Math.ceil(chips.length / 2);
      for (const c of chips.slice(0, half)) assert.equal((await owner.req("keep", { id: c.id })).status, 200);
      const rest = chips.slice(half).map((c: any) => c.id);
      if (rest.length) assert.equal((await owner.req("decide", { ids: rest, status: "rejected" })).status, 200);
      tuned = readTriage(dir).log.length > 0;
    }
    const t = readTriage(dir);
    assert.ok(tuned, `retuned after ${n} photographs: ${JSON.stringify(t.cutoffs)}`);
    assert.ok(t.cutoffs.stage >= 1.5 && t.cutoffs.stage <= 6);
    assert.match(git("log", "--format=%s", "-n", "3", "--", "src/data/triage.json").split("\n")[0], /./);
    const st = (await owner.req("state")).body;
    assert.equal(st.triage.stage, t.cutoffs.stage);
    assert.equal(st.triage.changes, t.log.length);
    const undo = await owner.req("triage-revert", {});
    assert.equal(undo.status, 200, JSON.stringify(undo.body));
    assert.equal(readTriage(dir).log.length, t.log.length - 1);
    assert.deepEqual(readTriage(dir).cutoffs, t.log.at(-1)!.from);
  });
});
