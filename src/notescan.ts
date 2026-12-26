// This file is copied byte for byte to structure/scripts/lib/notescan.ts (a museum cannot import from the program); a test keeps them identical.
/**
 * The notes S1 gate (Shuck's ruling, 2026-12-21 16:31 PT; Andrew's build word, 15:51 PT; Andrew's scope ruling, 17:23 PT): free text the
 * owner wrote, on a record (its notes), a question (its fields), an evidence link (its note) or a Both Stand entry (its history notes), must
 * not carry what is kept private. A note that mentions a hidden or sealed record keeps its record off the published site (and keeps the note
 * from phones and family) until the owner edits it, or explicitly publishes anyway, which is logged.
 *
 * The overlap rule, as ruled (tighten on evidence only; report false positives, never loosen). Case, punctuation and spacing are ignored.
 * A note overlaps when it contains:
 *   - a hidden or sealed title of two or more words, or of one distinctive word: not one of about 200 common English words, and four or
 *     more letters, or with a capital or a digit (Andrew, 2026-12-21); or
 *   - any run of 8 or more words, or 40 or more characters, from a hidden or sealed record's text.
 *
 * The refusal never names or quotes the hidden record, its title or the matched text: `overlaps` answers yes or no and nothing else.
 */
export const NOTE_REFUSAL = "This note mentions something kept private, so this record can't be published yet. Edit the note, or keep this record private.";
export const NOTE_OVERRIDE_LABEL = "Publish anyway — I understand this note may reveal private information";

/**
 * Characters a reader can't see (designers' finding on #118, 2026-12-22): zero-width spaces and joiners, soft hyphens, direction and
 * variation marks, tags, blank fillers and stray control codes. Inside a word they used to count as spacing, so the word came apart and
 * a private title passed. (Tabs and line ends are spacing, and stay so.)
 */
const HIDDEN_CHARS = /[\p{Default_Ignorable_Code_Point}\p{Cf}\u200a\u0000\u0002-\u0008\u000e-\u001f\u007f-\u0084\u0086-\u009f]/gu;
/** Marks drawn over a letter that has no accented form (a strike-through, say) come off too: on these scripts only, since elsewhere they are vowels. */
const OVERLAID = /([\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}])\p{M}+/gu;
/** The same characters as a hand-written page spells them, and the Greek and Cyrillic letters drawn like Latin ones. */
const NAMED: Record<string, string> = {
  shy: "\u00ad", zwnj: "\u200c", zwj: "\u200d", lrm: "\u200e", rlm: "\u200f", NoBreak: "\u2060", hairsp: "\u200a", VeryThinSpace: "\u200a",
  ZeroWidthSpace: "\u200b", NegativeThinSpace: "\u200b", NegativeVeryThinSpace: "\u200b", NegativeMediumSpace: "\u200b", NegativeThickSpace: "\u200b",
  af: "\u2061", ApplyFunction: "\u2061", it: "\u2062", InvisibleTimes: "\u2062", ic: "\u2063", InvisibleComma: "\u2063",
  acy: "а", iecy: "е", ocy: "о", rcy: "р", scy: "с", ucy: "у", khcy: "х", iukcy: "і", jsercy: "ј", dscy: "ѕ",
  Acy: "А", Vcy: "В", IEcy: "Е", Kcy: "К", Mcy: "М", Ncy: "Н", Ocy: "О", Rcy: "Р", Scy: "С", Tcy: "Т", Ucy: "У", KHcy: "Х", Iukcy: "І", Jsercy: "Ј", DScy: "Ѕ",
  alpha: "α", iota: "ι", kappa: "κ", nu: "ν", omicron: "ο", rho: "ρ", upsilon: "υ", upsi: "υ",
  Alpha: "Α", Beta: "Β", Epsilon: "Ε", Zeta: "Ζ", Eta: "Η", Iota: "Ι", Kappa: "Κ", Mu: "Μ", Nu: "Ν", Omicron: "Ο", Rho: "Ρ", Tau: "Τ", Upsilon: "Υ", Chi: "Χ",
};
/** As a browser reads them: a number, or `&shy`, needs no semicolon after it; the other names do. */
const SPELLED = new RegExp(`&(?:#x0*([0-9a-f]{1,6});?|#0*(\\d{1,7});?|(shy);?|(${Object.keys(NAMED).join("|")});)`, "gi");
const spelledOut = (s: string) =>
  !s.includes("&") ? s : s.replace(SPELLED, (all, hex, dec, shy, name) => {
    if (shy) return NAMED.shy;
    if (name) return NAMED[name] ?? all; // names are case-sensitive in a page
    const n = hex ? parseInt(hex, 16) : Number(dec);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : all;
  });

/** Letters of other alphabets drawn as a Latin one is, by case (a Cyrillic capital Ve looks like B; the small one looks like nothing Latin). */
const LOOKALIKE = new Map(Object.entries({
  А: "A", В: "B", С: "C", Е: "E", Н: "H", І: "I", Ј: "J", К: "K", М: "M", О: "O", Р: "P", Ѕ: "S", Т: "T", Х: "X", У: "Y", Ԛ: "Q", Ԝ: "W", Ү: "Y", Ԍ: "G", Һ: "H",
  а: "a", с: "c", ԁ: "d", е: "e", һ: "h", і: "i", ј: "j", ӏ: "l", о: "o", р: "p", ԛ: "q", ѕ: "s", ѵ: "v", ԝ: "w", х: "x", у: "y", ү: "y",
  Α: "A", Β: "B", Ε: "E", Ζ: "Z", Η: "H", Ι: "I", Κ: "K", Μ: "M", Ν: "N", Ο: "O", Ρ: "P", Τ: "T", Υ: "Y", Χ: "X",
  α: "a", ι: "i", κ: "k", ν: "v", ο: "o", ρ: "p", υ: "u", ϲ: "c", ϳ: "j", ɑ: "a", ɡ: "g",
}));
const ALIKE = [...LOOKALIKE.keys()].join("");
const ANY_LOOKALIKE = new RegExp(`[${ALIKE}]`, "u");
/** A letter of those alphabets that looks like nothing Latin. */
const OWN_LETTER = new RegExp(`(?![${ALIKE}])[\\p{Script=Cyrillic}\\p{Script=Greek}]`, "u");
const LATIN = /\p{Script=Latin}/u;
const WORDS = /[\p{L}\p{M}\u0001]+/gu;
/**
 * Look-alike letters read as the Latin ones they pass for, word by word, whatever else the text holds: one genuine Russian or Greek word
 * must not switch this off for the rest (Chief's finding on #118, 2026-12-22). The hidden texts are read the same way, so a private title
 * in Cyrillic written with Latin letters is met too.
 */
const folded = (s: string) => (ANY_LOOKALIKE.test(s) ? s.replace(new RegExp(ANY_LOOKALIKE, "gu"), (c) => LOOKALIKE.get(c)!) : s);
/**
 * The same, but words of real Russian or Greek writing are left alone: for a title of one word, which such a word can be drawn exactly like
 * (том, "volume", in capitals is Tom). Real writing is a run of words with no Latin letter in any, two or more of them holding a letter
 * that looks like nothing Latin; one genuine word beside a look-alike is not enough.
 */
function foldedAlone(s: string): string {
  if (!ANY_LOOKALIKE.test(s)) return s;
  const out: string[] = [];
  let run: string[] = [], own = 0, done = 0;
  const flush = () => { const real = own >= 2; for (const x of run) out.push(real ? x : folded(x)); run = []; own = 0; };
  for (const m of s.matchAll(WORDS)) {
    run.push(s.slice(done, m.index)); // what stands between words holds no letters: folding leaves it as it is
    done = m.index + m[0].length;
    if (LATIN.test(m[0])) { flush(); out.push(folded(m[0])); continue; }
    if (OWN_LETTER.test(m[0])) own++;
    run.push(m[0]);
  }
  flush();
  return out.join("") + s.slice(done);
}

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}\u0001]+/gu, " ").trim();
/** Characters no reader sees are gone. */
const bare = (s: string) => s.replace(HIDDEN_CHARS, "").normalize("NFKC").replace(HIDDEN_CHARS, "").replace(OVERLAID, "$1").replaceAll("\u0001", "");
/** Characters no reader sees are spacing: how words come apart when one stands where a space would. */
const spaced = (s: string) => s.replace(HIDDEN_CHARS, " ").normalize("NFKC").replaceAll("\u0001", " ");
/** Characters no reader sees are kept as one mark, which may stand for nothing or for a space. */
const marked = (s: string) => s.replaceAll("\u0001", " ").replace(HIDDEN_CHARS, "\u0001").normalize("NFKC").replace(HIDDEN_CHARS, "\u0001").replace(OVERLAID, "$1");

/** Anything that can make a text read more than one way: an unseen character, a mark over a letter, a Greek or Cyrillic letter (or a sign that stands for one). */
const ODD = new RegExp(`[${HIDDEN_CHARS.source.slice(1, -1)}\\u0001\\p{M}\\p{Script=Cyrillic}\\p{Script=Greek}${ALIKE}\\u00b5\\u2100-\\u214f\\u{1d400}-\\u{1d7ff}]`, "gu");
/** A plain ASCII space or punctuation mark: it ends a word in every reading. */
const cut = (c: number) => c < 128 && c > 8 && !(c >= 14 && c < 32) && c !== 127 && !((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122));
/** The place `words` words before or after `i`, no further than `stop`. */
function wordsAway(s: string, i: number, step: 1 | -1, stop: number, words: number): number {
  let n = 0, word = false;
  for (; i !== stop; i += step) {
    const c = s.charCodeAt(step === 1 ? i : i - 1);
    if (!cut(c)) { word ||= c < 128 || /[\p{L}\p{N}]/u.test(s[step === 1 ? i : i - 1]); continue; }
    if (word && ++n > words) break;
    word = false;
  }
  return i;
}
/**
 * The parts of `s` that `known`, already looked at, doesn't hold: every place where the two part, with `words` words to each side, so that
 * whatever is left out stands in `known` letter for letter, with its neighbours. (A build reads every file of the site, one of them the
 * editor's own two megabytes, and reads each more than one way.) What can't be matched up is kept whole.
 */
function newParts(known: string, s: string, words: number): string[] {
  const spans: [number, number][] = [];
  let i = 0, j = 0, wide = 200; // `wide`: how many more times the whole of `known` may be searched
  while (i < s.length) {
    while (i < s.length && s.charCodeAt(i) === known.charCodeAt(j)) { i++; j++; }
    if (i >= s.length) break;
    const from = i, near = known.slice(j, j + 32768);
    let at = -1;
    for (; i < s.length; i += i < from + 4 ? 1 : 12) {
      const probe = s.slice(i, i + 24);
      const p = near.indexOf(probe);
      at = p >= 0 ? j + p : wide-- > 0 ? known.indexOf(probe) : -1;
      if (at >= 0) break;
    }
    i = Math.min(i, s.length);
    spans.push([from, i]);
    j = at < 0 ? known.length : at;
  }
  const parts: string[] = [];
  let a = -1, b = 0;
  for (const [x, y] of spans) {
    if (a >= 0 && x > b && wordsAway(s, b, 1, x, 2 * words) < x) { parts.push(s.slice(a, wordsAway(s, b, 1, s.length, words))); a = -1; }
    if (a < 0) a = wordsAway(s, x, -1, 0, words);
    b = y;
  }
  if (a >= 0) parts.push(s.slice(a, wordsAway(s, b, 1, s.length, words)));
  return parts;
}

/**
 * The parts of a text that can be read more than one way: `words` words to each side of every odd character, cut only at plain ASCII spacing
 * or punctuation, which ends a word in every reading. A match no longer than `words` that touches an odd character lies inside one of them,
 * so the rest is read once. (The build reads every file of the site; the editor's own is two megabytes with a few hundred such characters.)
 */
function oddParts(s: string, words: number): string[] {
  const walk = (at: number, step: 1 | -1, stop: number) => wordsAway(s, at, step, stop, words);
  const parts: string[] = [];
  let from = -1, end = 0;
  for (const m of s.matchAll(ODD)) {
    if (from < 0) from = walk(m.index, -1, 0);
    else {
      const reach = walk(end, 1, m.index); // no further than the next odd character, so a text full of them is still walked once
      if (reach < m.index) {
        parts.push(s.slice(from, reach));
        from = walk(m.index, -1, reach);
      }
    }
    end = m.index + m[0].length;
  }
  if (from >= 0) parts.push(s.slice(from, walk(end, 1, s.length)));
  return parts;
}

/** Lower case, letters and digits only, single spaces; characters no reader sees are gone. */
export const normal = (s: string) => plain(bare(s));
/** Every way the text may be read: unseen characters as nothing or as spacing, look-alike letters as they are or as the Latin ones. Ordinary text has one. */
export const readings = (raw: string): string[] => {
  const s = spelledOut(raw);
  const forms = new Set([bare(s), spaced(s)]);
  for (const x of [...forms]) forms.add(folded(x));
  return [...new Set([...forms].map(plain))].filter(Boolean);
};

/** Common English words: one of these alone, as a whole title, doesn't block a note (Shuck: "common single words don't block"). */
const COMMON = new Set(("a about above after again against all also am an and any are as at back be because been before being below between both " +
  "but by can could day did do does doing down during each early even every few first for from further good great had has have having he her here " +
  "hers herself him himself his house how i if in into is it its itself just last late life little long made make man many me men more most much " +
  "my myself new no nor not now of off old on once one only or other our ours ourselves out over own part people photo photograph picture place " +
  "same see she should small so some still street such take than that the their theirs them themselves then there these they this those through " +
  "time to too two under until up upon us very was way we well were what when where which while who whom why will with woman women work would " +
  "year years you your yours yourself yourselves untitled unknown family home group portrait view building church school town city road front " +
  "side left right top bottom inside outside letter card note page album box").split(" "));

/** A single-word title blocks when it is distinctive: not a common word, and four or more letters, or written with a capital or a digit. */
const distinctive = (w: string, raw: string) => !COMMON.has(w) && (w.length >= 4 || /\d/.test(w) || /\p{Lu}/u.test(raw));

export type HiddenText = { titles: string[]; texts: string[] };
export type NoteIndex = { titles: string[]; runs: Set<string>; hashes: Set<number>; chars: string };

const M = 1_000_000_007, B = 131, W = 40;
let BW = 1;
for (let i = 0; i < W - 1; i++) BW = (BW * B) % M;
/** Every 40-character window of `s`, as a rolling hash: `at(hash, start)` for each. */
function windows(s: string, at: (h: number, i: number) => boolean | void): boolean {
  if (s.length < W) return false;
  let h = 0;
  for (let i = 0; i < W; i++) h = (h * B + s.charCodeAt(i)) % M;
  if (at(h, 0)) return true;
  for (let i = W; i < s.length; i++) {
    h = ((h - ((s.charCodeAt(i - W) * BW) % M) + M) % M * B + s.charCodeAt(i)) % M;
    if (at(h, i - W + 1)) return true;
  }
  return false;
}

/** Built once from the hidden and sealed records' titles and texts; then `overlaps` checks a note (or a whole file) against it quickly. */
export function noteIndex(hidden: HiddenText): NoteIndex {
  const titles = [...new Set(hidden.titles.flatMap((raw) => readings(raw).filter((t) => t.includes(" ") || distinctive(t, raw))))];
  const all = [...hidden.titles, ...hidden.texts].flatMap(readings);
  const runs = new Set<string>();
  const hashes = new Set<number>();
  for (const t of all) {
    const w = t.split(" ");
    for (let i = 0; i + 8 <= w.length; i++) runs.add(w.slice(i, i + 8).join(" "));
    windows(t, (h) => void hashes.add(h));
  }
  // Joined with a separator no normalized text holds, so a hash that hits is confirmed within one record's text.
  return { titles, runs, hashes, chars: all.join("\u0000") };
}

export function overlaps(note: string, idx: NoteIndex): boolean {
  const s = spelledOut(note);
  if (overlapsAs(plain(spaced(s)), idx)) return true;
  // Every part is looked at, however many there are.
  const parts = oddParts(s, idx.titles.reduce((n, t) => Math.max(n, t.split(" ").length), W) + 1);
  const one = { ...idx, titles: idx.titles.filter((t) => !t.includes(" ")) };
  const more = { ...idx, titles: idx.titles.filter((t) => t.includes(" ")) };
  return parts.some((part) =>
    [bare(part), spaced(part)].some((x) => overlapsAs(plain(x), idx) || overlapsAs(plain(folded(x)), more) || titleIn(plain(foldedAlone(x)), one.titles)) ||
    ((m) => titleAcross(m, idx) || titleAcross(folded(m), more) || titleAcross(foldedAlone(m), one))(marked(part)));
}
const titleIn = (n: string, titles: string[]) => ((padded) => titles.some((t) => padded.includes(` ${t} `)))(` ${n} `);
function overlapsAs(n: string, idx: NoteIndex): boolean {
  if (titleIn(n, idx.titles)) return true;
  const w = n.split(" ");
  for (let i = 0; i + 8 <= w.length; i++) if (idx.runs.has(w.slice(i, i + 8).join(" "))) return true;
  return windows(n, (h, i) => idx.hashes.has(h) && idx.chars.includes(n.slice(i, i + W)));
}
/** A title in a text whose unseen characters stand for nothing in one place and for a space in another. */
function titleAcross(m: string, idx: NoteIndex): boolean {
  if (!m.includes("\u0001")) return false;
  const n = plain(m);
  const tight = n.replace(/[ \u0001]/g, "");
  return idx.titles.some((t) => tight.includes(t.replaceAll(" ", "")) && new RegExp(`(?:^|[ \u0001])${t.split(" ").map((w) => Array.from(w).join("\u0001*")).join("[ \u0001]+")}(?:$|[ \u0001])`, "u").test(n));
}

/** The texts of a record that count as its words for the gate: every string it holds except its id and the bookkeeping fields. */
export function recordTexts(r: Record<string, unknown>): string[] {
  const skip = new Set(["id", "kind", "subtype", "visibility", "status", "held", "media", "source", "notes", "note_override", "found_in", "follows"]);
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  for (const [k, v] of Object.entries(r)) if (!skip.has(k) && k !== "title") walk(v);
  return out;
}

/** A short fingerprint of a record's notes: an override holds for exactly these notes, so any edit voids it. Not a secret, and it quotes nothing. */
export function notesPrint(notes: unknown): string {
  return printOf(Array.isArray(notes) ? notes.map((n) => [String((n as { date?: unknown })?.date ?? ""), String((n as { note?: unknown })?.note ?? "")]) : []);
}
function printOf(v: unknown): string {
  const s = JSON.stringify(v);
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return `${s.length.toString(16)}-${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

/** The kinds of row whose free text is gated, and which of their fields that is (Andrew, 2026-12-21: gated the same way as notes). */
export type Gated = "record" | "question" | "evidence" | "bothstand";
export const QUESTION_FIELDS = ["title", "what_we_know", "what_we_dont", "what_might_answer_it", "evidence_needed"] as const;
export function freeText(kind: Gated, row: Record<string, unknown>): string[] {
  const notesOf = (v: unknown) => (Array.isArray(v) ? v.map((n) => (n as { note?: unknown })?.note).filter((x): x is string => typeof x === "string") : []);
  if (kind === "record") return notesOf(row.notes);
  // A Both Stand entry's history notes, and its settling note, which is published with it.
  if (kind === "bothstand") return [...notesOf(row.history), ...(typeof row.settled_note === "string" ? [row.settled_note] : [])];
  if (kind === "evidence") return typeof row.note === "string" ? [row.note] : [];
  return QUESTION_FIELDS.map((k) => row[k]).filter((x): x is string => typeof x === "string");
}
/** The fingerprint an override is made for: exactly this free text, so any edit voids it. A record's is its notes' (dates and words). */
export const rowPrint = (kind: Gated, row: Record<string, unknown>): string => (kind === "record" ? notesPrint(row.notes) : printOf(freeText(kind, row)));
/** Does any of this row's free text overlap (the override aside)? */
export const rowOverlaps = (kind: Gated, row: Record<string, unknown>, idx: NoteIndex): boolean => freeText(kind, row).some((t) => overlaps(t, idx));
/** Cleared for everyone who may see the row: nothing overlaps, or the owner overrode for exactly this free text. */
export function rowCleared(kind: Gated, row: Record<string, unknown>, idx: NoteIndex): boolean {
  if (!rowOverlaps(kind, row, idx)) return true;
  const o = row.note_override as { notes?: unknown } | undefined;
  return !!o && typeof o === "object" && o.notes === rowPrint(kind, row);
}
/**
 * Cleared for a reader the gate can't fully judge for: a session (or a copy it asks for) without the vault's key while a vault exists, so
 * the sealed words (photographs' words, face names, the private register) are out of reach (Andrew, 2026-12-21: fail closed). Only a row
 * with no free text passes, or one the owner overrode for exactly this free text. `keyless` false is `rowCleared`.
 */
export function clearedFor(kind: Gated, row: Record<string, unknown>, idx: () => NoteIndex, keyless: boolean): boolean {
  if (!keyless) return rowCleared(kind, row, idx());
  if (!freeText(kind, row).length) return true;
  const o = row.note_override as { notes?: unknown } | undefined;
  return !!o && typeof o === "object" && o.notes === rowPrint(kind, row);
}
/** Is this record's note cleared for everyone who may see the record: no note overlaps, or the owner overrode for exactly these notes. */
export const notesCleared = (r: Record<string, unknown>, idx: NoteIndex): boolean => rowCleared("record", r, idx);

/** What a visitor may not see: marked private, or unverified with no visibility of its own (as the published site rules it). */
export const visitorHidden = (r: Record<string, unknown>) => r.visibility === "private" || (r.visibility === undefined && r.status !== "verified" && r.status !== "not-held");
/** A Both Stand entry visitors never see: not released, or with a side sealed. Its words count as hidden. */
export const hiddenEntry = (b: Record<string, unknown>) =>
  b.released !== true || (Array.isArray(b.sealed_sides) && b.sealed_sides.length > 0) || [b.claim_a, b.claim_b].some((c) => String((c as { span?: unknown } | undefined)?.span ?? "").startsWith("sealed:"));

/**
 * Everything the gate checks free text against, from what is committed: the hidden records' titles and words, every record's private
 * values (its `private` key and the pack's private fields, by name), and the unpublished Both Stand entries' titles and words. `also`
 * adds records to treat as hidden. Sealed words (in private/) are added by whoever holds the key.
 */
export function committedHidden(records: Record<string, unknown>[], opts: { bothStand?: Record<string, unknown>[]; secret?: Set<string>; also?: Set<string> } = {}): HiddenText {
  const rows = records.filter((r) => visitorHidden(r) || !!opts.also?.has(String(r.id)));
  const entries = (opts.bothStand ?? []).filter(hiddenEntry);
  const secretOf = (r: Record<string, unknown>) => [r.private, ...Object.entries((r.fields as Record<string, unknown> | undefined) ?? {}).filter(([k]) => opts.secret?.has(k)).map(([, v]) => v)];
  return {
    titles: [...rows, ...entries].map((r) => String(r.title ?? "")),
    texts: [...rows.flatMap(recordTexts), ...records.flatMap((r) => recordTexts({ x: secretOf(r) })), ...entries.flatMap((b) => recordTexts({ ...b, claim_a: undefined, claim_b: undefined, history: undefined }).concat(freeText("bothstand", b)))],
  };
}
/** Two lists of hidden text as one. */
export const joinHidden = (...h: HiddenText[]): HiddenText => ({ titles: h.flatMap((x) => x.titles), texts: h.flatMap((x) => x.texts) });

/** A hand-written text file bigger than this isn't read: it is refused by name, never passed over. */
export const SCAN_LIMIT = 8 << 20;
/** Photographs, sound, film, fonts, PDFs and packed files, by name, and how each kind begins. A file is one only if both say so. */
const MEDIA_NAME = /\.(?:jpe?g|png|gif|webp|avif|hei[cf]|bmp|tiff?|ico|mp[34]|m4[av]|mov|dng|cr[23]|nef|arw|psd|3gp|webm|mkv|avi|og[agv]|opus|flac|aac|wav|woff2?|ttf|otf|ttc|pdf|zip|gz|tgz|docx|xlsx|pptx|epub|odt|ods|wasm|glb)$/i;
const MEDIA_START = /^(?:\xff\xd8\xff|\x89PNG|GIF8|RIFF|BM|II\*\0|MM\0\*|\0\0\x01\0|[^]{4}(?:ftyp|moov|mdat|wide|free|skip)|\x1a\x45\xdf\xa3|OggS|ID3|\xff[\xe0-\xff]|fLaC|8BPS|wOFF|wOF2|\0\x01\0\0|true|OTTO|ttcf|%PDF|PK\x03\x04|\x1f\x8b|\0asm|glTF)/;
const isMedia = (name: string, start: Uint8Array) => MEDIA_NAME.test(name) && MEDIA_START.test(Array.from(start.subarray(0, 12), (c) => String.fromCharCode(c)).join(""));

/**
 * The texts a file may be read as. Plain UTF-8 is one. A file with a zero byte, a UTF-16 mark at its start, or bytes that aren't UTF-8 is
 * read as UTF-16 both ways round and as Western text too; so is one that names its own encoding, in that. A zero byte alone never makes a
 * file "not text" (a browser passes over one in a page).
 */
export function textsOf(b: Uint8Array): string[] {
  const as = (label: string, bytes = b) => { try { return [new TextDecoder(label).decode(bytes)]; } catch { return []; } };
  let odd = b.includes(0);
  if (!odd) try { new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { odd = true; }
  const out = as("utf-8");
  const named = /(?:charset|encoding)\s*=\s*["']?\s*([\w:.-]{2,40})/i.exec(out[0]?.slice(0, 4096) ?? "")?.[1]?.toLowerCase();
  if (named && !/^utf-?8$/.test(named)) out.push(...as(named));
  if (odd) {
    const swapped = new Uint8Array(b.subarray(0, b.length & ~1)); // a copy: a Buffer's own slice would change the file's bytes
    for (let i = 0; i < swapped.length; i += 2) { const x = swapped[i]; swapped[i] = swapped[i + 1]; swapped[i + 1] = x; }
    out.push(...as("utf-16le"), ...as("utf-16le", swapped), ...as("windows-1252"));
  }
  return [...new Set(out)];
}

/** What a JSON file says once it is read as JSON, where "\\u0051" is a Q: every name and every string in it. Nothing if it isn't JSON. */
function jsonWords(name: string, text: string): string[] {
  if (!/\.(?:json|geojson|jsonld|webmanifest)$/i.test(name)) return [];
  const out: string[] = [];
  const walk = (x: unknown): void => {
    if (typeof x === "string" || typeof x === "number") out.push(String(x));
    else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") for (const [k, y] of Object.entries(x)) { out.push(k); walk(y); }
  };
  try { walk(JSON.parse(text)); } catch { return []; }
  return out.length ? [out.join("\n")] : [];
}

/**
 * Hand-written files as a browser shows them (MW-OVS-041). Read as typed, a private title came apart at a tag inside a word (Quill<b></b>feather),
 * at a letter or a space spelled by name (L&eacute;a, The&nbsp;Mill), in a link's address (The%20Mill), or stood written backwards; and the
 * page showed it whole. So a file is also read as it is shown. It reads a page;
 * it doesn't run one.
 */
/** Every name HTML has for a letter, a digit or a character no reader sees; the letters of the mathematical alphabets are read by rule. */
const LETTERS = new Map((
  "AElig Æ Aacute Á Abreve Ă Acirc Â Acy А Agrave À Alpha Α Amacr Ā Aogon Ą ApplyFunction \u2061 Aring Å Atilde Ã Auml Ä Bcy Б Bernoullis ℬ Beta Β Breve \u02d8 CHcy Ч Cacute Ć " +
  "CapitalDifferentialD ⅅ Cayleys ℭ Ccaron Č Ccedil Ç Ccirc Ĉ Cdot Ċ Cedilla \u00b8 Chi Χ DD ⅅ DJcy Ђ DScy Ѕ DZcy Џ Dcaron Ď Dcy Д Delta Δ DiacriticalAcute \u00b4 DiacriticalDot \u02d9 " +
  "DiacriticalDoubleAcute \u02dd DiacriticalTilde \u02dc DifferentialD ⅆ Dot \u00a8 DotDot \u20dc DoubleDot \u00a8 DownBreve \u0311 Dstrok Đ ENG Ŋ ETH Ð Eacute É Ecaron Ě Ecirc Ê Ecy Э Edot Ė " +
  "Egrave È Emacr Ē Eogon Ę Epsilon Ε Eta Η Euml Ë ExponentialE ⅇ Fcy Ф Fouriertrf ℱ GJcy Ѓ Gamma Γ Gammad Ϝ Gbreve Ğ Gcedil Ģ Gcirc Ĝ Gcy Г Gdot Ġ HARDcy Ъ Hacek ˇ Hcirc Ĥ HilbertSpace ℋ " +
  "Hstrok Ħ IEcy Е IJlig Ĳ IOcy Ё Iacute Í Icirc Î Icy И Idot İ Igrave Ì Im ℑ Imacr Ī ImaginaryI ⅈ InvisibleComma \u2063 InvisibleTimes \u2062 Iogon Į Iota Ι Itilde Ĩ Iukcy І Iuml Ï Jcirc Ĵ " +
  "Jcy Й Jsercy Ј Jukcy Є KHcy Х KJcy Ќ Kappa Κ Kcedil Ķ Kcy К LJcy Љ Lacute Ĺ Lambda Λ Laplacetrf ℒ Lcaron Ľ Lcedil Ļ Lcy Л Lmidot Ŀ Lstrok Ł Mcy М Mellintrf ℳ Mu Μ NJcy Њ Nacute Ń Ncaron Ň " +
  "Ncedil Ņ Ncy Н NegativeMediumSpace \u200b NegativeThickSpace \u200b NegativeThinSpace \u200b NegativeVeryThinSpace \u200b NoBreak \u2060 Ntilde Ñ Nu Ν OElig Œ Oacute Ó Ocirc Ô Ocy О Odblac Ő " +
  "Ograve Ò Omacr Ō Omega Ω Omicron Ο Oslash Ø Otilde Õ Ouml Ö OverBar \u203e Pcy П Phi Φ Pi Π Poincareplane ℌ Psi Ψ Racute Ŕ Rcaron Ř Rcedil Ŗ Rcy Р Re ℜ Rho Ρ SHCHcy Щ SHcy Ш SOFTcy Ь " +
  "Sacute Ś Scaron Š Scedil Ş Scirc Ŝ Scy С Sigma Σ THORN Þ TRADE \u2122 TSHcy Ћ TScy Ц Tau Τ Tcaron Ť Tcedil Ţ Tcy Т Theta Θ TripleDot \u20db Tstrok Ŧ Uacute Ú Ubrcy Ў Ubreve Ŭ Ucirc Û Ucy У " +
  "Udblac Ű Ugrave Ù Umacr Ū Uogon Ų Upsi ϒ Upsilon Υ Uring Ů Utilde Ũ Uuml Ü Vcy В VeryThinSpace \u200a Wcirc Ŵ Xi Ξ YAcy Я YIcy Ї YUcy Ю Yacute Ý Ycirc Ŷ Ycy Ы Yuml Ÿ ZHcy Ж Zacute Ź Zcaron Ž " +
  "Zcy З Zdot Ż ZeroWidthSpace \u200b Zeta Ζ aacute á abreve ă acirc â acute \u00b4 acy а aelig æ af \u2061 agrave à alefsym ℵ aleph ℵ alpha α amacr ā angst Å aogon ą aring å atilde ã auml ä " +
  "bcy б bernou ℬ beta β beth ℶ breve \u02d8 cacute ć caron ˇ ccaron č ccedil ç ccirc ĉ cdot ċ cedil \u00b8 chcy ч chi χ circ ˆ circledS \u24c8 complexes ℂ daleth ℸ dblac \u02dd dcaron ď dcy д " +
  "dd ⅆ delta δ die \u00a8 digamma ϝ djcy ђ dot \u02d9 dscy ѕ dstrok đ dzcy џ eacute é ecaron ě ecirc ê ecy э edot ė ee ⅇ egrave è ell ℓ emacr ē eng ŋ eogon ę epsi ε epsilon ε epsiv ϵ eta η " +
  "eth ð euml ë expectation ℰ exponentiale ⅇ fcy ф ffilig ﬃ fflig ﬀ ffllig ﬄ filig ﬁ fjlig fj fllig ﬂ fnof ƒ frac12 ½ frac13 ⅓ frac14 ¼ frac15 ⅕ frac16 ⅙ frac18 ⅛ frac23 ⅔ frac25 ⅖ frac34 ¾ " +
  "frac35 ⅗ frac38 ⅜ frac45 ⅘ frac56 ⅚ frac58 ⅝ frac78 ⅞ gacute ǵ gamma γ gammad ϝ gbreve ğ gcirc ĝ gcy г gdot ġ gimel ℷ gjcy ѓ hairsp \u200a half ½ hamilt ℋ hardcy ъ hbar ℏ hcirc ĥ hslash ℏ " +
  "hstrok ħ iacute í ic \u2063 icirc î icy и iecy е igrave ì ii ⅈ ijlig ĳ imacr ī image ℑ imagline ℐ imagpart ℑ imath ı imped Ƶ incare \u2105 inodot ı integers ℤ iocy ё iogon į iota ι it \u2062 " +
  "itilde ĩ iukcy і iuml ï jcirc ĵ jcy й jmath ȷ jsercy ј jukcy є kappa κ kappav ϰ kcedil ķ kcy к kgreen ĸ khcy х kjcy ќ lacute ĺ lagran ℒ lambda λ lcaron ľ lcedil ļ lcy л ljcy љ lmidot ŀ " +
  "lrm \u200e lstrok ł macr \u00af mcy м micro µ mu μ nacute ń napos ŉ naturals ℕ ncaron ň ncedil ņ ncy н njcy њ nrarrw \u219d\u0338 ntilde ñ nu ν numero \u2116 oS \u24c8 oacute ó ocirc ô ocy о " +
  "odblac ő oelig œ ogon \u02db ograve ò ohm Ω oline \u203e omacr ō omega ω omicron ο order ℴ orderof ℴ ordf ª ordm º oslash ø otilde õ ouml ö pcy п phi φ phiv ϕ phmmat ℳ pi π piv ϖ planck ℏ " +
  "planckh ℎ plankv ℏ primes ℙ psi ψ quaternions ℍ racute ŕ rationals ℚ rcaron ř rcedil ŗ rcy р real ℜ realine ℛ realpart ℜ reals ℝ rho ρ rhov ϱ ring \u02da rlm \u200f sacute ś scaron š " +
  "scedil ş scirc ŝ scy с shchcy щ shcy ш shy \u00ad sigma σ sigmaf ς sigmav ς softcy ь straightepsilon ϵ straightphi ϕ strns \u00af sup1 ¹ sup2 ² sup3 ³ szlig ß tau τ tcaron ť tcedil ţ tcy т " +
  "tdot \u20db theta θ thetasym ϑ thetav ϑ thorn þ tilde \u02dc trade \u2122 tscy ц tshcy ћ tstrok ŧ uacute ú ubrcy ў ubreve ŭ ucirc û ucy у udblac ű ugrave ù umacr ū uml \u00a8 uogon ų upsi υ " +
  "upsih ϒ upsilon υ uring ů utilde ũ uuml ü varepsilon ϵ varkappa ϰ varphi ϕ varpi ϖ varrho ϱ varsigma ς vartheta ϑ vcy в wcirc ŵ xi ξ yacute ý yacy я ycirc ŷ ycy ы yicy ї yucy ю yuml ÿ " +
  "zacute ź zcaron ž zcy з zdot ż zeetrf ℨ zeta ζ zhcy ж zwj \u200d zwnj \u200c "
).trim().split(" ").reduce<[string, string][]>((all, x, i) => (i % 2 ? all[all.length - 1][1] = x : all.push([x, ""]), all), []));
/** The names a browser reads without a semicolon too. */
const LOOSE = "AElig AMP Aacute Acirc Agrave Aring Atilde Auml COPY Ccedil ETH Eacute Ecirc Egrave Euml GT Iacute Icirc Igrave Iuml LT Ntilde Oacute Ocirc Ograve Oslash Otilde Ouml QUOT REG THORN Uacute Ucirc Ugrave Uuml Yacute aacute acirc acute aelig agrave amp aring atilde auml brvbar ccedil cedil cent copy curren deg divide eacute ecirc egrave eth euml frac12 frac14 frac34 gt iacute icirc iexcl igrave iquest iuml laquo lt macr micro middot nbsp not ntilde oacute ocirc ograve ordf ordm oslash otilde ouml para plusmn pound quot raquo reg sect shy sup1 sup2 sup3 szlig thorn times uacute ucirc ugrave uml uuml yacute yen yuml".split(" ").sort((a, b) => b.length - a.length).join("|");
const BY_NAME = new RegExp(`&(?:([A-Za-z][A-Za-z0-9]{1,31});|(${LOOSE}))`, "g");
const SIGNS: Record<string, string> = { amp: "&", AMP: "&", lt: "<", LT: "<", gt: ">", GT: ">", quot: '"', QUOT: '"', apos: "'", num: "#", percnt: "%", bsol: "\\", lpar: "(", colon: ":", comma: ",", semi: ";", sol: "/", equals: "=" };
/** As a browser reads every spelled character. A name for a sign, or for nothing, is spacing, as signs are. */
const shownAs = (s: string) =>
  !s.includes("&") ? s : s.replace(/&#(?:x0*([89][0-9a-f])|0*(1[2-5]\d));?(?![0-9a-f])/gi, (all, hex, dec) => {
    const n = hex ? parseInt(hex, 16) : Number(dec);
    return n < 128 || n > 159 ? all : new TextDecoder("windows-1252").decode(Uint8Array.of(n)); // &#146; is an apostrophe, by an old habit every browser keeps
  }).replace(BY_NAME, (_, full, loose) => {
    const name = (full ?? loose) as string;
    return LETTERS.get(name) ?? SIGNS[name] ?? (/^[A-Za-z](?:opf|scr|fr)$/.test(name) ? name[0] : " ");
  }).replace(SPELLED, spelledOut);

/** Tags that start a line or a cell of their own. Every other tag, one of the page's own making too, leaves the letters round it together. */
const APART = new Set("address article aside blockquote body br button caption center dd details dialog dir div dl dt fieldset figcaption figure footer form frame frameset h1 h2 h3 h4 h5 h6 head header hr html iframe img input legend li main menu nav object ol optgroup option p pre search section select summary table tbody td textarea tfoot th thead title tr ul video".split(" "));
/** A page without its tags and comments. `mark` stands where a tag was that shows nothing; a tag that starts a line is a space. */
function untagged(s: string, mark: string, depth = 0): string {
  const out: string[] = [], inside: string[] = [];
  let i = 0, bang = 0, unclosed = false; // each looks to the end of the file once at most, however many tags it has
  for (;;) {
    const at = s.indexOf("<", i);
    if (at < 0) { out.push(s.slice(i)); break; }
    out.push(s.slice(i, at));
    const next = s[at + 1] ?? "";
    if (s.startsWith("<!--", at)) {
      const m = /^<!--(?:-?>)/.exec(s.slice(at, at + 6));
      if (bang >= 0 && bang < at + 4) bang = s.indexOf("--!>", at + 4);
      const a = s.indexOf("-->", at + 4), b = bang;
      const end = m ? at + m[0].length : a < 0 && b < 0 ? s.length : b >= 0 && (a < 0 || b < a) ? b + 4 : a + 3;
      i = end; out.push(mark); continue;
    }
    if (s.startsWith("<![CDATA[", at)) { i = at + 9; out.push(mark); continue; }
    if (!/[A-Za-z/!?]/.test(next)) { out.push("<"); i = at + 1; continue; }
    // To the tag's own end, by HTML's rules: a ">" in a quoted value isn't it, and a quote opens a value only straight after a name and "=".
    let j = at + 1, quote = "", state = /^<\/?[A-Za-z]/.test(s.slice(at, at + 3)) ? 1 : 5; // 0 before a name, 1 in it, 2 after it, 3 before a value, 4 in one, 5 not a tag: ends at the first ">"
    let own = true; // still in the tag's own name, where "=" is a letter like any other
    for (; j < s.length; j++) {
      const c = s[j], gap = c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f";
      if (quote) { if (c === quote) { quote = ""; state = 0; } continue; }
      if (c === ">") break;
      if (state === 5 || (own && j === at + 1)) continue;
      if (own) { if (gap || c === "/") { own = false; state = 0; } continue; }
      if (state === 3) { if (!gap) { if ((c === '"' || c === "'") && !unclosed) quote = c; state = 4; } }
      else if (state === 4) { if (gap) state = 0; }
      else if (c === "/") state = 0;
      else if (gap) state = state === 1 ? 2 : state;
      else state = c === "=" && state ? 3 : 1;
    }
    if (j >= s.length && quote) { unclosed = true; j = s.indexOf(">", at); if (j < 0) j = s.length; } // a quote never closed: the tag ends at the first ">", so nothing after it is lost
    const tag = s.slice(at, j + 1), name = /^<\/?([A-Za-z][^\s/>]*)/.exec(tag)?.[1].toLowerCase() ?? "";
    i = j + 1;
    if (name === "bdo") out.push(tag[1] === "/" ? "\u202c" : /dir\s*=\s*["']?\s*rtl/i.test(shownAs(tag)) ? "\u202e" : "\u202d");
    else out.push(APART.has(name) ? " " : mark);
    if (tag[1] !== "/" && /^(?:script|style|template|noscript|title|textarea|xmp|iframe|noembed|noframes)$/.test(name)) { // what looks like a tag or a comment in one of these ends with it; read after the rest
      const close = new RegExp(`</${name}(?=[\\s/>])`, "gi");
      close.lastIndex = i;
      const end = close.exec(s)?.index ?? s.length;
      inside.push(s.slice(i, end)); i = end;
    }
  }
  return out.join("") + inside.map((x) => `\n${depth < 3 ? untagged(x, mark, depth + 1) : x}`).join("");
}
const backwards = (s: string) => Array.from(s).reverse().join("");
/** What a direction mark turns round, turned back. */
const turned = (s: string) => (/[\u202e]/.test(s) ? s.replace(/\u202e([^\u202c\n]*)/g, (_, x: string) => backwards(x)) : s);
const letter = (hex: string) => { const n = parseInt(hex, 16); return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : " "; };
const percent = (s: string) => s.replace(/(?:%[0-9a-f]{2})+/gi, (x) => new TextDecoder().decode(Uint8Array.from(x.slice(1).split("%"), (h) => parseInt(h, 16))));

/** Every other way a hand-written file's text may be shown, or read by whoever follows its links. */
export function shownTexts(text: string, depth = 0): string[] {
  const out = new Set<string>();
  const add = (s: string) => { if (s !== text) out.add(s); };
  const seen = shownAs(text);
  add(seen);
  if (text.includes("<")) {
    const line = untagged(text, ""), marks = untagged(text, "\u200b");
    add(turned(shownAs(line)));
    add(shownAs(marks));
  } else add(turned(seen));
  if (/bidi-override|\u202e/i.test(seen) || /<bdo\b/i.test(text)) add(backwards(shownAs(untagged(text, ""))));
  if (/%[0-9a-f]{2}/i.test(seen)) add(percent(seen));
  if (seen.includes("\\")) {
    add(seen.replace(/\\(?:u\{([0-9a-f]{1,6})\}|u([0-9a-f]{4})|x([0-9a-f]{2}))/gi, (_, a, b, c) => letter(a ?? b ?? c))); // as a script reads it
    add(seen.replace(/\\([0-9a-f]{1,6})(?:\r\n|\s)?/gi, (_, a) => letter(a))); // as a style does
  }
  if (depth < 3) {
    // A page inside the page: written out in an attribute, or packed into an address.
    const within: string[] = [];
    for (const m of text.matchAll(/\bsrcdoc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) within.push(shownAs(m[1] ?? m[2] ?? m[3]));
    for (const m of seen.matchAll(/\bdata:([^,"'<>\s]{0,200}),([^"'<>\s)]*)/gi)) {
      if (/^(?:image\/(?!svg)|font\/|audio\/|video\/|application\/(?:font|octet-stream|wasm|pdf|zip))/i.test(m[1])) continue; // pictures, fonts and sound: passed over, as such files are
      if (!/;\s*base64\s*$/i.test(m[1])) { within.push(percent(m[2])); continue; }
      try { within.push(...textsOf(Uint8Array.from(atob(percent(m[2]).replace(/[^A-Za-z0-9+/]/g, "")), (c) => c.charCodeAt(0)))); } catch { /* not base64: nothing a browser would show */ }
    }
    for (const w of within) { out.add(w); for (const x of shownTexts(w, depth + 1)) out.add(x); }
  }
  return [...out];
}

/** Does any other reading of a file's text overlap, where it differs from the text itself (which the caller looks at)? */
function shownAnyWay(text: string, idx: NoteIndex): boolean {
  const known = spelledOut(text), words = 2 * idx.titles.reduce((n, t) => Math.max(n, t.split(" ").length), W);
  return shownTexts(text).some((x) => newParts(known, spelledOut(x), words).some((part) => overlaps(part, idx)));
}

/**
 * The gate over one hand-written file: "clean", "mentions" something hidden, or "unchecked" (text, or a file that can't be told from text,
 * too big to read: whoever asks must refuse it by name). `read(n)` gives its first n bytes, or all of it. A photograph, a film, a font or
 * a packed file is passed over, as before: its words aren't in reach of this gate.
 */
export function scanFile(name: string, size: number, read: (n?: number) => Uint8Array, idx: NoteIndex): "clean" | "mentions" | "unchecked" {
  const start = read(8192);
  if (isMedia(name, start) && (size > SCAN_LIMIT || start.includes(0))) return "clean";
  if (size > SCAN_LIMIT) return "unchecked";
  return textsOf(read()).flatMap((t) => [t, ...jsonWords(name, t)]).some((t) => overlaps(t, idx) || shownAnyWay(t, idx)) ? "mentions" : "clean";
}
/** What to say of files too big to check. */
export const tooBig = (names: string[]) => `${names.join(", ")} ${names.length === 1 ? "is" : "are"} over 8 MB, too big to check for something kept private`;
