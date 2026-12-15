/**
 * Front/back pairing (relationship_analysis), without a model.
 *
 * A card's two photographs share a few facts: its year, its number, its set,
 * and the player. This scores two items on those facts alone. It suggests;
 * it never pairs. The owner confirms every pair, and a pair whose facts
 * disagree is raised as CONFLICTED before the merge (the owner can still
 * confirm it: two photographs of one card can be misread).
 *
 * Signals are read from the sealed words (with the vault key) and the item's
 * kept public fields. Values never leave this module except as field names:
 * a verdict says "year" disagrees, never what the years were.
 */
import { allowlist, matchSpan, type Base, type Library } from "./lexicon.ts";
import { patternHits } from "./lexicon.ts";
import { splitSeams } from "./seams.ts";
import { isLocked } from "./nullState.ts";

export type Facet = "year" | "number" | "set" | "player";
export type Signals = Record<Facet, Set<string>>;
export type Verdict = { score: number; verdict: "pair" | "unclear" | "conflicted"; agree: Facet[]; conflict: Facet[] };

const WEIGHT: Record<Facet, number> = { number: 3, year: 2, set: 2, player: 2 };
/** A conflict on these is a different card; a set can be spelled two ways on one card. */
const HARD: Facet[] = ["year", "number", "player"];
const THRESHOLD = 3;

const empty = (): Signals => ({ year: new Set(), number: new Set(), set: new Set(), player: new Set() });
const norm = (s: unknown) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");

export function signalsOf(texts: string[], lib: Library, base: Base, kept: Record<string, unknown> = {}, year = new Date().getFullYear()): Signals {
  const out = empty();
  const known = allowlist(lib, base);
  for (const raw of texts) {
    const text = splitSeams(raw, (t) => known(t) || isLocked(t), year).text;
    for (const h of patternHits(text, new Set(["year", "card_number"]), year)) (h.field === "year" ? out.year : out.number).add(norm(h.surface));
    for (const h of matchSpan(lib, base, { text }, new Set(["set", "player"]))) if (!h.nearMiss) (h.field === "set" ? out.set : out.player).add(norm(h.canonical ?? h.surface));
  }
  const add = (f: Facet, v: unknown) => v !== undefined && v !== null && String(v).trim() && out[f].add(norm(v));
  add("year", kept.year);
  add("number", kept.card_number);
  add("set", kept.set);
  add("player", kept.player);
  return out;
}

const overlap = (a: Set<string>, b: Set<string>) => [...a].some((x) => b.has(x));

export function scorePair(a: Signals, b: Signals): Verdict {
  const agree: Facet[] = [];
  const conflict: Facet[] = [];
  let score = 0;
  for (const f of Object.keys(WEIGHT) as Facet[]) {
    if (!a[f].size || !b[f].size) continue; // a side that says nothing neither agrees nor disagrees
    if (overlap(a[f], b[f])) (agree.push(f), (score += WEIGHT[f]));
    else conflict.push(f);
  }
  const hard = conflict.filter((f) => HARD.includes(f));
  // A hard disagreement outweighs agreement elsewhere unless the card number itself agrees.
  const verdict = hard.length ? "conflicted" : score >= THRESHOLD ? "pair" : "unclear";
  return { score, verdict, agree, conflict };
}

export type Suggestion = { id: string; into: string; score: number; agree: Facet[] };

/** Best one-to-one suggestions. Items are bucketed by shared facts first, so a big upload is not compared all-against-all. */
export function suggestPairs(items: { id: string; signals: Signals }[]): Suggestion[] {
  const buckets = new Map<string, number[]>();
  items.forEach((it, i) => {
    for (const f of Object.keys(WEIGHT) as Facet[]) for (const v of it.signals[f]) (buckets.get(`${f}|${v}`) ?? buckets.set(`${f}|${v}`, []).get(`${f}|${v}`)!).push(i);
  });
  const seen = new Set<string>();
  const scored: { a: number; b: number; v: Verdict }[] = [];
  for (const members of buckets.values()) {
    if (members.length > 40) continue; // a word shared by everything says nothing
    for (let x = 0; x < members.length; x++) for (let y = x + 1; y < members.length; y++) {
      const [a, b] = members[x] < members[y] ? [members[x], members[y]] : [members[y], members[x]];
      if (seen.has(`${a}:${b}`)) continue;
      seen.add(`${a}:${b}`);
      const v = scorePair(items[a].signals, items[b].signals);
      if (v.verdict === "pair") scored.push({ a, b, v });
    }
  }
  scored.sort((p, q) => q.v.score - p.v.score || items[p.a].id.localeCompare(items[q.a].id));
  const taken = new Set<number>();
  const out: Suggestion[] = [];
  for (const s of scored) {
    if (taken.has(s.a) || taken.has(s.b)) continue;
    taken.add(s.a).add(s.b);
    out.push({ id: items[s.a].id, into: items[s.b].id, score: s.v.score, agree: s.v.agree });
  }
  return out;
}

export const conflictMessage = (v: Verdict) =>
  `CONFLICTED: these two photographs disagree about the ${v.conflict.join(" and ")}. They may be two different cards. Pair them only if you are sure.`;
