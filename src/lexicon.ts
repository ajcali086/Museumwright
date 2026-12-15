/**
 * The keyword library: what a collection's photographs are known to say, kept
 * as data in the collection and grown by the owner's own decisions.
 *
 *   base seeds (shipped, per pack)  +  the collection's library (src/data/lexicon.json)
 *
 * Both are matched against the words read off a photograph, with no AI, before
 * any model is asked. A hit becomes a field proposal that cites the verbatim
 * span like every other proposal; ranking is the term's weight times how clean
 * the span was. What the owner KEEPS gains weight, what they DISMISS loses it
 * (and stops being proposed), an owner's correction teaches a spelling variant,
 * and a word the library has never seen is offered as a "new word?" so the
 * library grows by the owner's decision, never by the machine's.
 *
 * What it will not do:
 *  - learn a private field's value (the desk refuses to edit those, the proposer
 *    never reads them, and `learn` throws if asked): nothing private is stored,
 *    so nothing private can reach a slice, a backup of the library, or an export;
 *  - hold a dismissed new word in the clear: a dismissed word is kept only as a
 *    salted hash, since the word came out of sealed text;
 *  - grow without bound: terms decay when unused, the library is capped, and
 *    duplicates and variants collapse onto one canonical term;
 *  - rescan the collection: matching is a hash lookup on n-grams of the span,
 *    and the index is updated in place when something is kept.
 */
import { createHash, randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { normalizeToken, detectNullState, extractLockedSignals } from "./nullState.ts";
import type { Pack } from "./pack.ts";

export const LEXICON_PATH = "src/data/lexicon.json";
export const LIMITS = { terms: 20_000, variants: 8, ngram: 4, newWordsPerItem: 5, decayAfter: 400, pruneAfter: 1200, dismissedHashes: 5000 };

export type Term = {
  /** The owner's spelling, as kept. */
  canon: string;
  /** The pack field this term is a value of ("*" for a word with no field). */
  field: string;
  kept: number;
  dismissed: number;
  /** Times a span held it, and the tick it was last useful (kept or matched into a kept proposal). */
  seen: number;
  last: number;
  /** Spellings the owner has said are the same term (OCR slips, short forms). */
  variants: string[];
  /** Came from an imported library pack, not from this owner's decisions. */
  imported?: true;
};
export type Library = {
  schema: 1;
  /** Bumped on every change; git keeps every version. */
  version: number;
  /** A counter of owner decisions: the library's clock (calendar time would make tests and restores unrepeatable). */
  ticks: number;
  salt: string;
  terms: Record<string, Term>;
  /** Hashes of words the owner said were not worth remembering. */
  dismissed: Record<string, number>;
};

export const emptyLibrary = (): Library => ({ schema: 1, version: 0, ticks: 0, salt: randomBytes(12).toString("hex"), terms: {}, dismissed: {} });

/** The comparison form: upper-case words of letters and digits, single spaces. */
export const keyOf = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]+/g, " ").trim();
const termKey = (field: string, text: string) => `${field}|${keyOf(text)}`;
const hashWord = (lib: Library, w: string) => createHash("sha256").update(`${lib.salt}:${keyOf(w)}`).digest("hex").slice(0, 16);

/* ── base seeds: compact, per pack ───────────────────────────────── */

type Seed = { fields: Record<string, string[]>; words: string[] };
const GRADER = ["PSA", "BGS", "SGC", "CGC", "CSG", "BVG"];
const SEEDS: Record<string, Seed> = {
  collector: {
    fields: {
      set: ["Topps", "Bowman", "Fleer", "Donruss", "Upper Deck", "Score", "Panini", "Leaf", "Playoff", "Pinnacle", "Skybox", "Pacific", "Heritage", "Chrome", "Prizm", "Select", "Stadium Club", "O-Pee-Chee", "Goudey", "Play Ball", "Exhibits", "Sportscaster"],
      grader: GRADER,
      grade: ["Gem Mint", "Mint", "Near Mint", "NM-MT", "Excellent", "Very Good", "Good", "Fair", "Poor"],
    },
    words: ["gem", "mint", "rookie", "card", "baseball", "football", "basketball", "hockey", "series", "edition", "collection", "yankees", "dodgers", "giants", "cubs", "red sox", "cardinals", "tigers", "indians", "phillies", "pirates", "braves", "reds", "white sox", "athletics", "senators", "browns"],
  },
  museum: { fields: {}, words: ["accession", "provenance", "catalogue", "gallery", "exhibition", "donated", "gift", "collection", "object", "artist", "medium", "dimensions", "oil", "canvas", "bronze", "ceramic", "textile"] },
  family: { fields: {}, words: ["born", "married", "died", "baptised", "baptized", "son", "daughter", "mother", "father", "brother", "sister", "wife", "husband", "grandfather", "grandmother", "uncle", "aunt", "cousin", "family", "letter", "dear", "sincerely"] },
  author: { fields: {}, words: ["chapter", "draft", "manuscript", "edition", "published", "volume", "page", "notes", "revised", "proof", "editor", "press"] },
  unit: { fields: {}, words: ["regiment", "company", "battalion", "brigade", "division", "squadron", "platoon", "corps", "army", "navy", "log", "report", "roster", "orders", "sergeant", "lieutenant", "captain", "major", "colonel", "private", "corporal"] },
};
const COMMON = new Set("THE AND FOR WITH FROM THAT THIS HAVE WILL YOUR ABOUT THEIR WHICH WOULD THERE WHEN WHAT BEEN WERE THEY THEM THAN ALSO INTO ONLY OVER SUCH SOME THESE THOSE AFTER BEFORE UNDER WHERE EACH BOTH OTHER ANOTHER MADE MAKE MORE MOST VERY JUST LIKE BACK YEAR YEARS FIRST LAST NEXT CARD CARDS PRINTED COPYRIGHT RIGHTS RESERVED TRADING".split(" "));

export type Base = { fields: Map<string, { field: string; canon: string }>; words: Set<string>; maxN: number };
const baseCache = new Map<string, Base>();
export function baseFor(pack: string | undefined): Base {
  const name = pack && SEEDS[pack] ? pack : "";
  const hit = baseCache.get(name);
  if (hit) return hit;
  const seed = name ? SEEDS[name] : { fields: {}, words: [] };
  const fields = new Map<string, { field: string; canon: string }>();
  let maxN = 1;
  for (const [field, terms] of Object.entries(seed.fields)) for (const t of terms) {
    fields.set(keyOf(t), { field, canon: t });
    maxN = Math.max(maxN, keyOf(t).split(" ").length);
  }
  const words = new Set(seed.words.map(keyOf));
  const b = { fields, words, maxN };
  baseCache.set(name, b);
  return b;
}

/* ── the index: surface form → term, updated in place ────────────── */

const indexes = new WeakMap<Library, Map<string, string>>();
/** surface key (a term's canon or a variant) → term key. Built once per loaded library, then mutated as terms are learned. */
function indexOf(lib: Library): Map<string, string> {
  let ix = indexes.get(lib);
  if (!ix) {
    ix = new Map();
    for (const [k, t] of Object.entries(lib.terms)) {
      ix.set(`${t.field}|${keyOf(t.canon)}`, k);
      for (const v of t.variants) ix.set(`${t.field}|${keyOf(v)}`, k);
    }
    indexes.set(lib, ix);
  }
  return ix;
}
/** What matching needs to know about a library without walking it: which fields it has terms for, and its longest term. Built once, then kept current as terms are added. */
const metas = new WeakMap<Library, { fields: Set<string>; maxN: number }>();
function metaOf(lib: Library) {
  let m = metas.get(lib);
  if (!m) {
    m = { fields: new Set(), maxN: 1 };
    for (const t of Object.values(lib.terms)) noteTerm(m, t);
    metas.set(lib, m);
  }
  return m;
}
function noteTerm(m: { fields: Set<string>; maxN: number }, t: Term) {
  if (t.field !== "*") m.fields.add(t.field);
  for (const x of [t.canon, ...t.variants]) m.maxN = Math.min(LIMITS.ngram, Math.max(m.maxN, x.trim().split(/\s+/).length));
}
const maxNOf = (lib: Library) => metaOf(lib).maxN;

/** What a term is worth now: kept minus twice dismissed, with a little for being seen, and a decay for being unused. */
export function weightOf(lib: Library, t: Term): number {
  const idle = lib.ticks - t.last;
  const fade = idle > LIMITS.decayAfter ? Math.max(0.2, 1 - (idle - LIMITS.decayAfter) / LIMITS.decayAfter) : 1;
  return (t.kept * 1 - t.dismissed * 2 + Math.min(t.seen, 10) * 0.05) * fade * (t.imported ? 0.5 : 1);
}

/* ── learning ────────────────────────────────────────────────────── */

export class PrivateTermError extends Error {}

export type Learn =
  | { type: "kept"; field: string; value: string }
  | { type: "dismissed"; field: string; value: string }
  /** The owner changed a proposed or held spelling to their own: the old spelling is now a variant of the new. */
  | { type: "corrected"; field: string; from: string; to: string }
  | { type: "word-kept"; word: string; field?: string }
  | { type: "word-dismissed"; word: string };

export function learn(lib: Library, e: Learn, pack?: Pack, subtype?: string): Library {
  const field = "field" in e ? e.field : undefined;
  if (field && field !== "*" && pack) {
    const def = (subtype ? [pack.types[subtype]] : Object.values(pack.types)).map((t) => t?.fields[field]).find(Boolean);
    if (!def || def.private) throw new PrivateTermError(`${field} is not a public field: the library never learns a private value.`);
  }
  const ix = indexOf(lib);
  const meta = metaOf(lib);
  lib.ticks++;
  lib.version++;
  const touch = (f: string, text: string): Term | undefined => {
    const k = termKey(f, text);
    if (keyOf(text).length < 2) return undefined;
    const existing = ix.get(k);
    if (existing && lib.terms[existing]) return lib.terms[existing];
    const t: Term = { canon: text.trim(), field: f, kept: 0, dismissed: 0, seen: 0, last: lib.ticks, variants: [] };
    lib.terms[k] = t;
    ix.set(k, k);
    noteTerm(meta, t);
    return t;
  };
  if (e.type === "kept") {
    const t = touch(e.field, e.value);
    if (t) (t.kept++, (t.last = lib.ticks), (t.seen++));
  } else if (e.type === "dismissed") {
    const t = touch(e.field, e.value);
    if (t) (t.dismissed++, (t.last = lib.ticks));
  } else if (e.type === "corrected") {
    const to = touch(e.field, e.to);
    if (to && keyOf(e.from) !== keyOf(e.to)) {
      to.canon = e.to.trim(); // the owner's own spelling wins over the photograph's
      // The old spelling stops being a term of its own (if it was one) and becomes a variant of the new.
      const fromKey = termKey(e.field, e.from);
      const old = ix.get(fromKey);
      if (old && lib.terms[old] && old !== termKey(e.field, e.to)) {
        const o = lib.terms[old];
        to.kept += o.kept;
        to.dismissed += o.dismissed;
        for (const v of o.variants) if (!to.variants.some((x) => keyOf(x) === keyOf(v))) to.variants.push(v);
        delete lib.terms[old];
      }
      if (!to.variants.some((x) => keyOf(x) === keyOf(e.from))) to.variants.push(e.from.trim());
      to.variants = to.variants.slice(-LIMITS.variants);
      noteTerm(meta, to);
      ix.set(fromKey, termKey(e.field, e.to));
      to.kept++;
      to.last = lib.ticks;
    }
  } else if (e.type === "word-kept") {
    const t = touch(e.field ?? "*", e.word);
    if (t) (t.kept++, (t.last = lib.ticks));
    delete lib.dismissed[hashWord(lib, e.word)];
  } else if (e.type === "word-dismissed") {
    lib.dismissed[hashWord(lib, e.word)] = lib.ticks;
    const keys = Object.keys(lib.dismissed);
    if (keys.length > LIMITS.dismissedHashes) for (const k of keys.sort((a, b) => lib.dismissed[a] - lib.dismissed[b]).slice(0, keys.length - LIMITS.dismissedHashes)) delete lib.dismissed[k];
  }
  // Forgetting is housekeeping, not per-keep work: every few decisions, or at once when over the cap.
  if (lib.ticks % 25 === 0 || Object.keys(lib.terms).length > LIMITS.terms) tidy(lib);
  return lib;
}

/** Caps and forgetting: unused, never-kept terms go; past the cap the lowest-weighted go first. */
export function tidy(lib: Library) {
  const ix = indexOf(lib);
  const drop = (k: string) => {
    const t = lib.terms[k];
    if (!t) return;
    ix.delete(termKey(t.field, t.canon));
    for (const v of t.variants) ix.delete(termKey(t.field, v));
    delete lib.terms[k];
  };
  const keys = Object.keys(lib.terms);
  for (const k of keys) {
    const t = lib.terms[k];
    if (lib.ticks - t.last > LIMITS.pruneAfter && t.kept <= 1) drop(k);
    // A dismissed term nobody has kept is only worth remembering as a refusal, once.
    else if (t.dismissed > 0 && t.kept === 0 && t.field === "*") delete lib.terms[k], ix.delete(k);
  }
  const left = Object.keys(lib.terms);
  if (left.length > LIMITS.terms) for (const k of left.sort((a, b) => weightOf(lib, lib.terms[a]) - weightOf(lib, lib.terms[b])).slice(0, left.length - LIMITS.terms)) drop(k);
}

/* ── matching ────────────────────────────────────────────────────── */

export type Hit = { /** A word one slip from a known one, not an exact match. */ nearMiss?: true; field: string; /** The words exactly as the span spells them. */ surface: string; /** The owner's spelling, when it differs from the surface. */ canonical?: string; score: number; fromBase: boolean };
export type SpanIn = { text: string; /** 0..1: how clean the span was (the share of its tokens that were real). */ clarity?: number };

/** Spans of a text's words, with their exact surface spelling: each n-gram of 1..maxN tokens. */
function* grams(text: string, maxN: number): Generator<{ key: string; surface: string }> {
  const tokens = [...text.matchAll(/[A-Za-z0-9][A-Za-z0-9'.-]*[A-Za-z0-9]|[A-Za-z0-9]/g)].map((m) => ({ s: m[0], i: m.index! }));
  for (let a = 0; a < tokens.length; a++) {
    for (let n = 1; n <= maxN && a + n <= tokens.length; n++) {
      const first = tokens[a];
      const last = tokens[a + n - 1];
      const surface = text.slice(first.i, last.i + last.s.length);
      yield { key: keyOf(surface), surface };
    }
  }
}

/** The owner has dismissed this value more than they have kept it: it is not proposed again, whatever found it. */
export function refused(lib: Library, field: string, value: string): boolean {
  const k = indexOf(lib).get(termKey(field, value));
  const t = k ? lib.terms[k] : undefined;
  return !!t && t.dismissed > t.kept;
}

/** Library and seed hits in one span, best first. No AI, no I/O: hash lookups only. */
export function matchSpan(lib: Library, base: Base, span: SpanIn, wantedFields?: Set<string>): Hit[] {
  const ix = indexOf(lib);
  const clarity = span.clarity ?? 1;
  const hits = new Map<string, Hit>();
  const maxN = Math.max(base.maxN, maxNOf(lib));
  for (const g of grams(span.text, maxN)) {
    if (!g.key) continue;
    const seed = base.fields.get(g.key);
    // Library terms of any field: the key is "field|SURFACE", so try each field the library or the seeds know.
    for (const f of knownFields(lib, base)) {
      if (wantedFields && !wantedFields.has(f)) continue;
      const tk = ix.get(`${f}|${g.key}`);
      if (tk) {
        const t = lib.terms[tk];
        const w = weightOf(lib, t);
        if (w <= 0) continue; // dismissed more than kept: stops being proposed
        const canonical = keyOf(t.canon) === g.key ? undefined : t.canon;
        const h: Hit = { field: f, surface: g.surface, canonical, score: w * clarity, fromBase: false };
        const prev = hits.get(`${f}|${g.key}`);
        if (!prev || prev.score < h.score) hits.set(`${f}|${g.key}`, h);
      }
    }
    if (seed && (!wantedFields || wantedFields.has(seed.field)) && !hits.has(`${seed.field}|${g.key}`)) {
      // A seed hit, unless the collection has dismissed it more than kept it.
      const own = ix.get(`${seed.field}|${g.key}`);
      const w = own ? weightOf(lib, lib.terms[own]) : 0;
      const dismissed = own ? lib.terms[own].dismissed > lib.terms[own].kept : false;
      if (!dismissed) hits.set(`${seed.field}|${g.key}`, { field: seed.field, surface: g.surface, score: (0.5 + Math.max(0, w)) * clarity, fromBase: true });
    }
  }
  return [...hits.values()].sort((a, b) => b.score - a.score);
}

function knownFields(lib: Library, base: Base): string[] {
  const m = metaOf(lib);
  const key = `${m.fields.size}`;
  const hit = fieldCache.get(lib);
  if (hit && hit.n === m.fields.size) return hit.fields;
  const fields = [...new Set([...m.fields, ...[...base.fields.values()].map((v) => v.field)])];
  fieldCache.set(lib, { n: m.fields.size, fields });
  void key;
  return fields;
}
const fieldCache = new WeakMap<Library, { n: number; fields: string[] }>();

/** Pattern-read signals, by the pack's field names: a grader and its number, a year, a card number. Locked: not a guess. */
export function patternHits(text: string, wanted: Set<string>, year?: number): Hit[] {
  const out: Hit[] = [];
  const sig = extractLockedSignals(text, { year });
  for (const s of sig) {
    if (s.kind === "grader" && wanted.has("grader")) out.push({ field: "grader", surface: s.value, score: 2, fromBase: true });
    if (s.kind === "grader" && s.grade && wanted.has("grade")) out.push({ field: "grade", surface: s.grade, score: 2, fromBase: true });
    if (s.kind === "year" && wanted.has("year")) out.push({ field: "year", surface: s.value, score: 1.5, fromBase: true });
  }
  if (wanted.has("card_number")) for (const m of text.matchAll(/(?:\bNo\.?|#)\s*(\d{1,4})\b/gi)) out.push({ field: "card_number", surface: m[1], score: 1.5, fromBase: true });
  return out;
}

/** Words the library has never seen that a person might want remembered. Most useful first, and few. */
export function newWords(lib: Library, base: Base, texts: string[], ctx: { allow?: (n: string) => boolean } = {}): { word: string; score: number }[] {
  const ix = indexOf(lib);
  const counts = new Map<string, { word: string; n: number; cap: number }>();
  for (const t of texts) for (const m of t.matchAll(/[A-Za-z][A-Za-z'-]{3,}/g)) {
    const w = m[0];
    const k = keyOf(w);
    if (COMMON.has(k) || base.words.has(k) || base.fields.has(k)) continue;
    if (knownFields(lib, base).some((f) => ix.has(`${f}|${k}`)) || ix.has(`*|${k}`)) continue;
    if (lib.dismissed[hashWord(lib, w)] !== undefined) continue;
    if (!detectNullState(w, ctx).valid) continue;
    const e = counts.get(k) ?? { word: w, n: 0, cap: 0 };
    e.n++;
    if (/^[A-Z]/.test(w)) e.cap++;
    counts.set(k, e);
  }
  return [...counts.values()]
    .map((e) => ({ word: e.word, score: e.n + e.cap * 0.5 + Math.min(6, e.word.length) * 0.05 }))
    .sort((a, b) => b.score - a.score || a.word.localeCompare(b.word))
    .slice(0, LIMITS.newWordsPerItem);
}

/** The null-state filter's allowlist: every term the pack and the collection know, by normalised form. */
export function allowlist(lib: Library, base: Base): (norm: string) => boolean {
  const ix = indexOf(lib);
  return (norm) => {
    for (const f of knownFields(lib, base)) if (ix.has(`${f}|${norm}`)) return true;
    return base.fields.has(norm) || base.words.has(norm) || ix.has(`*|${norm}`) || false;
  };
}
export const allowNormalized = (allow: (n: string) => boolean) => (norm: string) => allow(norm) || allow(normalizeToken(norm));

/* ── persistence, export, import ─────────────────────────────────── */

export function readLibrary(dir: string): Library {
  const p = join(dir, LEXICON_PATH);
  if (!existsSync(p)) return emptyLibrary();
  const j = JSON.parse(readFileSync(p, "utf8")) as Library;
  return j.schema === 1 ? j : emptyLibrary();
}
/** Stable bytes: the same library always serialises the same, so git diffs show the owner's decisions and nothing else. */
export function libraryBody(lib: Library): string {
  const terms = Object.fromEntries(Object.entries(lib.terms).sort(([a], [b]) => a.localeCompare(b)));
  const dismissed = Object.fromEntries(Object.entries(lib.dismissed).sort(([a], [b]) => a.localeCompare(b)));
  return JSON.stringify({ ...lib, terms, dismissed }, null, 2) + "\n";
}

export type LibraryPack = { format: "museumwright-library-pack"; version: 1; pack?: string; terms: { canon: string; field: string; variants: string[]; weight: number }[] };

/** A library pack the owner chooses to share: public-field terms only, no counts of their decisions, no dismissed words, no salt. */
export function exportPack(lib: Library, pack: Pack | null): LibraryPack {
  const publicFieldNames = new Set(Object.values(pack?.types ?? {}).flatMap((t) => Object.entries(t.fields).filter(([, d]) => !d.private).map(([n]) => n)));
  const privateFieldNames = new Set(Object.values(pack?.types ?? {}).flatMap((t) => Object.entries(t.fields).filter(([, d]) => d.private).map(([n]) => n)));
  const terms = Object.values(lib.terms)
    .filter((t) => t.field !== "*" && publicFieldNames.has(t.field) && !privateFieldNames.has(t.field) && weightOf(lib, t) > 0 && !t.imported)
    .map((t) => ({ canon: t.canon, field: t.field, variants: [...t.variants], weight: Math.round(Math.min(5, weightOf(lib, t)) * 10) / 10 }))
    .sort((a, b) => a.field.localeCompare(b.field) || a.canon.localeCompare(b.canon));
  return { format: "museumwright-library-pack", version: 1, ...(pack ? { pack: pack.name } : {}), terms };
}

/** Terms from a library pack, at half weight, marked imported so they can be told from the owner's own and never re-exported. */
export function importPack(lib: Library, p: LibraryPack, pack: Pack | null): number {
  if (p.format !== "museumwright-library-pack" || p.version !== 1) throw new Error("That isn't a Museumwright library pack.");
  const ix = indexOf(lib);
  const allowed = new Set(Object.values(pack?.types ?? {}).flatMap((t) => Object.entries(t.fields).filter(([, d]) => !d.private).map(([n]) => n)));
  let added = 0;
  for (const t of p.terms) {
    if (!allowed.has(t.field) || keyOf(t.canon).length < 2) continue;
    const k = termKey(t.field, t.canon);
    if (ix.has(k)) continue;
    lib.terms[k] = { canon: t.canon, field: t.field, kept: Math.max(1, Math.round(t.weight)), dismissed: 0, seen: 0, last: lib.ticks, variants: t.variants.slice(0, LIMITS.variants), imported: true };
    ix.set(k, k);
    noteTerm(metaOf(lib), lib.terms[k]);
    for (const v of lib.terms[k].variants) ix.set(termKey(t.field, v), k);
    added++;
  }
  if (added) lib.version++;
  tidy(lib);
  return added;
}
