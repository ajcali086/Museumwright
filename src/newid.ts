/**
 * New record, proposal, evidence and link IDs are random, never the next in a sequence (Shuck, 2026-12-21, 17:36; Andrew, 19:09:
 * proposals too; Andrew, 21:00: evidence and links too).
 * A sequential ID tells whoever sees it how many came before it, and so, with the IDs they can see, how many they can't: how many
 * records are private. IDs already given (r-0001 and the like) are kept, so links, QR codes and history never break.
 *
 * Eight characters of Crockford's base32, lowercase (no i, l, o or u): about 1.1 × 10^12 of them. One made only of digits is drawn
 * again, so a new ID is never mistaken for a sequence number. So is one with an "r" and three digits in it ("ev-s26r2652"): the notes gate
 * would read a record's ID there, and hold back whatever names it.
 */
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";

export function randomId(prefix: string, taken: Set<string>): string {
  for (;;) {
    const id = prefix + [...randomBytes(8)].map((b) => ALPHABET[b & 31]).join("");
    if (!/^\d+$|r\d{3}/.test(id.slice(prefix.length)) && !taken.has(id)) return taken.add(id), id;
  }
}

/** Words the museum's own check carries once it accepts random IDs (structure/scripts/lib/validate.ts). */
export const RANDOM_ID_MARK = "New IDs are random, evidence and links too";

/**
 * Does this museum's check accept a random ID? Its check (scripts/lib/validate.ts) is the museum's own copy, so one made before random
 * IDs would refuse every new record. Then nothing is written, and the owner is told to update the tools: a sequential ID is never
 * given instead.
 */
export function randomIdsAccepted(dir: string): boolean {
  const f = join(dir, "scripts/lib/validate.ts");
  return !existsSync(f) || readFileSync(f, "utf8").includes(RANDOM_ID_MARK);
}

export const OLD_CHECK = "This museum's check is older than the program and would refuse a new ID (new IDs are random now, so none says how many records came before it). Nothing was written. Update the museum's tools first (Both Stand, then “Update the museum's tools”).";
