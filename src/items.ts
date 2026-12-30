/**
 * Items: one record per physical object, the photographs its media.
 *
 * An item starts private, and its files live in private/media (git ignores
 * it; no build reads it). Showing an item makes a stripped copy of each
 * photograph in media/uploads and points the record at the copies;
 * making it private again takes the copies away and points the record back.
 * The original is never moved, so the two states differ by one folder.
 * Pairing a back or a detail photograph is attaching it to the item.
 */
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { stripMetadata, isStrippable } from "./media.ts";
import { copyOcr, ocrFilesOf, sealOcr } from "./ocrstore.ts";
import { lessWorth } from "./notescan.ts";
import { listedFiles } from "./publicfiles.ts";
import { PRIVATE_MEDIA, uploadsOf } from "./repo.ts";
import { runInstant } from "./util.ts";
import { openMedia, VaultError, writeMedia } from "./vault.ts";

export const VISIBILITIES = ["private", "public", "public-no-value"] as const;
export type Visibility = (typeof VISIBILITIES)[number];

type Rec = Record<string, unknown> & { id: string; media?: string[]; passages?: { id: string; text: string; machine_read?: boolean }[]; source?: Record<string, unknown>; visibility?: string };

const recordFile = (dir: string, id: string) => join(dir, "src/model/records", `${id}.json`);
const read = (dir: string, id: string): Rec => {
  if (!/^[\w-]+$/.test(id) || !existsSync(recordFile(dir, id))) throw new Error(`No record ${id}.`);
  return JSON.parse(readFileSync(recordFile(dir, id), "utf8")) as Rec;
};
const write = (dir: string, r: Rec) => writeFileSync(recordFile(dir, r.id), JSON.stringify(r, null, 2) + "\n");

const isItem = (r: Rec) => r.kind === "object" && Array.isArray(r.source?.bytes_hashes);
const hashesOf = (r: Rec) => (r.source?.bytes_hashes as string[] | undefined) ?? [];

/** The original of each photograph, by file name: always in private/media. */
const nameOf = (path: string) => basename(path);

/** Point a record's media at the right folder for its visibility, making or removing public copies. */
function sync(dir: string, r: Rec, key?: Buffer) {
  const shown = (r.visibility ?? "private") !== "private";
  const names = (r.media ?? []).map(nameOf);
  const uploads = uploadsOf(dir);
  mkdirSync(join(dir, uploads), { recursive: true });
  for (const name of names) {
    const copy = join(dir, uploads, name);
    if (shown) {
      // Showing opens the sealed original, which needs the vault key; the public copy is stripped.
      if (!key) throw new VaultError("Showing an item opens its photographs, which only a signed-in owner can do.");
      const original = openMedia(dir, key, readFileSync(join(dir, PRIVATE_MEDIA, name)));
      const ext = name.split(".").pop()!.toLowerCase();
      writeFileSync(copy, isStrippable(ext) ? stripMetadata(new Uint8Array(original), ext) : original);
    } else rmSync(copy, { force: true });
  }
  r.media = names.map((n) => `${shown ? uploads : PRIVATE_MEDIA}/${n}`);
}

/** Every item the museum holds, as the desk lists them. */
export function itemsIn(dir: string): Rec[] {
  const folder = join(dir, "src/model/records");
  return readdirSync(folder)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(folder, f), "utf8")) as Rec)
    .filter(isItem);
}

/** The item holding these bytes, if any: a photograph is one input, wherever it has been attached. */
export const itemHolding = (dir: string, bytesHash: string) => itemsIn(dir).find((r) => hashesOf(r).includes(bytesHash));

/**
 * A name for an item's next photograph. One already taken by a file no record lists may be the only copy of a photograph (a pairing an earlier
 * version refused left them so), so it is never written over: the next free number is used.
 */
function freeName(dir: string, id: string, n: number, ext: string): string {
  while (existsSync(join(dir, PRIVATE_MEDIA, `${id}-${n}.${ext}`))) n++;
  return `${id}-${n}.${ext}`;
}

/** Attach photographs to an item: the next ones are its back or details. Returns the new spans' IDs. */
export function attach(dir: string, id: string, parts: { bytes: Uint8Array; ext: string; hash: string; words?: string }[], key?: Buffer): { added: number; skipped: number; spans: { span: string; text: string }[] } {
  const r = read(dir, id);
  if (!isItem(r)) throw new Error(`${id} isn't an item.`);
  let added = 0;
  let skipped = 0;
  const spans: { span: string; text: string }[] = [];
  const ihash = String(r.source?.input_hash);
  for (const p of parts) {
    if (hashesOf(r).includes(p.hash)) {
      skipped++;
      continue;
    }
    const n = (r.media ?? []).length + 1;
    const name = freeName(dir, id, n, p.ext);
    writeMedia(dir, `${PRIVATE_MEDIA}/${name}`, p.bytes);
    r.media = [...(r.media ?? []), `${PRIVATE_MEDIA}/${name}`];
    // Its words are sealed beside its photograph, never written into the record.
    if (p.words) {
      sealOcr(dir, ihash, `ocr-${n}`, p.words);
      spans.push({ span: `ocr-${n}`, text: p.words });
    }
    r.source = { ...r.source, bytes_hashes: [...hashesOf(r), p.hash] };
    added++;
  }
  sync(dir, r, key);
  write(dir, r);
  return { added, skipped, spans };
}

/** Show an item (all of it but what the pack keeps private) or take it down. */
export function setVisibility(dir: string, id: string, v: string, key?: Buffer) {
  if (!(VISIBILITIES as readonly string[]).includes(v)) throw new Error(`Visibility is private, public or public-no-value.`);
  const r = read(dir, id);
  if (!isItem(r)) throw new Error(`${id} isn't an item.`);
  r.visibility = v;
  sync(dir, r, key);
  write(dir, r);
}

/**
 * "Show it, no values" (Andrew's mandate and the designers' list, 2026-12-29): a photograph whose file name gives a grade or a sum
 * ("psa7-front.jpg") is renamed for its record, in the same folder. Every file the program saves is named so already; this is for one put
 * there by hand. A file another record lists too is copied instead, and keeps its name there.
 */
export function neutralNames(dir: string, r: Record<string, unknown> & { id: string }): void {
  if (r.visibility !== "public-no-value" || !Array.isArray(r.media)) return;
  const kept = lessWorth(r).row.media as unknown[];
  if (kept.length === r.media.length) return;
  const records = join(dir, "src/model/records");
  const elsewhere = new Set(readdirSync(records).filter((f) => f.endsWith(".json") && f !== `${r.id}.json`).flatMap((f) => { const m = (JSON.parse(readFileSync(join(records, f), "utf8")) as Rec).media; return (Array.isArray(m) ? m : []).flatMap((p) => listedFiles(dir, p)); }));
  r.media = r.media.map((p: unknown) => {
    if (kept.includes(p)) return p;
    const from = listedFiles(dir, p)[0], ext = /\.([a-z0-9]{1,5})$/i.exec(from ?? "")?.[1].toLowerCase();
    if (!from || !ext || !lstatSync(from).isFile() || relative(dir, from).startsWith("..")) throw new Error(`A photograph of ${r.id} has a file name that gives a grade or a price, and it can't be renamed. Give the file a plain name, then try again.`);
    let n = 1;
    while (existsSync(join(dirname(from), `${r.id}-${n}.${ext}`))) n++;
    const to = join(dirname(from), `${r.id}-${n}.${ext}`);
    copyFileSync(from, to, constants.COPYFILE_EXCL);
    if (!elsewhere.has(from)) rmSync(from);
    return relative(dir, to).split(sep).join("/");
  });
}

/**
 * One more photograph of an item already held: `from` becomes media of `into`, and `from` is retired (its ID tombstoned, never reissued).
 *
 * The photographs and their sealed words aren't in git, so a refusal can't bring them back (MW-OVS-040). They are copied here, and the caller says
 * what became of it: `kept` lets the originals go once the pairing is in a commit; `refused` takes the copies out again. A crash in between
 * leaves a copy too many, never one too few.
 */
export function pair(dir: string, from: string, into: string, key?: Buffer): { kept(): void; refused(): void } {
  const made: string[] = [], old: string[] = [];
  const away = (paths: string[]) => { for (const p of paths) rmSync(join(dir, p), { force: true }); };
  try {
    pairUp(dir, from, into, key, made, old);
  } catch (e) {
    away(made);
    throw e;
  }
  return { kept: () => away(old), refused: () => away(made) };
}

function pairUp(dir: string, from: string, into: string, key: Buffer | undefined, made: string[], gone: string[]) {
  if (from === into) throw new Error("An item can't be paired with itself.");
  const a = read(dir, from);
  const b = read(dir, into);
  if (!isItem(a) || !isItem(b)) throw new Error("Only items pair.");
  (a.media ?? []).forEach((path, i) => {
    const old = nameOf(path);
    const ext = old.split(".").pop()!;
    const n = (b.media ?? []).length + 1;
    const name = freeName(dir, into, n, ext);
    const bytes = readFileSync(join(dir, PRIVATE_MEDIA, old));
    writeFileSync(join(dir, PRIVATE_MEDIA, name), bytes, { flag: "wx" });
    made.push(`${PRIVATE_MEDIA}/${name}`);
    gone.push(`${PRIVATE_MEDIA}/${old}`);
    rmSync(join(dir, uploadsOf(dir), old), { force: true });
    b.media = [...(b.media ?? []), `${PRIVATE_MEDIA}/${name}`];
    // Sealed words follow their photograph to the other item, under its name and never opened.
    const words = copyOcr(dir, String(a.source?.input_hash), i === 0 ? "ocr" : `ocr-${i + 1}`, String(b.source?.input_hash), `ocr-${n}`);
    if (words) made.push(words);
  });
  b.source = { ...b.source, bytes_hashes: [...hashesOf(b), ...hashesOf(a)] };
  sync(dir, b, key);
  write(dir, b);
  // The open proposals about the retired item are the machine's, and now stale: they go.
  const corr = join(dir, "src/data/corrections");
  for (const f of readdirSync(corr).filter((x) => x.endsWith(".json"))) {
    const c = JSON.parse(readFileSync(join(corr, f), "utf8")) as { status?: string; field?: { record?: string }; target?: string };
    if (c.status === "proposed" && (c.field?.record === from || c.target?.startsWith(`${from}#`))) rmSync(join(corr, f));
  }
  gone.push(...ocrFilesOf(dir, String(a.source?.input_hash)));
  rmSync(recordFile(dir, from));
  const tomb = join(dir, "meta/tombstones.json");
  const t = JSON.parse(readFileSync(tomb, "utf8")) as unknown[];
  writeFileSync(tomb, JSON.stringify([...t, { id: from, date: runInstant().slice(0, 10), reason: `Paired into ${into}` }], null, 2) + "\n");
}

/** The machine's open field proposals about one item: removed before it proposes again, so the queue holds one set. */
export function clearOpenFieldProposals(dir: string, id: string) {
  const corr = join(dir, "src/data/corrections");
  for (const f of readdirSync(corr).filter((x) => x.endsWith(".json"))) {
    const c = JSON.parse(readFileSync(join(corr, f), "utf8")) as { kind?: string; status?: string; field?: { record?: string } };
    if (c.kind === "field" && c.status === "proposed" && c.field?.record === id) rmSync(join(corr, f));
  }
}
