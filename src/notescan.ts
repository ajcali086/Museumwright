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

/** Lower case, letters and digits only, single spaces. */
export const normal = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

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
  const titles = [...new Set(hidden.titles.flatMap((raw) => { const t = normal(raw); return t && (t.includes(" ") || distinctive(t, raw)) ? [t] : []; }))];
  const all = [...hidden.titles, ...hidden.texts].map(normal).filter(Boolean);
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
  const n = normal(note);
  if (!n) return false;
  const padded = ` ${n} `;
  if (idx.titles.some((t) => padded.includes(` ${t} `))) return true;
  const w = n.split(" ");
  for (let i = 0; i + 8 <= w.length; i++) if (idx.runs.has(w.slice(i, i + 8).join(" "))) return true;
  return windows(n, (h, i) => idx.hashes.has(h) && idx.chars.includes(n.slice(i, i + W)));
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

/** A hand-written file to scan: text, under 8 MB. Binary files (a photograph, a font) aren't text and aren't scanned. */
export const textToScan = (b: Uint8Array): string | undefined => (b.length > 8 << 20 || b.subarray(0, 8192).includes(0) ? undefined : new TextDecoder().decode(b));
