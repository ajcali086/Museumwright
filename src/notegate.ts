/**
 * The notes gate beyond the desk (Andrew's scope ruling, 2026-12-21 17:23 PT): free text is checked against sealed words too wherever the
 * key is held, so a hand edit made outside the desk is caught before anything reaches the host. The rule itself is `notescan.ts`.
 *
 * Sealed words, for whoever holds the key: the words read off every item's photographs (OCR), the names of the people in photographs
 * (face matches), the sealed Both Stand entries (face readings among them), and the private register's values. Names and register
 * values count as titles (a distinctive one blocks alone); the rest as text (8 words, 40 characters).
 */
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from "node:fs";
import { join } from "node:path";
import { readState } from "./faces.ts";
import { STRUCTURE } from "./init.ts";
import { committedHidden, joinHidden, noteIndex, rowCleared, scanFile, SCAN_LIMIT, tooBig, visitorHidden, recordTexts, type HiddenText, type NoteIndex } from "./notescan.ts";
import { readOcr } from "./ocrstore.ts";
import { packFor } from "./pack.ts";
import { readSealedEntries } from "./serve/sealedpairs.ts";
import { readRegister, registerIds } from "./vault.ts";

const NONE: HiddenText = { titles: [], texts: [] };
const folder = (dir: string, rel: string): Record<string, unknown>[] => {
  const d = join(dir, rel);
  if (!existsSync(d)) return [];
  return readdirSync(d).filter((f) => f.endsWith(".json")).sort().flatMap((f) => { try { return [JSON.parse(readFileSync(join(d, f), "utf8")) as Record<string, unknown>]; } catch { return []; } });
};
const json = <T>(dir: string, rel: string, fallback: T): T => { try { return JSON.parse(readFileSync(join(dir, rel), "utf8")) as T; } catch { return fallback; } };

/** The pack's private fields, by name (their values count as hidden wherever they appear). */
export const secretFields = (dir: string) => new Set(Object.values(packFor(dir)?.types ?? {}).flatMap((t) => Object.entries(t.fields).filter(([, d]) => d.private).map(([n]) => n)));

/** What the key opens, as hidden text. Anything unreadable is left out, never guessed. */
export function sealedHidden(dir: string, key: Buffer | undefined): HiddenText {
  if (!key) return NONE;
  const titles: string[] = [];
  const texts: string[] = [];
  for (const r of folder(dir, "src/model/records")) {
    const hash = (r.source as { input_hash?: unknown } | undefined)?.input_hash;
    if (typeof hash !== "string") continue;
    try { texts.push(...readOcr(dir, key, hash).map((o) => o.text)); } catch { /* not sealed with this key */ }
  }
  try { titles.push(...readState(dir, key).people.map((p) => p.name).filter(Boolean)); } catch { /* no faces */ }
  try {
    for (const e of readSealedEntries(dir, key)) {
      titles.push(String(e.title ?? ""));
      texts.push(...recordTexts(e as Record<string, unknown>));
    }
  } catch { /* no sealed entries */ }
  for (const id of registerIds(dir)) {
    try {
      const reg = readRegister(dir, key, id);
      for (const v of Object.values(reg.fields ?? {})) if (typeof v === "string" || typeof v === "number") titles.push(String(v));
      texts.push(...recordTexts({ x: reg as unknown }));
    } catch { /* not this key's */ }
  }
  return { titles, texts };
}

/** What is committed in a museum-shaped folder, as hidden text. */
export const committedHiddenIn = (dir: string, shown?: string): HiddenText =>
  committedHidden(folder(dir, "src/model/records").map((r) => (shown !== undefined && String(r.id) === shown ? { ...r, visibility: "public" } : r)), { bothStand: folder(dir, "src/model/both-stand").filter((b) => shown === undefined || String(b.id) !== shown), secret: secretFields(dir) });

/** The whole index: what is committed, plus what the key opens. `shown` is a record or Both Stand entry about to be shown, whose own words don't count against it. */
export function museumIndex(dir: string, key?: Buffer, shown?: string): NoteIndex {
  return noteIndex(joinHidden(committedHiddenIn(dir, shown), sealedHidden(dir, key)));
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

/** Files in public/ the build writes itself (from the slice the gate has already run over, and the editor's config); every other text file there is hand-written. */
const GENERATED = new Set(["data/museum.json", "data/cite.json", "archive.html", "archive.css"]);
/** A path under public/ (with "/"), hand-written unless the build writes it or a photograph's file was put there. */
export const isHandWritten = (rel: string) => !GENERATED.has(rel) && rel !== "images/uploads" && !rel.startsWith("images/uploads/");
export function handWrittenPages(dir: string): string[] {
  const root = join(dir, "public");
  const out: string[] = [];
  const walk = (rel: string) => {
    let names: string[];
    try { names = readdirSync(join(root, rel)); } catch { return; }
    for (const n of names) {
      const r = rel ? `${rel}/${n}` : n;
      if (!isHandWritten(r)) continue;
      let st;
      try { st = statSync(join(root, r)); } catch { continue; }
      if (st.isDirectory()) walk(r);
      else if (st.isFile()) out.push(r);
    }
  };
  walk("");
  return out;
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
export type Breach = { kind: "record" | "question" | "evidence" | "page"; id: string; unchecked?: true };
export function breaches(dir: string, idx: NoteIndex): Breach[] {
  const records = folder(dir, "src/model/records");
  const out: Breach[] = [];
  for (const r of records) if (!visitorHidden(r) && !rowCleared("record", r, idx)) out.push({ kind: "record", id: String(r.id) });
  for (const q of folder(dir, "src/model/questions")) if (!rowCleared("question", q, idx)) out.push({ kind: "question", id: String(q.id) });
  for (const e of json<Record<string, unknown>[]>(dir, "src/model/evidence.json", [])) if (!rowCleared("evidence", e, idx)) out.push({ kind: "evidence", id: String(e.id) });
  for (const p of handWrittenPages(dir)) {
    const is = scanMuseumFile(dir, `public/${p}`, idx);
    if (is !== "clean") out.push({ kind: "page", id: `public/${p}`, ...(is === "unchecked" ? { unchecked: true as const } : {}) });
  }
  return out;
}

/** The refusal for a push: what is the owner's to fix, never what it matched. */
const describeMentions = (b: Breach[]) =>
  `Something that would be published mentions something kept private, so nothing was sent: ${b.slice(0, 12).map((x) => (x.kind === "page" ? `the page ${x.id}` : `${x.kind === "record" ? "the notes of" : x.kind === "question" ? "the question" : "the evidence link"} ${x.id}`)).join(", ")}${b.length > 12 ? `, and ${b.length - 12} more` : ""}. Edit them, or keep those records private; a note can also be published anyway from its record on the desk, by the owner at the laptop.`;
export function describeBreaches(b: Breach[]): string {
  const big = b.filter((x) => x.unchecked).map((x) => x.id), rest = b.filter((x) => !x.unchecked);
  return [rest.length ? describeMentions(rest) : "", big.length ? `${tooBig(big.slice(0, 12))}${big.length > 12 ? ` (and ${big.length - 12} more)` : ""}, so nothing was sent. Make ${big.length === 1 ? "it" : "them"} smaller, or take ${big.length === 1 ? "it" : "them"} out of public/.` : ""].filter(Boolean).join(" ");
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
