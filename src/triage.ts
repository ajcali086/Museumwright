/**
 * Self-calibrating triage (corpus percentile gates), without a model.
 *
 * Proposals carry a rank. What the owner then keeps or drops is the
 * collection's own evidence of how much a rank is worth. After enough
 * decisions this pass finds the ranks at which this collection accepts
 * nine in ten ("stage": offered first, ready to confirm), half ("review"),
 * and almost none ("re-shoot": the photograph is probably the problem), and
 * moves the cutoffs toward them, a quarter of the way at a time, always
 * inside bounds the designer set.
 *
 * Triage only orders and labels what the desk shows. It never decides
 * anything: keeping stays the owner's tap, the verbatim-span rule and the
 * private-field rule are checked elsewhere and are not inputs here. The
 * history it reads is rank and outcome, never a value. Every change is
 * logged in the file itself and can be undone.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { enabled } from "./synphorus.ts";

export const TRIAGE_PATH = "src/data/triage.json";
export type Cutoffs = { stage: number; review: number; reshoot: number };
export type Change = { at: number; from: Cutoffs; to: Cutoffs; n: number };
export type Triage = { schema: 1; cutoffs: Cutoffs; /** Decisions seen when the cutoffs were last tuned. */ tunedAt: number; log: Change[] };

/** The designer's limits. Calibration moves inside these and nowhere else. */
export const BOUNDS = { stage: [1.5, 6], review: [0.3, 5.5], reshoot: [0.1, 0.8] } as const;
export const DEFAULTS: Cutoffs = { stage: 3, review: 1.2, reshoot: 0.5 };
export const MIN_DECISIONS = 20;
export const STEP = 0.25;
const KEEP_LOG = 50;

const r2 = (n: number) => Math.round(n * 100) / 100;
const between = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Cutoffs inside the bounds, and in order: re-shoot below review below stage. */
export function clamp(c: Cutoffs): Cutoffs {
  const stage = between(c.stage, BOUNDS.stage[0], BOUNDS.stage[1]);
  const review = between(c.review, BOUNDS.review[0], Math.min(BOUNDS.review[1], stage - 0.5));
  const reshoot = between(c.reshoot, BOUNDS.reshoot[0], Math.min(BOUNDS.reshoot[1], review - 0.1));
  return { stage: r2(stage), review: r2(review), reshoot: r2(reshoot) };
}

export type Decision = { rank: number; accepted: boolean };

/** The ranks where this collection's acceptance crosses 90%, 50% and 15%. A cutoff stays as it was when the history can't place it. */
export function percentileGates(history: Decision[], now: Cutoffs): Cutoffs {
  const byRank = [...history].sort((a, b) => b.rank - a.rank);
  let stage: number | undefined;
  let review: number | undefined;
  let accepted = 0;
  byRank.forEach((d, i) => {
    if (d.accepted) accepted++;
    const n = i + 1;
    const rate = accepted / n;
    if (n >= 5 && rate >= 0.9) stage = d.rank;
    if (n >= 8 && rate >= 0.5) review = d.rank;
  });
  let reshoot: number | undefined;
  let acc = 0;
  [...byRank].reverse().forEach((d, i) => {
    if (d.accepted) acc++;
    if (i + 1 >= 5 && acc / (i + 1) < 0.15) reshoot = d.rank;
  });
  const toward = (cur: number, target: number | undefined) => (target === undefined ? cur : cur + (target - cur) * STEP);
  return clamp({ stage: toward(now.stage, stage), review: toward(now.review, review), reshoot: toward(now.reshoot, reshoot) });
}

export function readTriage(dir: string): Triage {
  const p = join(dir, TRIAGE_PATH);
  try {
    if (existsSync(p)) {
      const j = JSON.parse(readFileSync(p, "utf8")) as Triage;
      if (j.schema === 1) return { ...j, cutoffs: clamp(j.cutoffs) };
    }
  } catch {
    /* a file that doesn't parse is the defaults, and the next tuning rewrites it */
  }
  return { schema: 1, cutoffs: DEFAULTS, tunedAt: 0, log: [] };
}
export const triageBody = (t: Triage) => JSON.stringify(t, null, 2) + "\n";

const cache = new Map<string, { sig: string; t: Triage }>();
/** Hot read for the desk's state: parsed once until the file changes. */
export function cutoffsOf(dir: string): Cutoffs {
  if (!enabled("triage")) return DEFAULTS; // fixed cutoffs: nothing tuned from the owner's answers
  let sig = "none";
  try {
    const s = statSync(join(dir, TRIAGE_PATH));
    sig = `${s.mtimeMs}:${s.size}`;
  } catch {
    /* defaults */
  }
  const hit = cache.get(dir);
  if (hit?.sig === sig) return hit.t.cutoffs;
  const t = readTriage(dir);
  cache.set(dir, { sig, t });
  return t.cutoffs;
}

/** Every field proposal the owner has decided: its rank and whether it was kept. Values never leave the file. */
export function decisionsIn(dir: string): Decision[] {
  const folder = join(dir, "src/data/corrections");
  if (!existsSync(folder)) return [];
  const out: Decision[] = [];
  for (const f of readdirSync(folder)) {
    if (!f.endsWith(".json")) continue;
    try {
      const c = JSON.parse(readFileSync(join(folder, f), "utf8")) as { kind?: string; status?: string; rank?: number };
      if (c.kind === "field" && typeof c.rank === "number" && (c.status === "accepted" || c.status === "rejected")) out.push({ rank: c.rank, accepted: c.status === "accepted" });
    } catch {
      /* not ours to report */
    }
  }
  return out;
}

/** The write that retunes the cutoffs, when enough new decisions have come in since the last time; otherwise nothing. */
export function tuneWrite(dir: string): { path: string; after: string } | null {
  if (!enabled("triage")) return null;
  const history = decisionsIn(dir);
  const t = readTriage(dir);
  if (history.length - t.tunedAt < MIN_DECISIONS) return null;
  const to = percentileGates(history, t.cutoffs);
  const same = to.stage === t.cutoffs.stage && to.review === t.cutoffs.review && to.reshoot === t.cutoffs.reshoot;
  const next: Triage = { schema: 1, cutoffs: to, tunedAt: history.length, log: same ? t.log : [...t.log, { at: history.length, from: t.cutoffs, to, n: history.length }].slice(-KEEP_LOG) };
  return { path: TRIAGE_PATH, after: triageBody(next) };
}

/** The write that puts the cutoffs back as they were before the last change. */
export function revertWrite(dir: string): { path: string; after: string } | null {
  const t = readTriage(dir);
  const last = t.log.at(-1);
  if (!last) return null;
  return { path: TRIAGE_PATH, after: triageBody({ ...t, cutoffs: clamp(last.from), log: t.log.slice(0, -1) }) };
}

export type Label = "stage" | "review" | "low";
export const labelOf = (rank: number | undefined, c: Cutoffs): Label => (rank === undefined ? "low" : rank >= c.stage ? "stage" : rank >= c.review ? "review" : "low");
