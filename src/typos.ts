/**
 * OCR typo recovery, with no AI. A word the library has never met but that is
 * one slip away from one it has (B0WMAN, J0RDAN, MANTEL) is flagged, and
 * proposed under the spelling the collection already uses.
 *
 * A near miss must pass two checks, because edit distance alone is too loose
 * ("MAYS" is one letter from "MAYO"):
 *   1. a CONFUSABLE swap puts it right (0↔O, 1↔I/L, 5↔S, 8↔B, 6↔G, 2↔Z, 4↔A), or
 *   2. it is within an edit or two AND its CONSONANT FRAME converges (the
 *      consonants alone, in order, are within one edit), AND it keeps its first
 *      letter. A vowel slip leaves the frame alone; a different word does not.
 * Two equally good answers means no answer: it is flagged, never guessed.
 *
 * What comes out is a hit whose surface is the photograph's own spelling and
 * whose `canonical` is the collection's: the proposal cites the verbatim span,
 * and keeping it writes the collection's spelling. Nothing is rewritten.
 */
import { keyOf, type Base, type Library, weightOf } from "./lexicon.ts";

export type VocabEntry = { word: string; canon: string; field: string; weight: number };
export type Vocab = { exact: Map<string, VocabEntry[]>; byLen: Map<number, VocabEntry[]> };

const CONFUSABLE: Record<string, string[]> = { "0": ["O"], "1": ["I", "L"], "5": ["S"], "8": ["B"], "6": ["G"], "2": ["Z"], "4": ["A"] };
const VOWELS = new Set("AEIOUWY");
const frame = (w: string) => [...w].filter((c) => !VOWELS.has(c) && !/\d/.test(c)).join("");

/** Edit distance with an early exit once it must exceed `max`. */
export function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let low = i;
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (cur[j] < low) low = cur[j];
    }
    if (low > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

const cache = new WeakMap<Library, { key: string; vocab: Vocab }>();

/** Single words the collection knows: the library's terms and their variants, the seeds', and the museum's entity names. Built once per library version. */
export function vocabFor(lib: Library, base: Base, fields: Set<string>, extra: { field: string; canon: string }[] = []): Vocab {
  const key = `${lib.version}:${Object.keys(lib.terms).length}:${[...fields].join(",")}:${extra.length}`;
  const hit = cache.get(lib);
  if (hit && hit.key === key) return hit.vocab;
  const exact = new Map<string, VocabEntry[]>();
  const byLen = new Map<number, VocabEntry[]>();
  const add = (word: string, canon: string, field: string, weight: number) => {
    const w = keyOf(word);
    if (w.length < 4 || w.includes(" ") || !fields.has(field) || /^\d+$/.test(w)) return;
    const e = { word: w, canon, field, weight };
    exact.set(w, [...(exact.get(w) ?? []), e]);
    byLen.set(w.length, [...(byLen.get(w.length) ?? []), e]);
  };
  for (const t of Object.values(lib.terms)) {
    const w = weightOf(lib, t);
    if (w <= 0 || t.field === "*") continue;
    add(t.canon, t.canon, t.field, w);
    for (const v of t.variants) add(v, t.canon, t.field, w);
  }
  for (const { field, canon } of base.fields.values()) add(canon, canon, field, 0.5);
  for (const e of extra) add(e.canon, e.canon, e.field, 0.7);
  const vocab = { exact, byLen };
  cache.set(lib, { key, vocab });
  return vocab;
}

export type NearMiss = { surface: string; canon: string; field: string; weight: number; how: "confusable" | "frame" };

/** The one word this token is a slip of, or null if there is none or it is ambiguous. */
export function recover(token: string, v: Vocab): NearMiss | null {
  const t = token.toUpperCase();
  if (t.length < 4 || t.length > 24 || !/^[A-Z0-9]+$/.test(t) || !/[A-Z]/.test(t) || /^\d+$/.test(t)) return null;
  if (v.exact.has(t)) return null; // already a known word: nothing to recover
  // 1. Confusable swaps: digits standing where a letter should be.
  const spots = [...t].map((c, i) => (CONFUSABLE[c] ? i : -1)).filter((i) => i >= 0);
  if (spots.length && spots.length <= 3 && t.replace(/\d/g, "").length >= 3) {
    const found = new Map<string, VocabEntry>();
    const walk = (i: number, cur: string) => {
      if (i === spots.length) {
        for (const e of v.exact.get(cur) ?? []) found.set(`${e.field}|${e.canon}`, e);
        return;
      }
      for (const L of CONFUSABLE[t[spots[i]]]) walk(i + 1, cur.slice(0, spots[i]) + L + cur.slice(spots[i] + 1));
    };
    walk(0, t);
    if (found.size === 1) {
      const e = [...found.values()][0];
      return { surface: token, canon: e.canon, field: e.field, weight: e.weight, how: "confusable" };
    }
    if (found.size > 1) return null;
  }
  // 2. A slip or two, with the consonant frame converging and the first letter kept.
  if (t.length < 5 || /\d/.test(t)) return null;
  const max = t.length >= 9 ? 2 : 1;
  const f = frame(t);
  let best: VocabEntry | null = null;
  let bestD = 99;
  let tie = false;
  for (let len = t.length - max; len <= t.length + max; len++) {
    for (const e of v.byLen.get(len) ?? []) {
      if (e.word[0] !== t[0]) continue;
      const d = distance(t, e.word, max);
      if (d > max || d === 0) continue;
      if (distance(f, frame(e.word), 1) > 1) continue;
      if (d < bestD) (best = e), (bestD = d), (tie = false);
      else if (d === bestD && best && (e.canon !== best.canon || e.field !== best.field)) tie = true;
    }
  }
  return best && !tie ? { surface: token, canon: best.canon, field: best.field, weight: best.weight * (bestD === 1 ? 0.6 : 0.4), how: "frame" } : null;
}

/** Near misses among the words of a text that no exact match explained. */
export function nearMisses(text: string, v: Vocab, explained: Set<string>): NearMiss[] {
  const out: NearMiss[] = [];
  const seen = new Set<string>();
  for (const m of text.matchAll(/[A-Za-z0-9]{4,24}/g)) {
    const w = m[0];
    const k = w.toUpperCase();
    if (seen.has(k) || explained.has(k)) continue;
    seen.add(k);
    const r = recover(w, v);
    if (r) out.push(r);
  }
  return out;
}
