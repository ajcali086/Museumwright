/**
 * Where the desk's decisions teach the collection's keyword library. Each hook
 * adds one write (src/data/lexicon.json) to the plan of the decision itself,
 * so a keep and what it taught are one commit, and undoing the commit undoes
 * both. A private field's value is never taught: `learn` refuses it.
 */
import { statSync } from "node:fs";
import { join } from "node:path";
import { LEXICON_PATH, PrivateTermError, learn, libraryBody, readLibrary, type Learn, type Library } from "../lexicon.ts";
import type { Pack } from "../pack.ts";
import { tuneWrite } from "../triage.ts";
import type { Plan } from "./actions.ts";

const cache = new Map<string, { sig: string; lib: Library }>();
/** The library for a museum, parsed once and kept hot until its file changes. */
export function loadLibrary(dir: string): Library {
  let sig = "none";
  try {
    const s = statSync(join(dir, LEXICON_PATH));
    sig = `${s.mtimeMs}:${s.size}`;
  } catch {
    /* no library yet */
  }
  const hit = cache.get(dir);
  if (hit && hit.sig === sig) return hit.lib;
  const lib = readLibrary(dir);
  cache.set(dir, { sig, lib });
  return lib;
}

/** Levenshtein, capped: is `a` a slip of `b` (an OCR misreading, a typo) rather than a different thing? */
export function slipOf(a: string, b: string): boolean {
  const x = a.toUpperCase();
  const y = b.toUpperCase();
  if (x === y || !x || !y) return false;
  const limit = Math.max(1, Math.floor(Math.max(x.length, y.length) * 0.25));
  if (Math.abs(x.length - y.length) > limit) return false;
  let prev = Array.from({ length: y.length + 1 }, (_, j) => j);
  for (let i = 1; i <= x.length; i++) {
    const cur = [i];
    for (let j = 1; j <= y.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[y.length] <= limit;
}

/** The plan, plus what its decisions taught. A copy of the library is changed, so a refused or previewed plan teaches nothing until it is written. */
export function teach(dir: string, plan: Plan, events: Learn[], pack: Pack | null, subtype?: string): Plan {
  if (!events.length) return plan;
  const lib: Library = structuredClone(loadLibrary(dir));
  let changed = false;
  for (const e of events) {
    try {
      learn(lib, e, pack ?? undefined, subtype);
      changed = true;
    } catch (err) {
      if (!(err instanceof PrivateTermError)) throw err;
    }
  }
  if (!changed) return plan;
  // The same decisions are the evidence for triage: when enough have come in, the cutoffs retune in this commit too, logged and reversible.
  const tune = tuneWrite(dir);
  return { ...plan, writes: [...plan.writes, { path: LEXICON_PATH, after: libraryBody(lib) }, ...(tune ? [tune] : [])] };
}
