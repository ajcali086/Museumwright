/**
 * Retry circuit breaker (loop closure), without a model.
 *
 * A photograph the machine cannot read is not read again and again. Each
 * time the same photograph fails the same way (NOISE: only glare came out;
 * COLLAPSE: the reader gave nothing or failed; REJECTED: the model's field
 * proposals about it were refused by the span rule), a count goes up. At
 * three in a row the photograph is quarantined: no more reading or
 * proposing for it, the item is routed to manual entry, and the trip is on
 * the audit log by kind. A success clears the count; the owner can retry
 * a quarantined photograph at any time.
 *
 * What is stored is counts and a kind, by the photograph's bytes hash,
 * in private/ (never in git). Never a word the photograph said.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { enabled } from "./synphorus.ts";
import { audit, vaultExists } from "./vault.ts";

export type FailKind = "noise" | "collapse" | "rejected";
export const KINDS: FailKind[] = ["noise", "collapse", "rejected"];
export const TRIP_AT = 3;

type Entry = Partial<Record<FailKind, number>> & { held?: FailKind };
type File = Record<string, Entry>;
const path = (dir: string) => join(dir, "private/breaker.json");

function load(dir: string): File {
  try {
    return existsSync(path(dir)) ? (JSON.parse(readFileSync(path(dir), "utf8")) as File) : {};
  } catch {
    return {};
  }
}
function save(dir: string, f: File) {
  mkdirSync(dirname(path(dir)), { recursive: true });
  writeFileSync(path(dir), JSON.stringify(f, null, 2) + "\n", { mode: 0o600 });
}

/** Why this photograph is held, if it is. */
export const heldKind = (dir: string, hash: string): FailKind | undefined => (enabled("breaker") ? load(dir)[hash]?.held : undefined);
export const heldHashes = (dir: string): Map<string, FailKind> => new Map(!enabled("breaker") ? [] : Object.entries(load(dir)).filter(([, e]) => e.held).map(([h, e]) => [h, e.held!]));

/** One failure of a kind. Returns true when this one tripped the breaker. */
export function fail(dir: string, hash: string, kind: FailKind, who = "machine", item?: string): boolean {
  if (!enabled("breaker")) return false;
  const f = load(dir);
  const e = (f[hash] ??= {});
  if (e.held) return false;
  e[kind] = (e[kind] ?? 0) + 1;
  // Failing a different way is not "the same failure again": the other counts start over.
  for (const k of KINDS) if (k !== kind) delete e[k];
  let tripped = false;
  if (e[kind]! >= TRIP_AT) {
    e.held = kind;
    tripped = true;
    if (vaultExists(dir)) audit(dir, { who, tier: "owner", action: `breaker-quarantine:${kind}`, ...(item ? { item } : {}) });
  }
  save(dir, f);
  return tripped;
}

/** A success clears what counted against the photograph (never a hold: only the owner lifts that). */
export function ok(dir: string, hash: string, kinds: FailKind[] = KINDS) {
  const f = load(dir);
  const e = f[hash];
  if (!e || e.held) return;
  for (const k of kinds) delete e[k];
  if (!Object.keys(e).length) delete f[hash];
  save(dir, f);
}

/** The owner's retry: the hold is lifted and the count starts over. */
export function release(dir: string, hash: string, who = "owner", item?: string): boolean {
  const f = load(dir);
  if (!f[hash]?.held) return false;
  delete f[hash];
  save(dir, f);
  if (vaultExists(dir)) audit(dir, { who, tier: "owner", action: "breaker-released", ...(item ? { item } : {}) });
  return true;
}
