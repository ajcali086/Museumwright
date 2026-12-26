/**
 * mw batch <folder>: files in. An image is an image record (no caption: a
 * file has none to give); a PDF is a document record, its text layer as
 * passages, its scanned pages as image records found in it; a text or log
 * file is a document record, its paragraphs as passages. Each file is
 * held, copied into media/uploads. Anything else is skipped, and
 * the skip is logged. Inputs are keyed by their bytes: a renamed file is
 * the same input.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, extname, join, relative, resolve } from "node:path";
import { allowFor, entityVocab, libraryProposals } from "./lexpropose.ts";
import { allowNormalized, readLibrary } from "./lexicon.ts";
import { fail as breakerFail, heldHashes, ok as breakerOk } from "./breaker.ts";
import { ocrAvailable, readWords, type OcrReport } from "./ocr.ts";
import { museumIntake, museumWantsOcr, packFor } from "./pack.ts";
import { attach, clearOpenFieldProposals, itemHolding, itemsIn } from "./items.ts";
import { canSealMedia } from "./vault.ts";
import { readPdf } from "./pdf.ts";
import { readOcr, sealOcr } from "./ocrstore.ts";
import { documentItem, imageItem, itemItem, logItem, type Provenance } from "./records.ts";
import { commit, type Item, type Outcome } from "./repo.ts";
import { propose, type Span } from "./propose.ts";
import type { Kind } from "./records.ts";
import { bytesHash, inputHash, normalize, runInstant, sniff, type RunLog } from "./util.ts";

const TEXT = new Set([".txt", ".md", ".log"]);

/**
 * MW-OVS-027, MW-OVS-033: what a computer or a drive keeps beside files on its own (Finder, Explorer, Spotlight, the Trash, a drive's
 * recycle bin and system folder, a folder's custom icon, a zip's Mac leftovers): passed over without a word. A recycle bin holds files the
 * owner deleted, so it is never read.
 */
const LITTER = /^(\.DS_Store|\._.*|Thumbs\.db|ehthumbs\.db|desktop\.ini|\.Spotlight-V100|\.Trashes|\.fseventsd|\.TemporaryItems|\.localized|Icon\r|__MACOSX|\.AppleDouble|\$RECYCLE\.BIN|RECYCLER|System Volume Information)$/i;
/** Every file under dir. A name starting with a dot isn't read, but it is returned in `dotted` so the skip record names it (MW-OVS-014). */
function walk(dir: string, dotted: string[] = []): string[] {
  return readdirSync(dir)
    .sort()
    .flatMap((f) => {
      const p = join(dir, f);
      if (LITTER.test(f)) return [];
      if (f.startsWith(".")) return (dotted.push(p), []);
      return statSync(p).isDirectory() ? walk(p, dotted) : [p];
    });
}

/** Direction-control characters make a name read differently from what it is ("bidi-\u202Egpj.txt" shows as "bidi-txt.jpg"): never in a title (MW-OVS-014). */
const BIDI = /[\u202A-\u202E\u2066-\u2069\u200E\u200F\u061C]/g;
const titleOf = (path: string): string => basename(path).replace(BIDI, "");

/** A reader's error names the file where it sits on this computer; the skip record is committed, so it names only the file (MW-OVS-013). */
const withoutPaths = (message: string, path: string, root: string, file: string) =>
  message.split(path).join(file).split(root).join(".").replace(/(?:[A-Za-z]:\\|\/)[^\s'"`:]*[\\/][^\s'"`:]*/g, "(a folder on this computer)");

/** What became of the files, counted by file, not by record (a PDF makes many). */
export type Told = { added: number; already: number; deleted: number; skipped: string[] };
/** The same, in words. Every file sent is in one of the counts, so none goes missing without a word. */
export function tellTaken(sent: number, t: Told): string {
  const f = (n: number) => `${n} file${n === 1 ? "" : "s"}`;
  const rest = sent - t.added - t.already - t.deleted - t.skipped.length;
  return [
    t.added === sent ? `${f(sent)} taken in` : `${t.added} of ${f(sent)} taken in`,
    t.already && `${t.already} already here`,
    t.deleted && `${t.deleted} deleted before, and not brought back`,
    t.skipped.length && `${t.skipped.length} skipped: ${t.skipped.slice(0, 5).join("; ")}${t.skipped.length > 5 ? "; and more in the log" : ""}`,
    rest > 0 && `${rest} passed over (what a computer keeps beside files)`,
  ].filter(Boolean).join(". ");
}

export type BatchOptions = { /** Filled in with what became of each file. */ told?: Told; skipLog?: boolean; propose?: boolean; modelUrl?: string; kinds?: Kind[]; /** The vault key this desk session holds, if any: needed only to add a photograph to an item that is shown. */ key?: Buffer; /** An item to attach every photograph to (its back, a detail) instead of making new items. */ attach?: string };

export async function batch(dir: string, folder: string, opts: BatchOptions, log: RunLog): Promise<Outcome> {
  const at = runInstant();
  const root = resolve(folder);
  log.say(`batch ${root}`);
  const plan: Item[] = [];
  const spans: Span[] = [];
  const wantsOcr = museumWantsOcr(dir) && ocrAvailable();
  const ocrReport: OcrReport = { byReason: {} };
  const pack = packFor(dir);
  const allow = allowNormalized(allowFor(dir, pack?.name));
  // The retry breaker: a photograph that has failed the same way three times is not read again; the item goes to manual entry.
  const held = heldHashes(dir);
  const inputOf = new Map<string, string>();
  const rejectedIn = new Set<string>();
  const readAll = async (p: string, bh: string) => {
    if (held.has(bh)) {
      log.say(`  ${relative(root, p)}: held after repeated ${held.get(bh)}; not read again, left for manual entry (retry it at the desk)`);
      return undefined;
    }
    ocrReport.outcome = undefined;
    const words = await readWords(p, { allow }, ocrReport);
    if (ocrReport.outcome === "ok") breakerOk(dir, bh, ["noise", "collapse"]);
    else if (ocrReport.outcome) {
      const tripped = breakerFail(dir, bh, ocrReport.outcome, "machine", itemHolding(dir, bh)?.id);
      if (tripped) log.say(`  ${relative(root, p)}: failed to read ${ocrReport.outcome === "noise" ? "(only noise)" : "(nothing came back)"} three times; held for manual entry`);
    }
    return words;
  };
  if (museumWantsOcr(dir) && !wantsOcr) log.say("ocr: the museum reads words in photographs, but no OCR engine is installed (tesseract, or MW_OCR_CMD); photographs go in unread");
  const skipped: string[] = [];
  const seen = new Set<string>();
  const titles = new Map<string, string>();
  const pageOf = new Set<string>();
  const asItems = museumIntake(dir) === "item" || opts.attach !== undefined;
  if (asItems && !canSealMedia(dir)) throw new Error("Photographs are sealed as they are kept, and this museum has no sealed storage yet: the owner signs in once to turn it on.");
  const attaching: { bytes: Uint8Array; ext: string; hash: string; words?: string }[] = [];

  const dotted: string[] = [];
  const paths = walk(root, dotted);
  for (const p of dotted) skipped.push(`[its name starts with a dot, so it wasn't read] ${relative(root, p).replace(BIDI, "")}`);
  for (const path of paths) {
    const file = relative(root, path).replace(BIDI, "");
    const bytes = new Uint8Array(readFileSync(path));
    const bh = bytesHash(bytes);
    if (seen.has(bh)) {
      skipped.push(`[the same file again] ${file}`);
      continue;
    }
    seen.add(bh);
    const prov: Provenance = { file, extracted_at: at };
    const kind = sniff(bytes);
    const ext = extname(path).toLowerCase();

    if (kind?.type === "image" && asItems) {
      const held = itemHolding(dir, bh);
      const words = wantsOcr ? await readAll(path, bh) : undefined;
      if (opts.attach) {
        if (held && held.id !== opts.attach) skipped.push(`[already the photograph of ${held.id}] ${file}`);
        else attaching.push({ bytes, ext: kind.ext, hash: bh, words });
      } else if (held) {
        skipped.push(`[already the photograph of ${held.id}] ${file}`);
      } else {
        const ihash = inputHash("file-item", bh);
        inputOf.set(ihash, bh);
        plan.push(itemItem({ hash: ihash, label: file, title: titleOf(path), prov, media: { bytes, ext: kind.ext }, bytesHash: bh }));
        // The words are sealed at once, before anything is committed: no key needed, and no clear copy anywhere.
        if (words) {
          sealOcr(dir, ihash, "ocr", words);
          spans.push({ record: ihash, span: "ocr", text: words, prov, sealed: true, clarity: ocrReport.clarity });
        }
      }
    } else if (kind?.type === "image") {
      const ihash = inputHash("file-image", bh);
      const words = wantsOcr ? await readAll(path, bh) : undefined;
      plan.push(imageItem({ hash: ihash, label: file, title: titleOf(path), caption: "", credit: "", prov, media: { bytes, ext: kind.ext }, ocr: words }));
      if (words) spans.push({ record: ihash, span: "ocr", text: words, prov });
    } else if (kind?.type === "pdf") {
      const hash = inputHash("file-pdf", bh);
      let pages;
      try {
        pages = readPdf(path);
      } catch (e) {
        skipped.push(`[PDF not read: ${withoutPaths((e as Error).message, path, root, file)}] ${file}`);
        continue;
      }
      const passages = pages.flatMap((p) => ("paragraphs" in p ? p.paragraphs.map((text, i) => ({ id: `p${p.page}-${i + 1}`, text })) : []));
      plan.push(documentItem({ hash, label: file, title: titleOf(path), credit: "", passages, prov, media: { bytes, ext: "pdf" } }));
      titles.set(hash, titleOf(path));
      spans.push(...passages.map((p) => ({ record: hash, span: p.id, text: p.text, prov })));
      let position = 0;
      for (const p of pages) {
        if (!("scan" in p)) continue;
        position++;
        pageOf.add(inputHash("file-pdf-scan", bh, p.page));
        plan.push(
          imageItem({
            hash: inputHash("file-pdf-scan", bh, p.page),
            label: `${file}, page ${p.page}`,
            title: `${titleOf(path)}, page ${p.page}`,
            caption: "",
            credit: "",
            parent: hash,
            position,
            prov: { ...prov, page: p.page },
            media: { bytes: p.scan, ext: "png" },
          }),
        );
      }
      log.say(`  ${file}: ${passages.length} passages, ${position} scanned pages as plates`);
    } else if (TEXT.has(ext)) {
      const hash = inputHash("file-text", bh);
      const text = Buffer.from(bytes).toString("utf8");
      const passages = text.split(/\n\s*\n/).map(normalize).filter(Boolean).map((t, i) => ({ id: `p${i + 1}`, text: t }));
      plan.push(documentItem({ hash, label: file, title: titleOf(path), credit: "", passages, prov, media: { bytes, ext: ext.slice(1) } }));
      titles.set(hash, titleOf(path));
      spans.push(...passages.map((p) => ({ record: hash, span: p.id, text: p.text, prov })));
    } else {
      skipped.push(`[not a kind this tool reads] ${file}`);
    }
  }

  const dropped = Object.entries(ocrReport.byReason);
  if (dropped.length) log.say(`  ocr: left out noise before reading (${dropped.map(([k, n]) => `${k} ${n}`).join(", ")})`);
  if (asItems) for (const l of skipped) log.say(`  skipped ${l}`);
  /** One per file read: a PDF's own record, without its pages. */
  const perFile = new Set(plan.map((i) => i.hash).filter((h) => !pageOf.has(h)));
  opts.told?.skipped.push(...skipped);
  if (opts.attach) {
    clearOpenFieldProposals(dir, opts.attach);
    const done = attach(dir, opts.attach, attaching, opts.key);
    const added = done.spans;
    if (opts.told) { opts.told.added += done.added; opts.told.already += done.skipped ?? 0; }
    log.say(`  ${done.added} photographs attached to ${opts.attach}${done.skipped ? `, ${done.skipped} already there` : ""}`);
    // The item's spans now include every photograph's words, so what the machine proposes is checked against all of them.
    const item = itemsIn(dir).find((r) => r.id === opts.attach)!;
    const key = String(item.source?.input_hash);
    inputOf.set(key, key);
    // With the vault key the machine reads every photograph's words; without it, only the ones just added (the others stay sealed).
    const words = opts.key ? readOcr(dir, opts.key, key) : added.map((a) => ({ span: a.span, text: a.text }));
    for (const p of words) spans.push({ record: key, span: p.span, text: p.text, prov: { file: ".", extracted_at: at }, sealed: true });
  }
  if (skipped.length && !opts.skipLog && !asItems)
    plan.push(logItem({ hash: inputHash("batch-log", JSON.stringify(skipped)), title: `What the batch skipped: ${basename(root).replace(BIDI, "")}`, lines: skipped, prov: { file: ".", extracted_at: at } }));
  log.say(`  ${plan.length} records planned, ${skipped.length} files skipped`);
  // The keyword library first: no AI, the collection's own vocabulary. A model, if there is one, adds what the library didn't know.
  if (asItems && pack && process.env.MW_LIBRARY !== "off") {
    const lib = libraryProposals(spans.filter((s) => s.text.trim()), pack, readLibrary(dir), { entities: entityVocab(dir, pack) });
    if (lib.items.length) log.say(`  library: ${lib.items.length} proposals from the keyword library, no model (${Object.entries(lib.byField).map(([f, n]) => `${f} ${n}`).join(", ")}) in ${lib.milliseconds.toFixed(1)} ms`);
    plan.push(...lib.items);
  }
  if (opts.propose) {
    const have = new Set(plan.map((i) => i.hash));
    // A photograph held by the breaker is not offered to the model either.
    const live = spans.filter((s) => !held.has(inputOf.get(s.record) ?? ""));
    plan.push(...(await propose(live, opts.modelUrl!, log, { dir, kinds: opts.kinds, titles, pack: pack ?? undefined, onRejected: (r) => rejectedIn.add(r) })).filter((i) => !have.has(i.hash)));
    for (const [ihash, bh] of inputOf) {
      if (held.has(bh)) continue;
      if (rejectedIn.has(ihash)) {
        if (breakerFail(dir, bh, "rejected", "machine")) log.say("  a photograph's field proposals were refused three times; held for manual entry");
      } else if (live.some((s) => s.record === ihash)) breakerOk(dir, bh, ["rejected"]);
    }
  }
  const out = commit(dir, plan, log);
  if (opts.told) {
    const claims = (JSON.parse(readFileSync(join(dir, "meta/sequences.json"), "utf8")) as { claims: Record<string, string> }).claims;
    const ids = [...perFile].map((hash) => claims[hash]);
    const among = (list: string[]) => { const s = new Set(list); return ids.filter((id) => s.has(id)).length; };
    opts.told.added += among([...out.new, ...out.restored]);
    opts.told.already += among(out.unchanged);
    opts.told.deleted += among(out.tombstoned);
  }
  return out;
}
