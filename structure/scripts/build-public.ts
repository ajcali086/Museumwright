/**
 * Writes the public slice (scripts/lib/public.ts) to public/data/museum.json,
 * for whatever render reads it. Run by `npm run build`, after the model check.
 */
import { closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ARCHIVE_CSS, archiveHtml } from "./lib/archive.ts";
import { createCite, type Slice } from "./lib/cite.ts";
import { noteGateIndex, publicSlice } from "./lib/public.ts";
import { scanFile, tooBig } from "./lib/notescan.ts";
import { publicFiles, refusedLinks } from "./lib/publicfiles.ts";

const root = new URL("../", import.meta.url);
/** A file's first n bytes, or all of it. */
function firstBytes(at: string, n?: number): Uint8Array {
  if (n === undefined) return readFileSync(at);
  const fd = openSync(at, "r");
  try { const b = Buffer.alloc(n); return b.subarray(0, readSync(fd, b, 0, n, 0)); } finally { closeSync(fd); }
}
// First of all, before anything in public/ is written or cleared: a link that leads out of it (S1, first after #118).
const museum = fileURLToPath(root);
const { pages, links } = publicFiles(museum);
if (links.length) {
  console.error(`${refusedLinks(links)}, so the site wasn't built. Take ${links.length === 1 ? "it" : "them"} out of public/, or put the file itself there.`);
  process.exit(1);
}

// The editor's config (public/admin/config.yml, written by `npm run dev`) is never deployed (Andrew, 2026-12-21): `npm run build`, what a
// host runs, passes --deploy, and a config left over from a dev run is taken out of public/ before the host publishes it.
if (process.argv.includes("--deploy")) {
  rmSync(new URL("public/admin/config.yml", root), { force: true });
  console.log("left the editor's config out of what is deployed");
}

// The notes gate (Andrew, 2026-12-21): a page put straight into public/ by hand is published as it is, so one that mentions something kept
// private stops the build, named by the page, never by what it matched. The pages this build writes come from the slice, already gated.
{
  const idx = noteGateIndex(root);
  const held: string[] = [];
  const big: string[] = [];
  for (const r of pages) {
    const at = join(museum, "public", r);
    let size: number;
    try { size = lstatSync(at).size; } catch { continue; } // the editor's config, just taken out
    const is = scanFile(r, size, (n) => firstBytes(at, n), idx);
    if (is !== "clean") (is === "mentions" ? held : big).push(`public/${r}`);
  }
  if (held.length) {
    console.error(`${held.join(", ")} ${held.length === 1 ? "mentions" : "mention"} something kept private, so the site wasn't built. Edit ${held.length === 1 ? "it" : "them"}, or take ${held.length === 1 ? "it" : "them"} out of public/.`);
  }
  // Never passed over in silence: a file the gate can't read is named, and the site waits (Andrew, 2026-12-22).
  if (big.length) console.error(`${tooBig(big)}, so the site wasn't built. Make ${big.length === 1 ? "it" : "them"} smaller, or take ${big.length === 1 ? "it" : "them"} out of public/.`);
  if (held.length || big.length) process.exit(1);
}

mkdirSync(new URL("public/data/", root), { recursive: true });
const slice = publicSlice(root);
writeFileSync(new URL("public/data/museum.json", root), JSON.stringify(slice, null, 2) + "\n");
console.log(`wrote public/data/museum.json (${slice.records.length} records, ${slice.entities.length} entities)`);

// The citable spans, as static JSON: a lookup any host can serve. `mw serve` also answers /api/cite live.
const cite = createCite(slice as unknown as Slice);
writeFileSync(new URL("public/data/cite.json", root), JSON.stringify(cite.all(), null, 2) + "\n");
console.log(`wrote public/data/cite.json (${cite.keys().length} spans)`);

// The collection as a page of its own, from the slice alone; gone again when nothing is shown.
const archive = archiveHtml(slice as unknown as { museum: unknown; records: Record<string, unknown>[] });
if (archive) {
  writeFileSync(new URL("public/archive.html", root), archive);
  writeFileSync(new URL("public/archive.css", root), ARCHIVE_CSS);
  console.log("wrote public/archive.html");
} else {
  rmSync(new URL("public/archive.html", root), { force: true });
  rmSync(new URL("public/archive.css", root), { force: true });
}

// MW-OVS-018 (Andrew, 2026-12-21: "uploads out, deploy"). Held files live in media/uploads, outside public/. The host deploys public/,
// so each build copies into public/images/uploads the files a visitor may see, and no file of a record kept off the visitor view:
// none in its media list, none named for it (its id, in any case, then anything but a letter or digit).
const shownIds = new Set(slice.records.map((r) => String((r as { id?: unknown }).id)));
const recordsDir = new URL("src/model/records/", root);
const hidden = (existsSync(recordsDir) ? readdirSync(recordsDir).filter((f) => f.endsWith(".json")) : []).flatMap((f) => {
  try {
    const r = JSON.parse(readFileSync(new URL(f, recordsDir), "utf8")) as { id?: unknown; media?: unknown };
    return shownIds.has(String(r.id)) ? [] : [{ id: String(r.id ?? ""), files: (Array.isArray(r.media) ? r.media : []).map((m) => String(m).split(/[\\/]/).pop()!.toLowerCase()) }];
  } catch {
    return [];
  }
});
const namedFor = (name: string, id: string) => !!id && name.toLowerCase().startsWith(id.toLowerCase()) && !/[\p{L}\p{N}]/u.test(name.charAt(id.length));
const isHidden = (name: string) => hidden.some((h) => h.files.includes(name.toLowerCase()) || namedFor(name, h.id));
const held = new URL("media/uploads/", root);
const served = new URL("public/images/uploads/", root);
if (existsSync(held)) {
  mkdirSync(served, { recursive: true });
  let copied = 0;
  let kept = 0;
  // MW-OVS-029/030: only plain files are copied. A link is never followed (git keeps links and a pull brings them; the target may be a
  // hidden record's file, or anything on the computer that builds), and a folder is passed over rather than stopping the build.
  const entry = (f: string) => {
    try {
      return lstatSync(new URL(f, held));
    } catch {
      return undefined;
    }
  };
  const plain = (f: string) => !!entry(f)?.isFile();
  for (const f of readdirSync(held)) {
    if (f.startsWith(".")) continue;
    if (!plain(f)) continue;
    if (isHidden(f)) kept++;
    else (copyFileSync(new URL(f, held), new URL(f, served)), copied++);
  }
  // public/images/uploads is the build's own copy here (git ignores it), so a hidden record's file is taken out of it, wherever it came from.
  // An earlier build may have copied a link's target under the link's name: that copy goes too.
  for (const f of readdirSync(served)) if (isHidden(f) || (entry(f) && !plain(f))) rmSync(new URL(f, served), { recursive: true, force: true });
  // MW-OVS-032: the build never puts a link here, so any link in this folder (or a folder in it: a committed sub/index.html that is a link)
  // came from elsewhere and could hand the host a hidden file or one outside the museum. Links go; real files are left alone.
  const dropLinks = (at: URL) => {
    for (const f of readdirSync(at)) {
      const p = new URL(encodeURIComponent(f), at);
      const st = lstatSync(p);
      if (st.isSymbolicLink()) rmSync(p, { force: true });
      else if (st.isDirectory()) dropLinks(new URL(`${encodeURIComponent(f)}/`, at));
    }
  };
  dropLinks(served);
  console.log(`copied ${copied} held file${copied === 1 ? "" : "s"} into public/images/uploads${kept ? `; ${kept} kept back (records off the visitor view)` : ""}`);
} else if (existsSync(served)) {
  const exposed = readdirSync(served).filter(isHidden).length;
  if (exposed) console.warn(`warning: ${exposed} file${exposed === 1 ? "" : "s"} of records kept off the visitor view sit in public/images/uploads, which the host publishes. Move the museum's uploads (Desk, Site: "Move uploads out of public/") to stop that.`);
}
