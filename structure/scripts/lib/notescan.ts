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
/**
 * The parts of a text that can be read more than one way: `words` words to each side of every odd character, cut only at plain ASCII spacing
 * or punctuation, which ends a word in every reading. A match no longer than `words` that touches an odd character lies inside one of them,
 * so the rest is read once. (The build reads every file of the site; the editor's own is two megabytes with a few hundred such characters.)
 */
function oddParts(s: string, words: number): string[] {
  const cut = (c: number) => c < 128 && c > 8 && !(c >= 14 && c < 32) && c !== 127 && !((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122));
  const walk = (i: number, step: 1 | -1, stop: number) => {
    let n = 0, word = false;
    for (; i !== stop; i += step) {
      const c = s.charCodeAt(step === 1 ? i : i - 1);
      if (!cut(c)) { word ||= c < 128 || /[\p{L}\p{N}]/u.test(s[step === 1 ? i : i - 1]); continue; }
      if (word && ++n > words) break;
      word = false;
    }
    return i;
  };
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
 * The gate over one hand-written file: "clean", "mentions" something hidden, or "unchecked" (text, or a file that can't be told from text,
 * too big to read: whoever asks must refuse it by name). `read(n)` gives its first n bytes, or all of it. A photograph, a film, a font or
 * a packed file is passed over, as before: its words aren't in reach of this gate.
 */
export function scanFile(name: string, size: number, read: (n?: number) => Uint8Array, idx: NoteIndex): "clean" | "mentions" | "unchecked" {
  const start = read(8192);
  if (isMedia(name, start) && (size > SCAN_LIMIT || start.includes(0))) return "clean";
  if (size > SCAN_LIMIT) return "unchecked";
  return textsOf(read()).some((t) => overlaps(t, idx) || jsonWords(name, t).some((j) => overlaps(j, idx))) ? "mentions" : "clean";
}
/** What to say of files too big to check. */
export const tooBig = (names: string[]) => `${names.join(", ")} ${names.length === 1 ? "is" : "are"} over 8 MB, too big to check for something kept private`;
