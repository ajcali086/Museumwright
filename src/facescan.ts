/**
 * Looking for faces in the photographs already held. The engine is a command
 * that reads one photograph's bytes on its standard input and prints the
 * faces it found as JSON ([{ "box": [x, y, w, h], "score": 0.99, "embedding": [..] }],
 * box as fractions of the picture): MW_FACE_CMD names one; else the one bundled
 * in the packaged program runs offline from src/face-runner.ts. The photograph
 * is never written to disk in the clear, and nothing leaves this computer.
 * With neither, nothing is scanned and everything else works.
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { type Detected, type FaceEngine, hasScanned, saveFaces } from "./faces.ts";
import { PROBE_PNG, PROBE_WEBP } from "./faceprobe.ts";
import { secondsIn, stopHelper } from "./limits.ts";
import { bytesHash } from "./util.ts";
import { openMedia } from "./vault.ts";

function bundled(): { cmd: string; args: string[] } | null {
  if (process.env.MW_FACES_BUNDLED !== "1") return null;
  const runner = ["./face-runner.ts", "./face-runner.js"].map((f) => fileURLToPath(new URL(f, import.meta.url))).find((f) => existsSync(f));
  if (!runner) return null;
  try {
    createRequire(import.meta.url).resolve("@vladmandic/face-api/package.json");
  } catch {
    return null;
  }
  return { cmd: process.execPath, args: runner.endsWith(".ts") ? ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", runner] : [runner] };
}

function command(): { cmd: string; args: string[]; name: string } | null {
  const custom = process.env.MW_FACE_CMD?.trim();
  if (custom) {
    const [cmd, ...args] = (custom.match(/"[^"]*"|\S+/g) ?? []).map((w) => w.replace(/^"|"$/g, ""));
    return { cmd, args, name: "custom" };
  }
  const b = bundled();
  return b ? { ...b, name: "bundled" } : null;
}

/** How long one photograph may take (the first includes the reader starting up). MW_FACE_TIMEOUT_MS is for tests. */
export const faceTimeoutMs = () => Math.max(50, Number(process.env.MW_FACE_TIMEOUT_MS) || 120_000);
/** This many photographs in a row that the reader could not read, and the scan stops and says why, rather than trying all the rest. */
export const GIVE_UP_AFTER = 3;

/** The engine this computer has, or null: the Faces screen says so in plain words and does nothing else. */
export function faceEngine(): FaceEngine | null {
  const c = command();
  if (!c) return null;
  return {
    name: c.name,
    detect: (bytes) =>
      new Promise((ok, fail) => {
        const p = spawn(c.cmd, c.args, { stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
        let out = "";
        let err = "";
        // A reader that never answers must not hold the scan forever: it is stopped, and the photograph counts as one it could not read.
        const limit = faceTimeoutMs();
        const timer = setTimeout(() => {
          stopHelper(p);
          fail(new Error(`The face reader did not answer in ${secondsIn(limit)}, so it was stopped.`));
        }, limit);
        p.stdout.on("data", (d) => (out += d));
        p.stderr.on("data", (d) => (err += d));
        p.on("error", (e) => {
          clearTimeout(timer);
          fail(e);
        });
        p.on("close", (code) => {
          clearTimeout(timer);
          if (code !== 0) return fail(new Error(`The face reader stopped (${err.split("\n").map((l) => l.trim()).filter((l) => /[A-Za-z]{4,}/.test(l)).pop() || `exit ${code}`}).`));
          try {
            const v = JSON.parse(out) as Detected[];
            if (!Array.isArray(v) || v.some((d) => !Array.isArray(d.box) || d.box.length !== 4 || !Array.isArray(d.embedding) || !d.embedding.length)) throw new Error("bad shape");
            ok(v);
          } catch {
            fail(new Error("The face reader gave an answer that could not be read."));
          }
        });
        p.stdin.on("error", () => undefined);
        p.stdin.end(Buffer.from(bytes));
      }),
  };
}

const IMAGE = /\.(jpe?g|png|webp)$/i;
export type Stage = "opening" | "reading" | "looking" | "saving";
export type ScanProgress = {
  done: number;
  total: number;
  /** Faces found this time. */
  faces: number;
  failed: number;
  /** Pictures with no face in them. */
  noFaces?: number;
  /** Pictures looked at on an earlier scan, so not looked at again. */
  already?: number;
  /** The desk locked or the owner signed out before it finished. */
  stopped?: boolean;
  /** The reader failed on several photographs in a row: the scan stopped, and this is why (plain words). */
  halted?: string;
  /** The last thing that went wrong, whether or not the scan went on. */
  lastProblem?: string;
  /** When this last changed (ms since epoch), so the desk can say "still working" or "nothing for a while". */
  at?: number;
  /** What it is doing right now: picture number, step, since when. */
  current?: { n: number; stage: Stage; since: number };
  /** Always set when the scan ends, however it ends: what was looked at, what was not, and why. Never empty. */
  summary?: string;
};

/** A picture the scan could look at: where it is kept and how to open it. */
export type Candidate = { rel: string; sealed: boolean; ext: string; /** The page picture to show for it, when the file looked at is the unstripped original kept in private/originals. */ show?: string };
export type Census = { records: number; withPictures: number; sealed: number; plain: number; missing: number; unsupported: number; byExt: Record<string, number>; recordsWithoutPictures: number };

type Rec = { id: string; kind?: string; media?: string[]; source?: { bytes_hashes?: unknown } };
function allRecords(dir: string): Rec[] {
  const folder = join(dir, "src/model/records");
  if (!existsSync(folder)) return [];
  const out: Rec[] = [];
  for (const f of readdirSync(folder).filter((f) => f.endsWith(".json"))) {
    try {
      out.push(JSON.parse(readFileSync(join(folder, f), "utf8")) as Rec);
    } catch {
      /* a record that does not parse is the check's to report, not the face scan's */
    }
  }
  return out;
}

/**
 * Every picture in the collection the reader could look at, and a count of what it is looking at:
 * the item photographs kept sealed in private/media, and the plain pictures of a pulled page
 * (public/images). A picture whose file is gone is counted, not silently dropped.
 */
export function candidates(dir: string): { list: Candidate[]; census: Census } {
  const census: Census = { records: 0, withPictures: 0, sealed: 0, plain: 0, missing: 0, unsupported: 0, byExt: {}, recordsWithoutPictures: 0 };
  const seen = new Set<string>();
  const list: Candidate[] = [];
  for (const r of allRecords(dir)) {
    census.records++;
    let mine = 0;
    // An item shown to the public has stripped copies of its photographs in public/images: the sealed original is the one looked at, so a face is not found twice.
    const isItem = r.kind === "object" && Array.isArray(r.source?.bytes_hashes);
    for (const m of r.media ?? []) {
      const ok = (isItem ? /^private\/media\//.test(m) : /^(private\/media|public\/images|media\/uploads)\//.test(m)) && !m.includes("..");
      if (!ok) continue;
      if (!IMAGE.test(m)) {
        census.unsupported++;
        continue;
      }
      if (seen.has(m)) continue;
      seen.add(m);
      if (!existsSync(join(dir, m))) {
        census.missing++;
        continue;
      }
      const ext = (/\.(\w+)$/.exec(m)?.[1] ?? "").toLowerCase().replace("jpeg", "jpg");
      census.byExt[ext] = (census.byExt[ext] ?? 0) + 1;
      const sealed = m.startsWith("private/");
      census[sealed ? "sealed" : "plain"]++;
      // A general archive keeps the unstripped original beside the stripped page picture: look at the original (the camera's own rotation is intact), show the page picture.
      const original = `private/originals/${r.id}.${(/\.(\w+)$/.exec(m)?.[1] ?? "")}`;
      if (!sealed && /^[\w-]+$/.test(r.id) && existsSync(join(dir, original))) list.push({ rel: original, sealed: false, ext, show: m });
      else list.push({ rel: m, sealed, ext });
      mine++;
    }
    if (mine) census.withPictures++;
    else census.recordsWithoutPictures++;
  }
  return { list, census };
}

/** What a reader or the system said, with any file location taken out: a report may be sent to the designer. */
export const scrub = (msg: string) =>
  msg
    .replace(/[A-Za-z]:\\[^\s)"']*/g, "<path>")
    .replace(/\/[^\s)"']*\/[^\s)"']*/g, "<path>")
    .replace(/(?<![0-9a-z])[0-9a-f]{64}(?![0-9a-z])/gi, "<id>")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 240);

export type Entry = { n: number; source: "sealed" | "public"; ext: string; bytes?: number; stage: Stage; startedMs: number; ms: number; result: "faces" | "no faces" | "already looked at" | "could not be read" | "timed out" | "stopped"; faces?: number; reason?: string };
export type ProbeResult = { name: string; ok: boolean; ms: number; reason?: string };
export type ScanReport = { startedAt: string; endedAt?: string; engine: string; census: Census; probes: ProbeResult[]; entries: Entry[]; summary?: string };
let lastReport: ScanReport | null = null;
export const scanReport = () => lastReport;

/** One step with a limit: if it never answers (a file the cloud has not downloaded, a reader that hangs) it ends with a message. */
function within<T>(work: Promise<T>, ms: number, message: string): Promise<T> {
  return new Promise((ok, fail) => {
    const t = setTimeout(() => fail(new Error(message)), ms);
    work.then(
      (v) => (clearTimeout(t), ok(v)),
      (e) => (clearTimeout(t), fail(e)),
    );
  });
}

/** Try the reader on two tiny pictures (PNG, WebP). Says in plain words whether it starts and whether it can open WebP. */
export async function selfTest(engine: FaceEngine): Promise<ProbeResult[]> {
  const out: ProbeResult[] = [];
  for (const [name, bytes] of [["PNG picture", PROBE_PNG], ["WebP picture", PROBE_WEBP]] as const) {
    const t = Date.now();
    try {
      await engine.detect(bytes);
      out.push({ name, ok: true, ms: Date.now() - t });
    } catch (e) {
      out.push({ name, ok: false, ms: Date.now() - t, reason: scrub((e as Error).message) });
      if (name === "PNG picture") break; // if the reader does not start at all, the second try would only repeat it
    }
  }
  return out;
}

const plural = (n: number, one: string, many = one + "s") => `${n} ${n === 1 ? one : many}`;
const reasonsOf = (es: Entry[]) => {
  const by = new Map<string, number>();
  for (const e of es) by.set(e.reason ?? "no reason given", (by.get(e.reason ?? "no reason given") ?? 0) + 1);
  return [...by].map(([r, n]) => (n > 1 ? `${r} (${n} times)` : r)).join("; ");
};

/** Every scan ends with this sentence: what was looked at, what was not, and why. A zero is never left unexplained. */
export function summarize(c: Census, entries: Entry[], extra: { halted?: string; stopped?: boolean } = {}): string {
  const faces = entries.filter((e) => e.result === "faces");
  const none = entries.filter((e) => e.result === "no faces");
  const old = entries.filter((e) => e.result === "already looked at");
  const bad = entries.filter((e) => e.result === "could not be read" || e.result === "timed out");
  const found = faces.reduce((a, e) => a + (e.faces ?? 0), 0);
  if (!entries.length && !extra.halted && !extra.stopped) {
    const why = c.records === 0 ? "This collection has no records yet." : `${plural(c.records, "record")}, and none has a picture this reader can open (JPEG, PNG or WebP)${c.missing ? `; ${plural(c.missing, "picture")} named by a record could not be found on this computer` : ""}${c.unsupported ? `; ${plural(c.unsupported, "picture")} are in a kind the reader does not open` : ""}.`;
    return `There was nothing to look at. ${why}`;
  }
  const parts = [`Looked at ${plural(faces.length + none.length, "picture")}: ${faces.length} with faces (${plural(found, "face")} found), ${none.length} with no face.`];
  if (old.length) parts.push(`${plural(old.length, "picture")} were looked at on an earlier scan.`);
  if (bad.length) parts.push(`${plural(bad.length, "picture")} could not be looked at: ${reasonsOf(bad)}.`);
  if (extra.stopped) parts.push("It stopped when the desk locked.");
  if (extra.halted) parts.push(extra.halted);
  return parts.join(" ");
}

/** Every picture not yet looked at, once. Needs the vault key (the item photographs are sealed). Returns the totals; each picture ends looked at, could not be read (with why), or timed out (with a message). */
export async function scanPhotographs(dir: string, key: Buffer | (() => Buffer | undefined), engine: FaceEngine, onProgress: (p: ScanProgress) => void = () => undefined): Promise<ScanProgress> {
  // A getter lets the desk's lock or a sign-out end the job: no sealed photograph is opened once the key is gone.
  const keyNow = typeof key === "function" ? key : () => key;
  const { list, census } = candidates(dir);
  const report: ScanReport = { startedAt: new Date().toISOString(), engine: engine.name, census, probes: [], entries: [] };
  lastReport = report;
  const p: ScanProgress = { done: 0, total: list.length, faces: 0, failed: 0, noFaces: 0, already: 0, at: Date.now() };
  const finish = (extra: { halted?: string; stopped?: boolean } = {}): ScanProgress => {
    p.current = undefined;
    p.summary = report.summary = summarize(census, report.entries, extra);
    report.endedAt = new Date().toISOString();
    if (extra.halted) p.halted = extra.halted;
    if (extra.stopped) p.stopped = true;
    p.at = Date.now();
    onProgress({ ...p });
    return { ...p };
  };
  onProgress({ ...p }); // the total is known now: say so, rather than sit at nothing until the first photograph is done
  if (!list.length) return finish();
  // Is the reader alive, and can it open WebP? Found out now, in plain words, rather than picture by picture.
  report.probes = await selfTest(engine);
  const dead = report.probes.find((x) => !x.ok && x.name === "PNG picture");
  if (dead) return finish({ halted: `The face reader did not start: ${(dead.reason ?? "no reason given").replace(/\.$/, "")}. No picture was looked at. Use "Copy diagnostic report" and send it on.` });
  const limit = faceTimeoutMs();
  let inARow = 0;
  let n = 0;
  for (const c of list) {
    n++;
    const k = keyNow();
    if (!k) return finish({ stopped: true });
    const e: Entry = { n, source: c.sealed ? "sealed" : "public", ext: c.ext, stage: "opening", startedMs: Date.now() - Date.parse(report.startedAt), ms: 0, result: "could not be read" };
    const t0 = Date.now();
    const at = (stage: Stage) => {
      e.stage = stage;
      p.current = { n, stage, since: Date.now() };
      p.at = Date.now();
      onProgress({ ...p });
    };
    try {
      at("opening");
      const raw = await within(readFile(join(dir, c.rel)), limit, `The file would not open in ${secondsIn(limit)}. If this folder is kept by a cloud service, the file may still be downloading.`);
      e.bytes = raw.length;
      const bytes = c.sealed ? openMedia(dir, k, raw) : raw;
      const hash = bytesHash(bytes);
      if (hasScanned(dir, hash)) {
        e.result = "already looked at";
        p.already!++;
      } else {
        at("looking");
        const found = await within(engine.detect(bytes), limit + 5000, `The face reader did not answer in ${secondsIn(limit)}.`);
        if (!keyNow()) {
          e.result = "stopped";
          report.entries.push({ ...e, ms: Date.now() - t0 }); // locked while it was looking: keep nothing from this one
          return finish({ stopped: true });
        }
        at("saving");
        const saved = saveFaces(dir, hash, engine.name, found).faces.length;
        p.faces += saved;
        e.faces = saved;
        e.result = saved ? "faces" : "no faces";
        if (!saved) p.noFaces!++;
      }
      inARow = 0;
    } catch (err) {
      p.failed++;
      inARow++;
      e.reason = scrub((err as Error).message);
      e.result = /did not answer|would not open/.test(e.reason) ? "timed out" : "could not be read";
      p.lastProblem = e.reason;
    }
    e.ms = Date.now() - t0;
    report.entries.push(e);
    p.done++;
    p.at = Date.now();
    if (inARow >= GIVE_UP_AFTER) {
      return finish({ halted: `The face reader could not read ${inARow} pictures in a row, so it stopped. The last problem: ${p.lastProblem ?? "unknown"} Nothing else was changed; what was already read is kept.` });
    }
    onProgress({ ...p });
  }
  return finish();
}

/** The plain-text report the Desk lets the owner copy: counts, steps and reasons, never a file name, a person or a value. */
export function diagnosticReport(dir: string, ctx: { version: string; packaged: boolean; synced?: string; vaultKey: boolean }): string {
  const c = candidates(dir);
  const eng = faceEngine();
  const cmd = command();
  const r = lastReport;
  const runner = ["./face-runner.ts", "./face-runner.js"].map((f) => fileURLToPath(new URL(f, import.meta.url))).find((f) => existsSync(f));
  let faceApi = "no";
  try {
    createRequire(import.meta.url).resolve("@vladmandic/face-api/package.json");
    faceApi = "yes";
  } catch {
    /* absent */
  }
  const L: string[] = [];
  L.push(`Museumwright face reader report`, `Made: ${new Date().toISOString()}`, `Program: Museumwright ${ctx.version}${ctx.packaged ? " (packaged)" : ""}; ${process.platform} ${process.arch}; Node ${process.versions.node}`);
  L.push(`Collection folder is kept by a cloud service: ${ctx.synced ?? "no"}`, `Private register open for this sign-in: ${ctx.vaultKey ? "yes" : "no"}`);
  L.push(`Face reader: ${eng ? `${eng.name} (${cmd?.name})` : "none on this computer"}; reader file present: ${runner ? "yes" : "no"}; face library present: ${faceApi}; per-picture limit: ${secondsIn(faceTimeoutMs())}`);
  const k = c.census;
  L.push(`Records: ${k.records}; with a picture: ${k.withPictures}; without: ${k.recordsWithoutPictures}`, `Pictures the reader can open: ${c.list.length} (sealed photographs ${k.sealed}; plain page pictures ${k.plain}); by kind ${Object.entries(k.byExt).map(([a, b]) => `${a} ${b}`).join(", ") || "none"}`, `Named by a record but not found on this computer: ${k.missing}; in a kind the reader does not open: ${k.unsupported}`);
  if (!r) L.push("Last scan: none since the program started.");
  else {
    L.push(`Last scan: started ${r.startedAt}${r.endedAt ? `, ended ${r.endedAt}` : ", still running"}`);
    if (r.probes.length) for (const x of r.probes) L.push(`  Reader test, ${x.name}: ${x.ok ? "opened" : "FAILED"} in ${x.ms} ms${x.reason ? ` (${x.reason})` : ""}`);
    else L.push("  Reader test: not run (nothing to look at, or nothing new).");
    for (const e of r.entries.slice(-200)) L.push(`  #${e.n} ${e.source} ${e.ext}${e.bytes !== undefined ? ` ${e.bytes} bytes` : ""}: ${e.result}${e.faces ? ` (${e.faces})` : ""} in ${e.ms} ms${e.reason ? `; stopped at "${e.stage}": ${e.reason}` : ""}`);
    L.push(`  Result: ${r.summary ?? "still running"}`);
  }
  L.push("This report holds counts and plain reasons only: no picture, file name, name, value or passcode.");
  return L.join("\n");
}
