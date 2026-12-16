/**
 * MW-OVS-003: a move asked for while photographs were being taken in finished,
 * the intake's commit landed in the old folder, and "delete the old folder"
 * would then have removed those photographs. A move now waits for an intake or
 * a people scan; an intake waits for a move.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { Mover } from "../src/move.ts";
import type { AppHooks } from "../src/serve/appinfo.ts";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const PASS = "owner passcode ok";
const fx = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/angie/${n}`, import.meta.url)));
const intake = () => Array.from({ length: 12 }, () => Math.floor(Math.random() * 16).toString(16)).join("");

describe("move during intake is refused (MW-OVS-003)", () => {
  let b: Box;
  let o: ReturnType<typeof client>;
  let started = 0;
  let status: "idle" | "working" = "idle";
  let dest: string;
  before(async () => {
    const root = join(tmp("mdi"), "Museumwright Collection");
    mkdirSync(join(root, "Backups"), { recursive: true });
    const col = join(root, "Collection");
    const src = freshMuseum("mdi");
    mkdirSync(join(src, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(src, "packs/collector.json"));
    const f = join(src, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_ocr: true, media_policy: "strip" }, null, 2) + "\n");
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: src, stdio: "pipe" });
    g("init", "-q"); g("add", "-A"); g("commit", "-qm", "a collector museum");
    execFileSync("cp", ["-r", src, col]);
    const reader = join(tmp("mdi-ocr"), "ocr.sh");
    writeFileSync(reader, `#!/bin/sh\nsleep 3\necho "1952 TOPPS"\n`);
    chmodSync(reader, 0o755);
    process.env.MW_OCR_CMD = reader;
    const mover = new Mover({ current: () => root, isSynced: (p) => (p === root ? "OneDrive" : undefined), pause: async () => undefined, resume: async () => undefined, remember: () => undefined });
    const hooks: AppHooks = {
      version: "9.9.9", build: "abc", dataDir: root, logFile: "/tmp/x.log", boxName: "mill.local", setBoxName() {}, port: () => 8787, phone: () => false, addresses: () => [], ocr: () => true, git: () => true,
      warnings: () => [], update: () => null, stop() {}, setPhone: async () => undefined, backupsDir: join(root, "Backups"), startAtLogin: () => false, setStartAtLogin() {},
      move: { sync: () => "OneDrive", blocked: () => undefined, suggest: () => dest, check: (d) => mover.check(d), start: (d, k) => (started++, mover.start(d, k, 10)), status: () => ({ ...mover.status(), state: status }), deleteOld: () => mover.deleteOld() },
    };
    b = await box(col, tmp("mdi-state"), { app: hooks });
    o = client(b.url);
    await o.req("setup", { code: b.setupCode, passcode: PASS, name: "Owner" });
    await o.req("vault-init", { passcode: PASS }); // a collector museum may already have its register
    dest = join(tmp("mdi-dest"), "Moved Collection");
  });
  after(() => {
    b?.server.close();
    delete process.env.MW_OCR_CMD;
  });

  it("a move asked for 0.7 s into an intake gets 409, starts nothing, and the intake finishes where it began", async () => {
    const a = intake();
    await o.upload(a, "plate-01.jpg", fx("plate-01.jpg"));
    const taking = o.req("ingest", { intake: a, propose: false });
    await new Promise((ok) => setTimeout(ok, 700));
    const r = await o.req("app-move", { dest, passcode: PASS });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    assert.match(r.body.refusal ?? r.body.error ?? JSON.stringify(r.body), /being taken in/);
    assert.equal(started, 0, "no move began");
    assert.equal(existsSync(dest), false, "nothing at the new place");
    assert.equal((await taking).body.ok, true, "the intake finishes");
  });

  it("an intake asked for while a move is working is refused", async () => {
    status = "working";
    const a = intake();
    await o.upload(a, "plate-02.jpg", fx("plate-02.jpg"));
    const r = await o.req("ingest", { intake: a, propose: false });
    status = "idle";
    assert.equal(r.status, 409);
    assert.match(JSON.stringify(r.body), /being moved/);
  });
});
