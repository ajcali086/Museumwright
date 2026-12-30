/**
 * The notes gate beyond the desk (Andrew's scope ruling, 2026-12-21 17:23 PT): free text is checked against sealed words too wherever the
 * key is held, so a hand edit made outside the desk is caught before anything reaches the host. The rule itself is `notescan.ts`.
 *
 * Sealed words, for whoever holds the key: the words read off every item's photographs (OCR), the names of the people in photographs
 * (face matches), the places things are kept, the sealed Both Stand entries (face readings among them), and the private register's values. Names and register
 * values count as titles (a distinctive one blocks alone); the rest as text (8 words, 40 characters).
 */
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { readState } from "./faces.ts";
import { STRUCTURE } from "./init.ts";
import { committedHidden, everyday, hiddenEntry, joinHidden, noteIndex, heldBack, overlaps, recordCleared, rowCleared, wordsCleared, scanFile, SCAN_LIMIT, visitorHidden, recordTexts, type HiddenText, type NoteIndex } from "./notescan.ts";
import { readOcr } from "./ocrstore.ts";
import { packFor } from "./pack.ts";
import { checkPublic, sayRefused } from "./publicfiles.ts";
import { sealedEntryIds } from "./serve/sealedpairs.ts";
import { readLocations, readMedia, readRegister, readVault, registerIds, sealedHere } from "./vault.ts";

const NONE: HiddenText = { titles: [], texts: [] };
/**
 * What must be checked against can't be read, so nothing can be cleared (Andrew, 2026-12-29: a damaged private file stops all publishing until it
 * is restored from a backup). `files` is for the owner alone: it names private items.
 */
export class Unreadable extends Error {
  files: string[];
  constructor(files: string[]) {
    const n = files.length;
    super(`${n === 1 ? "Something the museum keeps" : `${n} things the museum keeps`} can't be read, so what would be published can't be checked against ${n === 1 ? "it" : "them"}, and nothing is published: ${files.slice(0, 12).join(", ")}${n > 12 ? `, and ${n - 12} more` : ""}. Restore ${n === 1 ? "it" : "them"} from a backup.`);
    this.files = files;
  }
}
/** The same, for anyone but the owner: it says nothing of what is kept. */
export const UNREADABLE = "This museum can't be checked just now, so nothing is given out. Ask the owner to look at it.";
const folder = (dir: string, rel: string): Record<string, unknown>[] => {
  const d = join(dir, rel);
  if (!existsSync(d)) return [];
  return readdirSync(d).filter((f) => f.endsWith(".json")).sort().map((f) => {
    try {
      const x: unknown = JSON.parse(readFileSync(join(d, f), "utf8"));
      if (x && typeof x === "object" && !Array.isArray(x)) return x as Record<string, unknown>;
    } catch { /* below */ }
    throw new Unreadable([`${rel}/${f}`]);
  });
};
/** A file the museum may do without; one that is there and can't be read is another matter. */
const json = <T>(dir: string, rel: string, fallback: T): T => {
  let text: string;
  try { text = readFileSync(join(dir, rel), "utf8"); } catch (e) { if ((e as NodeJS.ErrnoException).code === "ENOENT") return fallback; throw new Unreadable([rel]); }
  try { return JSON.parse(text) as T; } catch { throw new Unreadable([rel]); }
};

/** Words in the name of a shop or an auction, which are nobody's name. */
const TRADE = new Set("topps rookie rookies gem proof fleer donruss panini comics vintage pawn thrift flea auction auctions auctioneers house shop store cards card collectibles collectables sports memorabilia antiques antique gallery galleries company co inc llc ltd brothers bros sons estate estates sale sales show fair market dealer dealers private seller buyer owner previous unknown online coins books trading exchange museum society club bank trust the and of at in".split(" "));
/** The names visitors already know: the people and places anchored to a shown record, who a shown item is of, and the museum's own. One of these in a note says nothing of who sold what. */
function knownNames(dir: string): Set<string> {
  const out = new Set<string>();
  const add = (v: unknown) => { if (typeof v === "string") for (const w of v.toLowerCase().match(/\p{L}+/gu) ?? []) out.add(w); };
  const shown = new Set<string>();
  for (const r of folder(dir, "src/model/records")) if (!visitorHidden(r)) { shown.add(String(r.id)); const f = r.fields as Record<string, unknown> | undefined; add(f?.player); add(f?.maker); }
  for (const e of folder(dir, "src/model/entities")) if (Array.isArray(e.anchors) && e.anchors.some((a) => shown.has(String(a).split("#")[0]))) add(e.label);
  add(json<{ title?: unknown } | null>(dir, "src/model/museum.json", null)?.title);
  return out;
}
/** Who an item was bought from or sold to: the whole name, and each part of a person's (MW-OVS-053), unless visitors know it already. */
function partyTitles(name: string, known: Set<string>): string[] {
  const words = name.match(/\p{L}[\p{L}'\u2019]*/gu) ?? [];
  if (!words.length || words.every((w) => known.has(w.toLowerCase()))) return [];
  const person = words.length <= 4 && !/\d/.test(name) && !words.some((w) => TRADE.has(w.toLowerCase()));
  return [name, ...(person ? words.filter((w) => w.length >= 3 && /^\p{Lu}/u.test(w) && !everyday(w) && !known.has(w.toLowerCase())) : [])];
}

/** Words for a room, or a thing to keep things in: on their own they are in anybody's caption. */
const HOME = new Set("room rooms living dining bedroom bathroom closet attic basement garage cellar cupboard cabinet drawer drawers shelf shelves shelving desk office study safe safes box boxes bin bins binder case cases display storage unit locker deposit rack crate trunk upstairs downstairs floor den porch shed barn library hallway number no a b c d e f".split(" "));
/** A place as it may not be written in a shown row's words: not one made only of everyday words, or of names visitors know. */
const placeTitles = (names: string[], known: Set<string>): string[] =>
  names.filter((n) => { const words = n.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []; return !words.every((w) => HOME.has(w) || everyday(w) || known.has(w) || /^\d{1,2}$/.test(w)); });

/** The pack's private fields, by name (their values count as hidden wherever they appear). */
export const secretFields = (dir: string) => new Set(Object.values(packFor(dir)?.types ?? {}).flatMap((t) => Object.entries(t.fields).filter(([, d]) => d.private).map(([n]) => n)));

/**
 * With what is sealed still here and its key file damaged or gone, nothing opens, and it would look like a museum that keeps nothing private.
 * Signing in again can't help, so this is said before anyone is asked to.
 */
export function needKeyFile(dir: string): void {
  if (!sealedHere(dir)) return;
  try { if (readVault(dir)?.owner) return; } catch { /* below */ }
  throw new Unreadable(["the key to everything kept private (private/vault.json)"]);
}

/** What the key opens, as hidden text. If any of it can't be read, nothing can be cleared: `Unreadable` names it, for the owner (MW-OVS-052). */
export function sealedHidden(dir: string, key: Buffer | undefined): HiddenText {
  needKeyFile(dir);
  if (!key) return NONE;
  const titles: string[] = [];
  const texts: string[] = [];
  const values: string[] = []; // the numbers and sums among them, which no title or caption may give either
  const names: string[] = []; // and who things came from, and where they are kept
  const bad: string[] = [];
  const known = knownNames(dir);
  for (const r of folder(dir, "src/model/records")) {
    const hash = (r.source as { input_hash?: unknown } | undefined)?.input_hash;
    if (typeof hash !== "string") continue;
    try { texts.push(...readOcr(dir, key, hash).map((o) => o.text)); } catch { bad.push(`the words read off the photographs of ${String(r.id)}`); }
  }
  try { titles.push(...readState(dir, key).people.map((p) => p.name).filter(Boolean)); } catch { bad.push("the names of the people in photographs"); }
  for (const id of sealedEntryIds(dir)) {
    try {
      const e = JSON.parse(readMedia(dir, key, `private/both-stand/${id}.json`).toString("utf8")) as Record<string, unknown>;
      titles.push(String(e.title ?? ""));
      texts.push(...recordTexts(e));
    } catch { bad.push(`the private Both Stand entry ${id}`); }
  }
  // Where things are kept: each place's name and where exactly, wherever they are written (Andrew, 2026-12-26).
  try { for (const l of readLocations(dir, key)) { const at = [l.name, l.detail ?? ""].filter(Boolean); titles.push(...at); names.push(...placeTitles(at, known)); } } catch { bad.push("the list of places"); }
  for (const id of registerIds(dir)) {
    if (id === "_locations") continue; // read just above
    try {
      const reg = readRegister(dir, key, id);
      for (const v of Object.values(reg.fields ?? {})) if (typeof v === "string" || typeof v === "number") titles.push(String(v)), values.push(String(v));
      // What was paid and what it was worth, each time, and who it came from or went to.
      for (const p of reg.provenance ?? []) { if (typeof p.price === "number") titles.push(String(p.price)), values.push(String(p.price)); if (p.counterparty) { const who = partyTitles(p.counterparty, known); titles.push(...who); names.push(...who.filter((n) => /\s/.test(n.trim()) || !everyday(n.trim()))); } }
      for (const v of reg.values ?? []) if (typeof v.amount === "number") titles.push(String(v.amount)), values.push(String(v.amount));
      texts.push(...recordTexts({ x: reg as unknown }));
    } catch { bad.push(`the private details of ${id}`); }
  }
  if (bad.length) throw new Unreadable(bad);
  return { titles, texts, values, names };
}

/** The IDs retired in this museum. Without the list nothing can be checked, so nothing passes. */
function retired(dir: string): string[] {
  const at = join(dir, "meta/tombstones.json");
  let list: unknown;
  try { list = JSON.parse(readFileSync(at, "utf8")); } catch { /* missing, a link to nowhere, or not a list: every museum has one */ }
  const ids = Array.isArray(list) ? list.map((x) => (x as { id?: unknown } | null)?.id) : [undefined]; // an entry with no ID would be one no longer looked for
  if (!ids.every((id): id is string => typeof id === "string" && !!id)) throw new Error("The list of retired IDs (meta/tombstones.json) can't be read, so nothing can be checked against it.");
  return ids;
}
/** What is committed in a museum-shaped folder, as hidden text. */
export const committedHiddenIn = (dir: string, shown?: string): HiddenText =>
  committedHidden(folder(dir, "src/model/records").map((r) => (shown !== undefined && String(r.id) === shown ? { ...r, visibility: "public" } : r)), { bothStand: folder(dir, "src/model/both-stand").filter((b) => shown === undefined || String(b.id) !== shown), secret: secretFields(dir), gone: retired(dir) });

/** Only what is committed, for a session that gets no free text at all. */
export const committedIndex = (dir: string): NoteIndex => heldBack(folder(dir, "src/model/records"), noteIndex(committedHiddenIn(dir))).idx;
/** The whole index: what is committed, plus what the key opens. `shown` is a record or Both Stand entry about to be shown, whose own words don't count against it. */
export function museumIndex(dir: string, key?: Buffer, shown?: string): NoteIndex {
  // A record that stays off the site for what it mentions isn't shown either.
  return heldBack(folder(dir, "src/model/records"), noteIndex(joinHidden(committedHiddenIn(dir, shown), sealedHidden(dir, key))), shown).idx;
}

/**
 * Is this file, byte for byte, the program's own template file at that path (Andrew, 2026-12-21: the template-file finding)? Then nothing
 * in it is the owner's writing, and the gate leaves it alone: a template file that happens to share a word with a private title (a tool
 * script, the site's own page) is not left out of the copy or held back from the box. A file the owner changed, or one init filled in
 * with the museum's name, is not the template's and is checked. `rel` is the path in the museum (".gitignore" is kept as "gitignore").
 */
export function fromTemplate(rel: string, bytes: Uint8Array): boolean {
  if (!rel || rel.split("/").includes("..")) return false;
  try {
    const t = readFileSync(join(STRUCTURE, rel === ".gitignore" ? "gitignore" : rel));
    return t.length === bytes.length && Buffer.compare(t, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength)) === 0;
  } catch {
    return false;
  }
}

/** A file's first n bytes, or all of it. */
export function firstBytes(at: string, n?: number): Uint8Array {
  if (n === undefined) return readFileSync(at);
  const fd = openSync(at, "r");
  try { const b = Buffer.alloc(n); return b.subarray(0, readSync(fd, b, 0, n, 0)); } finally { closeSync(fd); }
}
/** The gate over one file of the museum, `rel` from its root; the program's own template file, unchanged, is clean. One that can't be read is "unchecked". */
export function scanMuseumFile(root: string, rel: string, idx: NoteIndex): "clean" | "mentions" | "unchecked" {
  try {
    const at = join(root, rel);
    const { size } = statSync(at);
    if (size <= SCAN_LIMIT && fromTemplate(rel, readFileSync(at))) return "clean";
    return scanFile(rel, size, (n) => firstBytes(at, n), idx);
  } catch {
    return "unchecked";
  }
}

/** Something that would be published and isn't cleared: named by the owner's own record, question, evidence link or page, never by what it matched. */
export type Breach = { kind: "record" | "question" | "evidence" | "bothstand" | "entity" | "link" | "museum" | "page"; id: string; unchecked?: true; link?: true; odd?: true; changed?: true; saved?: true; words?: true };
export function breaches(dir: string, idx: NoteIndex): Breach[] {
  const records = folder(dir, "src/model/records");
  const out: Breach[] = [];
  for (const r of records) if (!visitorHidden(r) && !recordCleared(r, idx)) out.push({ kind: "record", id: String(r.id), ...(rowCleared("record", r, idx) ? { words: true as const } : {}) });
  for (const q of folder(dir, "src/model/questions")) if (!rowCleared("question", q, idx) || !wordsCleared("question", q, idx)) out.push({ kind: "question", id: String(q.id) });
  // What the build publishes of these two is judged there without the key, so whoever holds it looks here (Chief's V2, 2026-12-28).
  const away = new Set(records.filter(visitorHidden).map((r) => String(r.id)));
  const rests = (span: unknown) => { const s = String(span ?? ""); return away.has(s.startsWith("plate:") ? s.slice(6) : s.split("#")[0]); };
  const list = (rel: string) => { const x = json<unknown>(dir, rel, []); return (Array.isArray(x) ? x : []) as Record<string, unknown>[]; };
  const spanOf = (x: unknown) => (x as { span?: unknown } | undefined)?.span;
  for (const e of list("src/model/evidence.json")) if (!rowCleared("evidence", e, idx) || (!rests(e.record) && !rests(spanOf(e.claim)) && !wordsCleared("evidence", e, idx))) out.push({ kind: "evidence", id: String(e.id) });
  for (const l of list("src/model/links.json")) if (!rests(l.from) && !rests(l.to) && !wordsCleared("link", l, idx)) out.push({ kind: "link", id: String(l.id) });
  const museum = json<Record<string, unknown> | null>(dir, "src/model/museum.json", null);
  if (museum && !wordsCleared("museum", museum, idx)) out.push({ kind: "museum", id: "museum" });
  for (const b of folder(dir, "src/model/both-stand")) {
    if (hiddenEntry(b) || [b.claim_a, b.claim_b].some((x) => rests(spanOf(x)))) continue;
    if (!wordsCleared("bothstand", b, idx)) out.push({ kind: "bothstand", id: String(b.id), words: true });
    else if (typeof b.settled_note === "string" && overlaps(b.settled_note, idx) && !rowCleared("bothstand", b, idx)) out.push({ kind: "bothstand", id: String(b.id) });
  }
  for (const e of folder(dir, "src/model/entities")) {
    const anchors = Array.isArray(e.anchors) ? e.anchors : [];
    if (anchors.length && anchors.every(rests)) continue;
    if (!wordsCleared("entity", e, idx)) out.push({ kind: "entity", id: String(e.slug ?? e.id), words: true });
    else if (Array.isArray(e.notes) && e.notes.some((n) => typeof (n as { note?: unknown } | null)?.note === "string" && overlaps((n as { note: string }).note, idx))) out.push({ kind: "entity", id: String(e.slug ?? e.id) });
  }
  const c = checkPublic(dir, idx, "refused", (path, read) => fromTemplate(path, read()));
  const page = (ids: string[], why: Partial<Breach> = {}) => out.push(...ids.map((id) => ({ kind: "page" as const, id, ...why })));
  page(c.links, { link: true }); page(c.odd, { odd: true }); page(c.changed, { changed: true }); page(c.big, { unchecked: true }); page(c.mentions);
  return out;
}

/** What of each kind a push names: its notes, or its other words. */
const PARTS: Record<Exclude<Breach["kind"], "museum">, [string, string]> = {
  record: ["the notes of", "the title, text or public details of"],
  question: ["the question", "the question"],
  evidence: ["the evidence link", "the evidence link"],
  bothstand: ["the note that settles", "the title, claims or details of"],
  entity: ["the notes of the entity", "the name or details of the entity"],
  link: ["the link", "the link"],
  page: ["the page", "the page"],
};
/** The refusal for a push: what is the owner's to fix, never what it matched. */
const describeMentions = (b: Breach[]) =>
  `Something that would be published mentions something kept private, or a record that isn't shown, so nothing was sent: ${b.slice(0, 12).map((x) => (x.kind === "museum" ? "the museum's own details" : `${PARTS[x.kind][x.words ? 1 : 0]} ${x.id}`)).join(", ")}${b.length > 12 ? `, and ${b.length - 12} more` : ""}. Edit them, or keep those records private; a note can also be published anyway from its record on the desk, by the owner at the laptop.`;
export function describeBreaches(b: Breach[]): string {
  const ids = (k: "link" | "odd" | "changed" | "unchecked") => b.filter((x) => x[k]).map((x) => x.id);
  const rest = b.filter((x) => !x.unchecked && !x.link && !x.odd && !x.changed);
  const saved = b.filter((x) => x.saved).map((x) => x.id);
  return [
    ...sayRefused({ links: ids("link"), odd: ids("odd"), changed: ids("changed"), big: ids("unchecked") }, "so nothing was sent"),
    rest.length ? describeMentions(rest) : "",
    saved.length ? "What is sent is the last commit, not the files as they stand now: commit your changes first." : "",
  ].filter(Boolean).join(" ");
}

/** A signature of what the committed index is built from, cheap to take (stats only): the index is rebuilt only when it changes. */
/**
 * What the sealed words were made from, by file count, size and time: the sealed OCR, face names, sealed Both Stand entries and register
 * values, and the vault itself. A change in any of them changes this, so a verdict judged against the old sealed words is dropped.
 */
export function sealedSignature(dir: string): string {
  let n = 0, t = 0, z = 0;
  const walk = (p: string) => {
    let st;
    try { st = statSync(p); } catch { return; }
    if (!st.isDirectory()) { n++; t = Math.max(t, st.mtimeMs); z += st.size; return; }
    t = Math.max(t, st.mtimeMs);
    let names: string[] = [];
    try { names = readdirSync(p); } catch { return; }
    for (const f of names) walk(join(p, f));
  };
  for (const rel of ["private/ocr", "private/faces", "private/both-stand", "private/register", "private/vault.json"]) walk(join(dir, rel));
  return `${n}|${t}|${z}`;
}

export function hiddenSignature(dir: string): string {
  let n = 0, t = 0;
  for (const rel of ["src/model/records", "src/model/both-stand", "src/model/museum.json", "packs"]) {
    const p = join(dir, rel);
    try {
      const st = statSync(p);
      if (!st.isDirectory()) { n++; t = Math.max(t, st.mtimeMs); continue; }
      for (const f of readdirSync(p)) { try { const s2 = statSync(join(p, f)); n++; t = Math.max(t, s2.mtimeMs); } catch { /* gone */ } }
    } catch { /* not there */ }
  }
  return `${n}|${t}`;
}
