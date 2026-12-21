/**
 * Gate 1, criterion 6: the soak (Andrew, 2026-12-21: "4 hours, capped at 4 cores / 8 GB, no GPU").
 *
 * One box runs, alone, inside a cgroup capped at 4 CPUs and 8 GB (cgroup v1 cpu and memory controllers; the box and everything it
 * starts inherit the cap). A driver outside the cap works it the owner's way, without pause, for --hours: takes photographs in (until
 * --max-items), shows some, makes some private again, edits a field, reads the Desk, and fetches the public museum, including a kept-off
 * item's file, which must answer 404 every time. Every --sample minutes it records the box's memory (RSS of the whole cgroup), open
 * files, latency and errors; every 30 minutes it runs the model check. At the end: the check on the tree and on HEAD, git fsck, and the
 * owner's own count of items against the museum's.
 *
 * Data: SYNTHETIC. CPU: REAL, the machine it runs on (the labels say which). GPU: none.
 * Usage: node --experimental-strip-types scripts/stress/soak.ts [--hours 4] [--sample 10] [--max-items 600] [--out soak.json] [--cap external]
 * --cap external: the cap is set outside (docker run --cpus=4 --memory=8g, the way it runs on Andrew's machine): this script makes
 * no cgroup of its own, checks the cap it is under, and measures the box's memory from /proc. See docs/soak-on-andrews-machine.md.
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { chmodSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, readlinkSync, symlinkSync, writeFileSync } from "node:fs";
import { cpus, tmpdir, totalmem } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const MW = join(ROOT, "bin/mw.mjs");
const CHILD = join(ROOT, "scripts/stress/box-child.ts");
const NODE = [process.execPath, "--experimental-strip-types", "--no-warnings=ExperimentalWarning"];
const arg = (n: string, d: string) => { const i = process.argv.indexOf(n); return i > 0 ? process.argv[i + 1] : d; };
const HOURS = Number(arg("--hours", "4"));
const SAMPLE_MIN = Number(arg("--sample", "10"));
const MAX_ITEMS = Number(arg("--max-items", "600"));
const OUT = arg("--out", "");
const EXTERNAL = arg("--cap", "cgroup") === "external";
const OWNER = "soak owner passcode here";
const CG = { mem: "/sys/fs/cgroup/memory/mwsoak", cpu: "/sys/fs/cgroup/cpu/mwsoak" };
const tmp = (n: string) => mkdtempSync(join(tmpdir(), `mw-soak-${n}-`));
const git = (cwd: string, ...a: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8" });
const write = (p: string, d: unknown) => writeFileSync(p, JSON.stringify(d, null, 2) + "\n");
const log = (s: string) => process.stderr.write(`[${new Date().toISOString().slice(11, 19)}] ${s}\n`);
const rnd = <T>(a: T[]) => a[Math.floor(Math.random() * a.length)];

// ---------- the cap ----------
function cap() {
  mkdirSync(CG.mem, { recursive: true });
  mkdirSync(CG.cpu, { recursive: true });
  writeFileSync(join(CG.mem, "memory.limit_in_bytes"), String(8 * 2 ** 30));
  writeFileSync(join(CG.cpu, "cpu.cfs_period_us"), "100000");
  writeFileSync(join(CG.cpu, "cpu.cfs_quota_us"), "400000");
  try { writeFileSync(join(CG.mem, "memory.max_usage_in_bytes"), "0"); } catch { /* reset of the peak; not everywhere */ }
}
/** Under --cap external: the cap this process is under (cgroup v2 first, then v1), read, not set. */
function externalCap() {
  const read = (f: string) => { try { return readFileSync(f, "utf8").trim(); } catch { return ""; } };
  const v2cpu = read("/sys/fs/cgroup/cpu.max"), v2mem = read("/sys/fs/cgroup/memory.max");
  let cpusCap = v2cpu ? (v2cpu.startsWith("max") ? Infinity : Number(v2cpu.split(" ")[0]) / Number(v2cpu.split(" ")[1])) : Number(read("/sys/fs/cgroup/cpu/cpu.cfs_quota_us")) / Number(read("/sys/fs/cgroup/cpu/cpu.cfs_period_us"));
  const memCap = v2mem ? (v2mem === "max" ? Infinity : Number(v2mem)) : Number(read("/sys/fs/cgroup/memory/memory.limit_in_bytes"));
  if (!(cpusCap > 0)) cpusCap = Infinity; // v1 quota -1: no cap
  const ok = cpusCap > 0 && cpusCap <= 4.0001 && memCap > 0 && memCap <= 8 * 2 ** 30;
  return { ok, text: `external (cgroup ${v2cpu ? "v2" : "v1"}): ${cpusCap === Infinity ? "no CPU cap" : `${cpusCap} CPUs`}, ${memCap === Infinity || memCap > 2 ** 50 ? "no memory cap" : `${Math.round(memCap / 2 ** 20)} MB`}` };
}
/** The box and everything under it, from /proc: resident memory in bytes. */
function treeRss(pid: number): number {
  let total = 0;
  const kids = (p: number) => { try { return readFileSync(`/proc/${p}/task/${p}/children`, "utf8").trim().split(/\s+/).filter(Boolean).map(Number); } catch { return []; } };
  const walk = (p: number) => { try { total += Number(/VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${p}/status`, "utf8"))?.[1] ?? 0) * 1024; } catch { /* gone */ } for (const k of kids(p)) walk(k); };
  walk(pid);
  return total;
}
let peakRss = 0;
const cgNum = (f: string) => { try { return Number(readFileSync(f, "utf8").trim()); } catch { return NaN; } };
const memStat = () => { const m = Object.fromEntries(readFileSync(join(CG.mem, "memory.stat"), "utf8").trim().split("\n").map((l) => l.split(" "))); return { rss: Number(m.total_rss ?? m.rss), cache: Number(m.total_cache ?? m.cache) }; };

// ---------- the box ----------
type Box = { proc: ChildProcess; url: string; setupCode: string; cookie: string };
async function startBox(dir: string, state: string, env: Record<string, string>): Promise<Box> {
  // The shell joins the capped cgroups, then becomes the box: it and all it starts run under the cap.
  const proc = EXTERNAL
    ? spawn(NODE[0], [...NODE.slice(1), CHILD, dir, state], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] })
    : spawn("sh", ["-c", `echo $$ > ${CG.mem}/cgroup.procs && echo $$ > ${CG.cpu}/cgroup.procs && exec "$@"`, "sh", ...NODE, CHILD, dir, state], { env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"] });
  let err = "";
  proc.stderr!.on("data", (d) => { err += d; if (err.length > 20000) err = err.slice(-10000); });
  const line = await new Promise<string>((ok, no) => {
    let buf = "";
    proc.stdout!.on("data", (d) => { buf += d; const m = /READY (\S+) (\S+)/.exec(buf); if (m) ok(m[0]); });
    proc.on("exit", (c) => no(new Error(`box exited ${c}: ${err.slice(-400)}`)));
  });
  const [, url, setupCode] = line.split(" ");
  return { proc, url, setupCode, cookie: "" };
}
type Lat = Record<string, number[]>;
const lat: Lat = {};
const errors: { at: string; what: string; detail: string }[] = [];
async function req(b: Box, path: string, body?: unknown) {
  const t0 = performance.now();
  const res = await fetch(`${b.url}/desk/api/${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { ...(body === undefined ? {} : { "content-type": "application/json", "x-mw-desk": "1" }), ...(b.cookie ? { cookie: b.cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const set = res.headers.get("set-cookie");
  if (set) b.cookie = set.split(";")[0];
  const t = res.headers.get("content-type") ?? "";
  const out = { status: res.status, body: (t.includes("json") ? await res.json() : await res.text()) as any };
  (lat[path] ??= []).push(performance.now() - t0);
  return out;
}
async function get(b: Box, path: string, label: string) {
  const t0 = performance.now();
  const res = await fetch(`${b.url}${path}`);
  await res.arrayBuffer();
  (lat[label] ??= []).push(performance.now() - t0);
  return res.status;
}
const photo = (i: number) => new Uint8Array(Buffer.concat([readFileSync(join(ROOT, `test/fixtures/angie/plate-0${(i % 6) + 1}.jpg`)), Buffer.from(`SYNTHETIC-SOAK-${i}`)]));

// ---------- the museum (SYNTHETIC) ----------
function museum() {
  const dir = join(tmp("museum"), "soak");
  const r = spawnSync(process.execPath, [MW, "init", "soak", "--repo", "someone/soak", "--dir", dir, "--no-install", "--no-git"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(r.stdout + r.stderr);
  mkdirSync(join(dir, "node_modules"), { recursive: true });
  symlinkSync(join(ROOT, "node_modules/yaml"), join(dir, "node_modules/yaml"));
  mkdirSync(join(dir, "packs"), { recursive: true });
  cpSync(join(ROOT, "structure/packs/collector.json"), join(dir, "packs/collector.json"));
  const f = join(dir, "src/model/museum.json");
  write(f, { ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_ocr: true, media_policy: "strip" });
  git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "a soak museum");
  return dir;
}
const recordsOf = (dir: string) => readdirSync(join(dir, "src/model/records")).filter((f) => f.endsWith(".json")).map((f) => JSON.parse(readFileSync(join(dir, "src/model/records", f), "utf8")) as { id: string; visibility?: string; media?: string[] });
function check(dir: string, tree = dir) {
  const r = spawnSync(NODE[0], [...NODE.slice(1), "scripts/check-model.ts"], { cwd: tree, encoding: "utf8" });
  return { ok: r.status === 0, out: (r.stdout + r.stderr).trim().split("\n").slice(-2).join(" | ") };
}
function checkHead(dir: string) {
  const out = tmp("head");
  spawnSync("sh", ["-c", `git archive HEAD | tar -x -C '${out}'`], { cwd: dir });
  mkdirSync(join(out, "node_modules"), { recursive: true });
  symlinkSync(join(ROOT, "node_modules/yaml"), join(out, "node_modules/yaml"));
  if (existsSync(join(dir, "private"))) symlinkSync(join(dir, "private"), join(out, "private"));
  return check(dir, out);
}
const pct = (a: number[], p: number) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y); return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]); };
const du = (p: string) => Number(spawnSync("du", ["-sb", p], { encoding: "utf8" }).stdout.split("\t")[0]);

// ---------- the run ----------
async function main() {
  let capText = "cgroup v1: cpu quota 4 CPUs, memory 8 GB (box and its children)";
  if (EXTERNAL) {
    const c = externalCap();
    capText = c.text;
    if (!c.ok) throw new Error(`Not capped at 4 CPUs / 8 GB (${c.text}). Start it with: docker run --cpus=4 --memory=8g --memory-swap=8g …`);
    log(`cap: ${c.text}`);
  } else cap();
  const ocr = join(tmp("ocr"), "ocr.sh");
  writeFileSync(ocr, "#!/bin/sh\necho SYNTHETIC CARD 1952 TOPPS\n");
  chmodSync(ocr, 0o755);
  const env = { MW_OCR_CMD: ocr, MW_LIBRARY: "off", MW_MODEL_URL: "http://127.0.0.1:9" };
  const dir = museum();
  const state = tmp("state");
  const b = await startBox(dir, state, env);
  let crashed: string | undefined;
  b.proc.on("exit", (c, s) => { crashed = `box exited (code ${c}, signal ${s}) at ${new Date().toISOString()}`; });
  await req(b, "setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
  const started = Date.now();
  const end = started + HOURS * 3600_000;
  const samples: unknown[] = [];
  const counts = { taken: 0, shown: 0, retracted: 0, edits: 0, cycles: 0, hiddenProbes: 0, hiddenServed: 0, checks: 0, checkFails: 0, refusals: 0 };
  let nextSample = started;
  let nextCheck = started + 30 * 60_000;
  let n = 0;
  const fail = (what: string, detail: string) => { errors.push({ at: new Date().toISOString(), what, detail: detail.slice(0, 300) }); if (errors.length <= 20) log(`ERROR ${what}: ${detail.slice(0, 200)}`); };
  while (Date.now() < end && !crashed) {
    try {
      counts.cycles++;
      const recs = recordsOf(dir);
      if (recs.length < MAX_ITEMS) {
        const intake = Math.random().toString(16).slice(2, 14).padEnd(12, "0");
        for (let i = 0; i < 5; i++) {
          const t0 = performance.now();
          const res = await fetch(`${b.url}/desk/api/upload?intake=${intake}&name=card-${n}.jpg`, { method: "POST", headers: { "x-mw-desk": "1", cookie: b.cookie }, body: Buffer.from(photo(n)) });
          (lat.upload ??= []).push(performance.now() - t0);
          await res.arrayBuffer();
          if (res.status !== 200) fail("upload", String(res.status));
          n++;
        }
        const r = await req(b, "ingest", { intake, propose: false });
        if (r.status !== 200 || r.body.ok === false) fail("ingest", JSON.stringify(r.body)); else counts.taken += 5;
      }
      const priv = recs.filter((r) => (r.visibility ?? "private") === "private").map((r) => r.id);
      const pub = recs.filter((r) => r.visibility === "public").map((r) => r.id);
      if (priv.length) {
        const ids = [...new Set(Array.from({ length: 4 }, () => rnd(priv)))];
        const r = await req(b, "visibility-many", { ids, visibility: "public" });
        if (r.status !== 200 || r.body.ok === false) fail("publish", JSON.stringify(r.body)); else counts.shown += ids.length;
      }
      if (pub.length > 20) {
        const ids = [...new Set(Array.from({ length: 2 }, () => rnd(pub)))];
        const r = await req(b, "visibility-many", { ids, visibility: "private" });
        if (r.status !== 200 || r.body.ok === false) fail("retract", JSON.stringify(r.body)); else counts.retracted += ids.length;
      }
      if (recs.length) {
        const r = await req(b, "edit-field", { id: rnd(recs).id, name: "player", value: `Synthetic Player ${n}` });
        if (r.status !== 200 || r.body.ok === false) { if (r.status === 409 || r.status === 422) counts.refusals++; else fail("edit-field", JSON.stringify(r.body)); } else counts.edits++;
      }
      const st = await req(b, "state");
      if (st.status !== 200) fail("state", String(st.status));
      if ((await get(b, "/data/museum.json", "public museum.json")) !== 200) fail("public museum.json", "not 200");
      const now = recordsOf(dir);
      const shown = now.filter((r) => r.visibility === "public" && r.media?.length);
      if (shown.length) { const m = rnd(shown).media![0].split("/").pop(); const s = await get(b, `/images/uploads/${m}`, "public image"); if (s !== 200) fail("public image", `${m} → ${s}`); }
      const hidden = now.filter((r) => (r.visibility ?? "private") === "private");
      if (hidden.length) {
        const h = rnd(hidden);
        counts.hiddenProbes++;
        for (const guess of [`${h.id}.jpg`, `${h.id}-1.jpg`, `${h.id}.webp`]) {
          const s = await get(b, `/images/uploads/${guess}`, "hidden probe");
          if (s === 200) { counts.hiddenServed++; fail("LEAK: kept-off file served", guess); }
        }
      }
    } catch (e) { fail("driver", String((e as Error).stack ?? e)); await new Promise((ok) => setTimeout(ok, 1000)); }

    if (Date.now() >= nextSample) {
      const fds = (() => { try { return readdirSync(`/proc/${b.proc.pid}/fd`).length; } catch { return NaN; } })();
      const rssNow = treeRss(b.proc.pid!);
      peakRss = Math.max(peakRss, rssNow);
      const m = EXTERNAL ? { rss: rssNow, cache: NaN } : memStat();
      const s = {
        at: new Date().toISOString(), minutes: Math.round((Date.now() - started) / 60000),
        cgroupRssMB: Math.round(m.rss / 2 ** 20), cgroupCacheMB: Math.round(m.cache / 2 ** 20), cgroupPeakMB: EXTERNAL ? Math.round(peakRss / 2 ** 20) : Math.round(cgNum(join(CG.mem, "memory.max_usage_in_bytes")) / 2 ** 20),
        oomEvents: EXTERNAL ? NaN : cgNum(join(CG.mem, "memory.failcnt")), cpuThrottledPeriods: EXTERNAL ? NaN : Number(/nr_throttled (\d+)/.exec(readFileSync(join(CG.cpu, "cpu.stat"), "utf8"))?.[1]),
        boxFds: fds, items: recordsOf(dir).length, repoMB: Math.round(du(join(dir, ".git")) / 2 ** 20), museumMB: Math.round(du(dir) / 2 ** 20),
        latencyMs: Object.fromEntries(Object.entries(lat).map(([k, v]) => [k, { n: v.length, p50: pct(v, 50), p95: pct(v, 95), max: Math.round(Math.max(...v)) }])),
        errors: errors.length, ...counts,
      };
      samples.push(s);
      log(`${s.minutes} min: rss ${s.cgroupRssMB} MB, peak ${s.cgroupPeakMB} MB, fds ${fds}, items ${s.items}, errors ${errors.length}, hidden served ${counts.hiddenServed}`);
      for (const k of Object.keys(lat)) lat[k] = []; // each sample's latency is its own window
      nextSample += SAMPLE_MIN * 60_000;
      if (OUT) writeFileSync(OUT + ".partial", JSON.stringify({ samples, errors }, null, 2));
    }
    if (Date.now() >= nextCheck) {
      counts.checks++;
      const c = check(dir);
      if (!c.ok) { counts.checkFails++; fail("check", c.out); }
      nextCheck += 30 * 60_000;
    }
  }
  const final = { crashed, tree: check(dir), head: checkHead(dir), fsck: git(dir, "fsck", "--no-progress").status === 0, clean: git(dir, "status", "--porcelain").stdout.trim() === "", items: recordsOf(dir).length, takenByOwner: counts.taken };
  if (!crashed) b.proc.kill("SIGTERM");
  const report = {
    labels: { data: "SYNTHETIC", cpu: `REAL (${cpus().length} logical CPUs: ${cpus()[0]?.model ?? "?"}; host ${Math.round(totalmem() / 2 ** 30)} GB)`, cap: capText, gpu: "none present" },
    hours: HOURS, started: new Date(started).toISOString(), finished: new Date().toISOString(), node: process.version, final, counts, errors, samples,
  };
  log(`done: ${JSON.stringify(final)}`);
  const text = JSON.stringify(report, null, 2);
  if (OUT) writeFileSync(OUT, text + "\n"); else process.stdout.write(text + "\n");
}
await main();
