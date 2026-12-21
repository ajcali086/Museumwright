/**
 * Gate 1, criterion 7: the forced kill (Andrew, 2026-12-21: "forced kill x5"; held reading: 5 kills per risky operation).
 *
 * Each risky operation runs once uninterrupted to time it, then five more times on a fresh copy of the same museum, and the box
 * (or, for restore, the mw process) is SIGKILLed at 1/6, 2/6 … 5/6 of that time. After each kill the museum is inspected as it was
 * left, then the box is started again and the owner's own way back is used (sign in, Discard on the Sync desk), and inspected again.
 *
 * Data: SYNTHETIC (fixture photographs made distinct by a trailing byte, hand-made records with made-up words). CPU: whatever runs it;
 * the run's labels say which. Nothing here touches a real museum.
 *
 * Usage: node --experimental-strip-types scripts/stress/forced-kill.ts [--out report.json] [--only op,op] [--items 40]
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { cpus, tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

process.env.MW_VAULT_FAST = "1";
process.env.MW_LIBRARY = "off";
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MW = join(ROOT, "bin/mw.mjs");
const CHILD = join(ROOT, "scripts/stress/box-child.ts");
const NODE = [process.execPath, "--experimental-strip-types", "--no-warnings=ExperimentalWarning"];
const OWNER = "forced kill owner passcode";
const arg = (name: string) => { const i = process.argv.indexOf(name); return i > 0 ? process.argv[i + 1] : undefined; };
const OUT = arg("--out");
const ONLY = arg("--only")?.split(",");
const ITEMS = Number(arg("--items") ?? 40);
const KILLS = Number(arg("--kills") ?? 5);

const tmp = (n: string) => mkdtempSync(join(tmpdir(), `mw-fk-${n}-`));
const sh = (cwd: string, cmd: string, a: string[]) => spawnSync(cmd, a, { cwd, encoding: "utf8" });
const git = (cwd: string, ...a: string[]) => sh(cwd, "git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a]);
const write = (p: string, d: unknown) => writeFileSync(p, JSON.stringify(d, null, 2) + "\n");
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const log = (s: string) => process.stderr.write(s + "\n");

// ---------- a box in its own process ----------

type Child = { proc: ChildProcess; url: string; setupCode: string; cookie: string };
async function startBox(dir: string, state: string, env: Record<string, string> = {}): Promise<Child> {
  // Its own process group: the kill takes the box and whatever it started (git, the build), as a crash or power cut would.
  const proc = spawn(NODE[0], [...NODE.slice(1), CHILD, dir, state], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let err = "";
  proc.stderr!.on("data", (d) => (err += d));
  const line = await new Promise<string>((ok, no) => {
    let buf = "";
    proc.stdout!.on("data", (d) => { buf += d; const m = /READY (\S+) (\S+)/.exec(buf); if (m) ok(m[0]); });
    proc.on("exit", (c) => no(new Error(`box exited ${c}: ${err.slice(-400)}`)));
    setTimeout(() => no(new Error("box did not start in 60 s")), 60_000);
  });
  const [, url, setupCode] = line.split(" ");
  return { proc, url, setupCode, cookie: "" };
}
async function req(c: Child, path: string, body?: unknown): Promise<{ status: number; body: any }> {
  const res = await fetch(`${c.url}/desk/api/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(body === undefined ? {} : { "content-type": "application/json", "x-mw-desk": "1" }), ...(c.cookie ? { cookie: c.cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.get("set-cookie");
  if (set) c.cookie = set.split(";")[0];
  const t = res.headers.get("content-type") ?? "";
  return { status: res.status, body: t.includes("json") ? await res.json() : await res.text() };
}
async function upload(c: Child, intake: string, name: string, bytes: Uint8Array) {
  const res = await fetch(`${c.url}/desk/api/upload?intake=${intake}&name=${encodeURIComponent(name)}`, { method: "POST", headers: { "x-mw-desk": "1", cookie: c.cookie }, body: Buffer.from(bytes) });
  return res.status;
}
const killGroup = (p: ChildProcess) => { try { process.kill(-p.pid!, "SIGKILL"); } catch { /* gone already */ } };
const stop = (c: Child) => new Promise<void>((ok) => { if (c.proc.exitCode !== null || c.proc.signalCode !== null) { killGroup(c.proc); return ok(); } c.proc.once("exit", () => ok()); killGroup(c.proc); });

// ---------- museums (SYNTHETIC) ----------

function freshMuseum(name: string): string {
  const dir = join(tmp(name), name);
  const r = spawnSync(process.execPath, [MW, "init", name, "--repo", `someone/${name}`, "--dir", dir, "--no-install", "--no-git"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stdout + r.stderr);
  mkdirSync(join(dir, "node_modules"), { recursive: true });
  symlinkSync(join(ROOT, "node_modules/yaml"), join(dir, "node_modules/yaml"));
  return dir;
}
const commit = (dir: string, msg: string) => { git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", msg); };
const photo = (i: number) => {
  const base = readFileSync(join(ROOT, `test/fixtures/angie/plate-0${(i % 6) + 1}.jpg`));
  return new Uint8Array(Buffer.concat([base, Buffer.from(`SYNTHETIC-${i}`)])); // after the end marker: a distinct photograph, same picture
};

/** A collector museum with ITEMS private items, taken in through the box the owner's way. */
async function collectorMuseum(env: Record<string, string>, items: number) {
  const dir = freshMuseum("fk-items");
  mkdirSync(join(dir, "packs"), { recursive: true });
  cpSync(join(ROOT, "structure/packs/collector.json"), join(dir, "packs/collector.json"));
  const f = join(dir, "src/model/museum.json");
  write(f, { ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_ocr: true, media_policy: "strip" });
  commit(dir, "a collector museum");
  const state = tmp("items-state");
  const c = await startBox(dir, state, env);
  await req(c, "setup", { code: c.setupCode, passcode: OWNER, name: "Owner" });
  if (items) {
    const intake = "a1b2c3d4e5f6";
    for (let i = 0; i < items; i++) await upload(c, intake, `card-${i}.jpg`, photo(i));
    const r = await req(c, "ingest", { intake, propose: false });
    if (r.status !== 200 || r.body.ok === false) throw new Error(`setup ingest: ${JSON.stringify(r.body).slice(0, 300)}`);
  }
  await stop(c);
  return { dir, state };
}

/** A museum laid out the way 0.1.17 made them: n held files in public/images/uploads, one in three kept off. */
function oldMuseum(n: number) {
  const dir = freshMuseum("fk-old");
  rmSync(join(dir, "media"), { recursive: true, force: true });
  writeFileSync(join(dir, ".gitignore"), readFileSync(join(dir, ".gitignore"), "utf8").replace(/^#.*media\/uploads.*\n^public\/images\/uploads\/\n/m, ""));
  mkdirSync(join(dir, "public/images/uploads"), { recursive: true });
  writeFileSync(join(dir, "public/images/uploads/.gitkeep"), "");
  for (let i = 1; i <= n; i++) {
    const id = `r-${String(i).padStart(4, "0")}`;
    write(join(dir, `src/model/records/${id}.json`), { id, kind: "document", title: `Synthetic letter ${i}`, rights_holder: "unknown", held: true, credit: "", status: i % 3 ? "verified" : "unverified", media: [`public/images/uploads/${id}.txt`], passages: [{ id: "p1", text: `synthetic words ${i}` }] });
    writeFileSync(join(dir, `public/images/uploads/${id}.txt`), `SYNTHETIC FILE ${i}\n`.repeat(200));
  }
  const seq = JSON.parse(readFileSync(join(dir, "meta/sequences.json"), "utf8"));
  seq.record.next = n + 1;
  write(join(dir, "meta/sequences.json"), seq);
  spawnSync(NODE[0], [...NODE.slice(1), "scripts/build-public.ts"], { cwd: dir });
  commit(dir, "an old museum");
  return { dir, state: tmp("old-state") };
}

/** Hand-made records and one duplicate pair marked for merging. */
function mergeMuseum(n: number) {
  const dir = freshMuseum("fk-merge");
  for (let i = 1; i <= n; i++) {
    const id = `r-${String(i).padStart(4, "0")}`;
    write(join(dir, `src/model/records/${id}.json`), { id, kind: "document", title: `Synthetic letter ${i}`, rights_holder: "unknown", held: true, credit: "", status: "verified", passages: [{ id: "p1", text: `London in 1833, synthetic ${i}` }] });
  }
  const seq = JSON.parse(readFileSync(join(dir, "meta/sequences.json"), "utf8"));
  seq.record.next = n + 1;
  write(join(dir, "meta/sequences.json"), seq);
  write(join(dir, "src/data/corrections/c-0001.json"), { id: "c-0001", kind: "duplicate", target: "r-0001#p1", proposed_text: "x", reason: "the same letter twice", proposed_by: "mw", date: "2026-12-21", status: "accepted", decided_by: "Owner", decided_on: "2026-12-21", cites: [{ span: "r-0001#p1", quote: "London" }, { span: "r-0002#p1", quote: "London" }], pair: { a: "r-0001", b: "r-0002" } });
  spawnSync(NODE[0], [...NODE.slice(1), "scripts/build-public.ts"], { cwd: dir });
  commit(dir, "a hand-made museum");
  return { dir, state: tmp("merge-state") };
}

// ---------- inspection ----------

function jsonFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    if (!existsSync(d)) return;
    for (const f of readdirSync(d)) {
      const p = join(d, f);
      if (statSync(p).isDirectory()) walk(p);
      else if (f.endsWith(".json")) out.push(p);
    }
  };
  for (const top of ["src", "meta", "packs", "public/data"]) walk(join(dir, top));
  return out;
}
function brokenJson(dir: string): string[] {
  return jsonFiles(dir).filter((p) => { try { JSON.parse(readFileSync(p, "utf8")); return false; } catch { return true; } }).map((p) => p.slice(dir.length + 1));
}
const records = (dir: string) => existsSync(join(dir, "src/model/records")) ? readdirSync(join(dir, "src/model/records")).filter((f) => f.endsWith(".json")).sort() : [];
/** Every record's media file is where the record says (sealed or plain): nothing a record points at is lost. */
function missingMedia(dir: string): string[] {
  const out: string[] = [];
  for (const f of records(dir)) {
    let r: { media?: string[] };
    try { r = JSON.parse(readFileSync(join(dir, "src/model/records", f), "utf8")); } catch { continue; }
    for (const m of r.media ?? []) if (!existsSync(join(dir, m)) && !existsSync(join(dir, m + ".sealed"))) out.push(m);
  }
  return out;
}
function checkTree(dir: string) {
  const r = spawnSync(NODE[0], [...NODE.slice(1), "scripts/check-model.ts"], { cwd: dir, encoding: "utf8" });
  return { ok: r.status === 0, out: (r.stdout + r.stderr).trim().split("\n").slice(-3).join(" | ") };
}
/** What a push would send: HEAD, checked on its own. */
function checkHead(dir: string) {
  const out = tmp("head");
  const a = spawnSync("sh", ["-c", `git archive HEAD | tar -x -C '${out}'`], { cwd: dir, encoding: "utf8" });
  if (a.status !== 0) return { ok: false, out: `git archive failed: ${a.stderr.trim()}` };
  mkdirSync(join(out, "node_modules"), { recursive: true });
  symlinkSync(join(ROOT, "node_modules/yaml"), join(out, "node_modules/yaml"));
  // private/ is never committed (git ignores it): the check reads the owner's own copy, as it does on the box.
  if (existsSync(join(dir, "private"))) symlinkSync(join(dir, "private"), join(out, "private"));
  const r = checkTree(out);
  rmSync(out, { recursive: true, force: true });
  return r;
}
function inspect(dir: string, head0: string) {
  const status = git(dir, "status", "--porcelain").stdout.trim();
  const head = git(dir, "rev-parse", "HEAD").stdout.trim();
  return {
    brokenJson: brokenJson(dir),
    indexLock: existsSync(join(dir, ".git/index.lock")),
    fsck: ((r) => (r.status === 0 ? "ok" : (r.stdout + r.stderr).trim().split("\n").slice(0, 3).join(" | ")))(git(dir, "fsck", "--no-dangling", "--no-progress")),
    changed: status ? status.split("\n").length : 0,
    staged: git(dir, "diff", "--cached", "--name-only").stdout.trim().split("\n").filter(Boolean).length,
    committed: head !== head0,
    records: records(dir).length,
    missingMedia: missingMedia(dir),
    restoringLeft: readdirSync(dir).filter((f) => f.startsWith(".private.restoring")),
  };
}

// ---------- operations ----------

type Prepared = { dir: string; state: string };
type Op = {
  name: string;
  what: string;
  env?: Record<string, string>;
  prepare: () => Promise<Prepared> | Prepared;
  /** Start the operation; resolves when it answers. */
  run: (p: Prepared, c: Child | undefined) => Promise<{ ok: boolean; detail: string }>;
  /** Kill target: the box (default) or the process run() spawned. */
  cli?: boolean;
  applied: (dir: string) => boolean;
};

const ocrEngine = () => {
  const f = join(tmp("ocr"), "ocr.sh");
  writeFileSync(f, "#!/bin/sh\necho SYNTHETIC CARD 1952\n");
  chmodSync(f, 0o755);
  return f;
};
const itemIds = (dir: string) => records(dir).map((f) => f.replace(/\.json$/, ""));
const vis = (dir: string, v: string) => itemIds(dir).every((id) => JSON.parse(readFileSync(join(dir, "src/model/records", `${id}.json`), "utf8")).visibility === v);
let cliProc: ChildProcess | undefined;

function ops(): Op[] {
  const env = { MW_OCR_CMD: ocrEngine(), MW_VAULT_FAST: "1", MW_LIBRARY: "off", MW_MODEL_URL: "http://127.0.0.1:9" };
  let backupFile = "";
  return [
    {
      name: "intake", what: `take in ${ITEMS} photographs (ingest)`, env,
      prepare: () => collectorMuseum(env, 0),
      run: async (_p, c) => {
        const intake = "0f1e2d3c4b5a";
        for (let i = 0; i < ITEMS; i++) await upload(c!, intake, `card-${i}.jpg`, photo(i));
        const r = await req(c!, "ingest", { intake, propose: false });
        return { ok: r.status === 200 && r.body.ok !== false, detail: JSON.stringify(r.body).slice(0, 160) };
      },
      applied: (dir) => records(dir).length === ITEMS,
    },
    {
      name: "publish", what: `show ${ITEMS} private items as public (visibility-many)`, env,
      prepare: () => collectorMuseum(env, ITEMS),
      run: async (p, c) => {
        const r = await req(c!, "visibility-many", { ids: itemIds(p.dir), visibility: "public" });
        return { ok: r.status === 200 && r.body.ok !== false, detail: JSON.stringify(r.body).slice(0, 160) };
      },
      applied: (dir) => vis(dir, "public"),
    },
    {
      name: "retract", what: `make ${ITEMS} public items private again (visibility-many)`, env,
      prepare: async () => {
        const p = await collectorMuseum(env, ITEMS);
        const c = await startBox(p.dir, p.state, env);
        await req(c, "login", { passcode: OWNER, name: "Owner" });
        const r = await req(c, "visibility-many", { ids: itemIds(p.dir), visibility: "public" });
        await stop(c);
        if (r.body.ok === false || r.status !== 200) throw new Error(`retract setup: ${JSON.stringify(r.body).slice(0, 200)}`);
        return p;
      },
      run: async (p, c) => {
        const r = await req(c!, "visibility-many", { ids: itemIds(p.dir), visibility: "private" });
        return { ok: r.status === 200 && r.body.ok !== false, detail: JSON.stringify(r.body).slice(0, 160) };
      },
      applied: (dir) => vis(dir, "private"),
    },
    {
      name: "merge", what: "merge a duplicate pair (300 hand-made records)",
      prepare: () => mergeMuseum(300),
      run: async (_p, c) => {
        const r = await req(c!, "merge", { id: "c-0001", keep: "r-0001", confirm: true });
        return { ok: r.status === 200 && r.body.ok !== false, detail: JSON.stringify(r.body).slice(0, 160) };
      },
      applied: (dir) => !existsSync(join(dir, "src/model/records/r-0002.json")),
    },
    {
      name: "uploads-move", what: "move 300 held files out of public/ (an 0.1.17-layout museum)",
      prepare: () => oldMuseum(300),
      run: async (_p, c) => {
        const r = await req(c!, "uploads-move", { confirm: true });
        return { ok: r.status === 200 && r.body.ok !== false, detail: JSON.stringify(r.body).slice(0, 160) };
      },
      applied: (dir) => existsSync(join(dir, "media/uploads/r-0001.txt")) && JSON.parse(readFileSync(join(dir, "src/model/records/r-0001.json"), "utf8")).media?.[0] === "media/uploads/r-0001.txt",
    },
    {
      name: "restore", what: "mw restore a sealed backup into an empty museum folder", cli: true,
      prepare: async () => {
        if (!backupFile) {
          const { createVault, makeBackup } = await import("../../src/vault.ts");
          const src = tmp("bk-src");
          const v = createVault(src, OWNER);
          mkdirSync(join(src, "private/media"), { recursive: true });
          for (let i = 0; i < 400; i++) writeFileSync(join(src, `private/media/r-${String(i).padStart(4, "0")}.jpg`), Buffer.from(photo(i)));
          backupFile = join(tmp("bk"), "museum.mwbackup");
          writeFileSync(backupFile, makeBackup(src, v.key));
        }
        const dir = freshMuseum("fk-restore");
        commit(dir, "an empty museum to restore into");
        return { dir, state: "" };
      },
      run: (p) => new Promise((ok) => {
        // cli.ts itself, not bin/mw.mjs: the starter is a second process, and killing it alone would leave the restore running.
        cliProc = spawn(NODE[0], [...NODE.slice(1), join(ROOT, "src/cli.ts"), "restore", backupFile, "--into", p.dir], { env: { ...process.env, MW_PASSCODE: OWNER }, detached: true });
        let out = "";
        cliProc.stdout!.on("data", (d) => (out += d));
        cliProc.stderr!.on("data", (d) => (out += d));
        cliProc.on("exit", (code) => ok({ ok: code === 0, detail: out.trim().slice(-160) }));
      }),
      applied: (dir) => existsSync(join(dir, "private/media")) && readdirSync(join(dir, "private/media")).length === 400,
    },
  ];
}

// ---------- the run ----------

type Trial = { op: string; kill: string; atMs: number; answered: boolean; leftAs: ReturnType<typeof inspect>; afterRecovery?: ReturnType<typeof inspect> & { discardStatus?: number; boxStarted: boolean; checkTree: { ok: boolean; out: string }; checkHead: { ok: boolean; out: string }; applied: boolean }; verdict: string; findings: string[] };

async function trial(op: Op, killAt: number | null, label: string, template: Prepared): Promise<Trial & { tookMs: number }> {
  const work = tmp(`t-${op.name}`);
  const dir = join(work, "museum");
  cpSync(template.dir, dir, { recursive: true });
  const state = template.state ? join(work, "state") : "";
  if (state) cpSync(template.state, state, { recursive: true });
  const p = { dir, state };
  const head0 = git(dir, "rev-parse", "HEAD").stdout.trim();
  const records0 = records(dir).length;
  let c: Child | undefined;
  if (!op.cli) {
    c = await startBox(dir, state, op.env);
    const l = await req(c, "login", { passcode: OWNER, name: "Owner" });
    if (l.status !== 200) await req(c, "setup", { code: c.setupCode, passcode: OWNER, name: "Owner" });
  }
  const t0 = Date.now();
  let answered = false;
  const running = op.run(p, c).then((r) => { answered = true; return r; }, (e) => { return { ok: false, detail: String(e).slice(0, 160) }; });
  let tookMs = 0;
  if (killAt === null) {
    const r = await running;
    tookMs = Date.now() - t0;
    if (!r.ok) log(`  baseline ${op.name} did not succeed: ${r.detail}`);
  } else {
    await sleep(killAt);
    if (op.cli && cliProc) killGroup(cliProc);
    else await stop(c!);
    await Promise.race([running, sleep(2000)]);
  }
  if (c) await stop(c);
  const leftAs = inspect(dir, head0);
  const findings: string[] = [];
  if (leftAs.brokenJson.length) findings.push(`S1 data loss: truncated JSON after the kill: ${leftAs.brokenJson.slice(0, 5).join(", ")}`);
  if (leftAs.fsck !== "ok") findings.push(`S1 data loss: git fsck fails after the kill: ${leftAs.fsck}`);
  // A record edited before its file is copied or moved points at nothing until the write ends or is discarded: mid-write, not lost.
  // It is a loss only if it is still so after the owner's way back (checked below).
  let after: Trial["afterRecovery"];
  if (killAt !== null) {
    // The owner's way back: start the box, sign in, Discard on the Sync desk if anything is uncommitted.
    let boxStarted = false;
    let discardStatus: number | undefined;
    try {
      const c2 = await startBox(dir, state || tmp("restore-state"), op.env);
      boxStarted = true;
      if (state) await req(c2, "login", { passcode: OWNER, name: "Owner" });
      else await req(c2, "setup", { code: c2.setupCode, passcode: OWNER, name: "Owner" });
      if (leftAs.changed && !op.cli) {
        discardStatus = (await req(c2, "discard", {})).status;
        // A lock younger than ten seconds may belong to a running git, so the first Discard can refuse; the owner tries again.
        if (discardStatus !== 200) { findings.push(`Discard refused once (${discardStatus}), retried after 11 s`); await sleep(11_000); discardStatus = (await req(c2, "discard", {})).status; }
      }
      await stop(c2);
    } catch (e) { findings.push(`the box did not start after the kill: ${String(e).slice(0, 120)}`); }
    const again = inspect(dir, head0);
    after = { ...again, discardStatus, boxStarted, checkTree: checkTree(dir), checkHead: checkHead(dir), applied: op.applied(dir) };
    if (leftAs.indexLock) findings.push(again.indexLock ? "a stale .git/index.lock survives a restart: every later write fails until someone deletes it by hand" : "a stale .git/index.lock was left (cleared on restart or Discard)");
    if (again.missingMedia.length) findings.push(`S1 data loss: after recovery a record points at a file that is gone: ${again.missingMedia.slice(0, 3).join(", ")}`);
    if (!op.cli && again.changed) findings.push(`Discard leaves ${again.changed} uncommitted change(s) (${again.staged} staged): the owner can't get back to the last commit from the Desk`);
    if (!after.checkHead.ok) findings.push(`S1: HEAD (what a push sends) fails the check: ${after.checkHead.out}`);
    if (!after.checkTree.ok && !op.cli) findings.push(`the working tree fails the check after recovery: ${after.checkTree.out}`);
    if (again.records < Math.min(records0, op.applied(dir) ? again.records : records0)) findings.push(`S1 data loss: ${records0 - again.records} record(s) gone without the operation having been kept`);
    if (op.cli && leftAs.restoringLeft.length) findings.push(`a restore staging folder is left (sealed copies; git ignores it; not cleaned later): ${leftAs.restoringLeft.join(", ")}`);
    if (op.cli && existsSync(join(dir, "private")) && !op.applied(dir)) findings.push("S1: a partial private/ was left by the killed restore");
  }
  const real = findings.filter((f) => !f.startsWith("Discard refused once") && !f.startsWith("a stale .git/index.lock was left (cleared"));
  const note = findings.length > real.length ? " (after the owner's retry)" : "";
  const verdict = killAt === null ? "baseline" : real.some((f) => f.startsWith("S1")) ? "S1" : real.length ? "finding" : (after?.applied ? "kept whole" : "not kept, nothing lost") + note;
  rmSync(work, { recursive: true, force: true });
  return { op: op.name, kill: label, atMs: killAt ?? 0, answered, leftAs, afterRecovery: after, verdict, findings, tookMs };
}

async function main() {
  const started = new Date().toISOString();
  const all = ops().filter((o) => !ONLY || ONLY.includes(o.name));
  const results: unknown[] = [];
  for (const op of all) {
    log(`${op.name}: preparing (${op.what})`);
    const template = await op.prepare();
    const base = await trial(op, null, "none", template);
    log(`  uninterrupted: ${base.tookMs} ms, kept: ${op.applied(template.dir) ? "already?!" : "no"} → ${base.leftAs.committed || op.cli ? "yes" : "no"}`);
    const trials = [base];
    for (let k = 1; k <= KILLS; k++) {
      const at = Math.round((base.tookMs * k) / (KILLS + 1));
      const t = await trial(op, at, `${k}/${KILLS + 1}`, template);
      log(`  kill ${k}/${KILLS + 1} at ${at} ms: ${t.verdict}${t.findings.length ? " — " + t.findings.join("; ") : ""}`);
      trials.push(t);
    }
    results.push({ op: op.name, what: op.what, uninterruptedMs: base.tookMs, trials });
  }
  const report = {
    labels: { data: "SYNTHETIC", cpu: `REAL (${cpus().length} logical CPUs: ${cpus()[0]?.model ?? "?"}; ${Math.round(totalmem() / 2 ** 30)} GB)`, gpu: "none used" },
    started, finished: new Date().toISOString(), node: process.version, killsPerOperation: KILLS, items: ITEMS, results,
  };
  const text = JSON.stringify(report, null, 2);
  if (OUT) writeFileSync(OUT, text + "\n"); else process.stdout.write(text + "\n");
}

await main();
