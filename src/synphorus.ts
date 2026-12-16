/**
 * Switches for the deterministic stages around the OCR and keyword pipeline
 * (the "Synphorus" mechanisms), so the same collection can be run with and
 * without them and the difference measured (src/experiment.ts). Nothing is
 * removed by this: every stage is on unless told otherwise, and the decision
 * to remove one belongs to the designer, on the owner's real numbers.
 *
 *   nullstate  the structural noise filter on what OCR reads
 *   seams      glued tokens (1986FLEER, PSA10) read with the seam opened
 *   typos      a word one slip from one the collection knows (B0WMAN)
 *   pairing    front/back pair suggestions and the CONFLICTED warning
 *   breaker    a photograph that fails the same way three times is held
 *   triage     the sure/review/reshoot cutoffs, tuned from the owner's answers
 *
 * Off by `--no-synphorus` (every stage) or `--no-synphorus=seams,typos` on
 * the command line, MW_SYNPHORUS=off / MW_SYNPHORUS_OFF=seams,typos in the
 * environment, or, in a test or the experiment, `withStages`.
 */
export const STAGES = ["nullstate", "seams", "typos", "pairing", "breaker", "triage"] as const;
export type Stage = (typeof STAGES)[number];

let forced: Set<Stage> | null = null;

/** The stages the environment turns off. Strict, it refuses a name that is no stage; lenient, it ignores one (so a typo can't stop a run midway). Names are lower-cased. */
function fromEnv(strict: boolean): Set<Stage> {
  const off = new Set<Stage>();
  if (process.env.MW_SYNPHORUS === "off") STAGES.forEach((s) => off.add(s));
  for (const s of (process.env.MW_SYNPHORUS_OFF ?? "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean)) {
    if (!(STAGES as readonly string[]).includes(s)) {
      if (strict) throw new Error(`No such stage "${s}". The stages are ${STAGES.join(", ")}.`);
      continue;
    }
    off.add(s as Stage);
  }
  return off;
}

export const enabled = (stage: Stage): boolean => !(forced ?? fromEnv(false)).has(stage);

/** Run `fn` with exactly these stages off (and the environment ignored). The previous setting is restored, even if `fn` throws. */
export function withStages<T>(off: Stage[], fn: () => T): T {
  const before = forced;
  forced = new Set(off);
  try {
    return fn();
  } finally {
    forced = before;
  }
}

/** `--no-synphorus` or `--no-synphorus=seams,typos` out of an argument list: sets the environment and returns the rest. */
export function takeFlag(args: string[]): string[] {
  const rest: string[] = [];
  const check = () => void fromEnv(true); // refuses an unknown stage now, flag or environment, not midway through a run
  for (const a of args) {
    if (a === "--no-synphorus") process.env.MW_SYNPHORUS = "off";
    else if (a.startsWith("--no-synphorus=")) {
      process.env.MW_SYNPHORUS_OFF = a.slice("--no-synphorus=".length);
    } else rest.push(a);
  }
  check();
  return rest;
}
