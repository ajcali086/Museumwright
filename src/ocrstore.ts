/**
 * The words OCR reads off an item's photographs. They can hold anything the
 * label does (a slab's certificate number among them), so they are not part of
 * the item's record, which lives in git. Each span is sealed to the vault's
 * media public key the moment it is read, exactly as the photograph is, so
 * reading and sealing need no passcode: an upload while the desk is locked
 * seals its words too. Opening a span needs the vault key, so only the owner
 * and family sessions ever resolve one.
 *
 *   private/ocr/<record's input hash>.<span>.sealed      span is "ocr", "ocr-2", …
 *
 * The files are named by the record's input hash (known before its ID is
 * claimed), travel in the encrypted backup, and are re-sealed by key rotation.
 */
import { copyFileSync, existsSync, readdirSync, readFileSync, renameSync } from "node:fs";
import { join } from "node:path";
import { VaultError, canSealMedia, readMedia, writeAtomic, writeMedia } from "./vault.ts";

const FOLDER = "private/ocr";
const SAFE = /^[\w-]+$/;
export const isOcrSpan = (id: string) => /^ocr(-\d+)?$/.test(id);

/** "sha256:ab12…" is named "ab12…" on disk. */
const bare = (hash: string) => hash.replace(/^sha256:/, "");

const rel = (hash: string, span: string) => {
  hash = bare(hash);
  if (!SAFE.test(hash) || !isOcrSpan(span)) throw new VaultError("Not a sealed span.");
  return `${FOLDER}/${hash}.${span}.sealed`;
};

/** Seal one span's words. Needs no key; the text goes nowhere else. */
export function sealOcr(dir: string, hash: string, span: string, text: string) {
  writeMedia(dir, rel(hash, span), Buffer.from(text, "utf8"));
}

/** The spans sealed for a record (by input hash), opened with the vault key. */
export function readOcr(dir: string, key: Buffer, hash: string): { span: string; text: string }[] {
  hash = bare(hash);
  const folder = join(dir, FOLDER);
  if (!existsSync(folder) || !SAFE.test(hash)) return [];
  return readdirSync(folder)
    .filter((f) => f.startsWith(`${hash}.`) && f.endsWith(".sealed"))
    .map((f) => f.slice(hash.length + 1, -".sealed".length))
    .filter(isOcrSpan)
    .sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
    .map((span) => ({ span, text: readMedia(dir, key, rel(hash, span)).toString("utf8") }));
}

/** Which spans exist for a record, without opening any. */
export function ocrSpansOf(dir: string, hash: string): string[] {
  hash = bare(hash);
  const folder = join(dir, FOLDER);
  if (!existsSync(folder) || !SAFE.test(hash)) return [];
  return readdirSync(folder).filter((f) => f.startsWith(`${hash}.`) && f.endsWith(".sealed")).map((f) => f.slice(hash.length + 1, -".sealed".length)).filter(isOcrSpan);
}

/** A photograph moves from one item to another: its sealed words follow it, never opened. Copied, so the caller can still go back; returns the new file. */
export function copyOcr(dir: string, fromHash: string, fromSpan: string, toHash: string, toSpan: string): string | undefined {
  const a = join(dir, rel(fromHash, fromSpan)), to = rel(toHash, toSpan);
  if (!existsSync(a)) return undefined;
  copyFileSync(a, join(dir, to));
  return to;
}

/** The files holding a record's sealed words. */
export const ocrFilesOf = (dir: string, hash: string): string[] => ocrSpansOf(dir, hash).map((span) => rel(hash, span));

/**
 * Older item records carry their OCR words in the clear, as machine_read
 * passages. This seals each into the private store and then rewrites the
 * record without it, whole or not at all (rename). Sealing comes first, so an
 * interruption between the two leaves the clear copy in place and the sealed
 * one beside it: a retry seals again (same words, same name) and strips. It
 * needs no key. Nothing rewrites git history: the old text stays in earlier
 * commits, which is why this lands before pilot data does.
 * Returns the ids of the records it changed.
 */
export function migrateOcr(dir: string, opts: { stopAfter?: number } = {}): string[] {
  const folder = join(dir, "src/model/records");
  if (!existsSync(folder) || !canSealMedia(dir)) return [];
  const changed: string[] = [];
  for (const f of readdirSync(folder).filter((x) => x.endsWith(".json")).sort()) {
    const path = join(folder, f);
    const r = JSON.parse(readFileSync(path, "utf8")) as { id: string; kind: string; passages?: { id: string; text: string; machine_read?: boolean }[]; source?: { input_hash?: string; bytes_hashes?: unknown } };
    if (r.kind !== "object" || !Array.isArray(r.source?.bytes_hashes) || !r.source?.input_hash || !Array.isArray(r.passages)) continue;
    const clear = r.passages.filter((p) => p.machine_read && isOcrSpan(p.id) && typeof p.text === "string");
    if (!clear.length) continue;
    for (const p of clear) sealOcr(dir, r.source.input_hash, p.id, p.text);
    if (opts.stopAfter !== undefined && changed.length + 1 >= opts.stopAfter) throw new VaultError("interrupted (test)");
    const rest = r.passages.filter((p) => !clear.includes(p));
    const next: Record<string, unknown> = { ...r };
    if (rest.length) next.passages = rest;
    else delete next.passages;
    writeAtomic(path, JSON.stringify(next, null, 2) + "\n");
    changed.push(r.id);
  }
  return changed;
}
