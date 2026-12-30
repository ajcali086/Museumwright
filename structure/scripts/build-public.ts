/**
 * Writes the public slice (scripts/lib/public.ts) to public/data/museum.json,
 * for whatever render reads it. Run by `npm run build`, after the model check.
 */
import { copyFileSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ARCHIVE_CSS, archiveHtml } from "./lib/archive.ts";
import { createCite, type Slice } from "./lib/cite.ts";
import { namesKept } from "./lib/notescan.ts";
import { noteGateIndex, publicSlice } from "./lib/public.ts";
import { checkPublic, listedNames, oddFiles, publicFiles, sayRefused, sinceChecked } from "./lib/publicfiles.ts";
import { asShipped } from "./lib/shipped.ts";

const root = new URL("../", import.meta.url);
const museum = fileURLToPath(root);
const stop = (said: string[]) => { if (said.length) { console.error(said.join("\n")); process.exit(1); } };
const NOT_BUILT = "so the site wasn't built";
// First of all, before anything is read, written or cleared: a pipe or a device anywhere the build looks, and a link in public/ that leads
// out of it, at any depth (S1, first after #118). Links in public/images/uploads are the build's to take out, and it does that next.
stop(sayRefused({ odd: oddFiles(museum) }, NOT_BUILT));
const listed = publicFiles(museum, "cleared");
stop(sayRefused({ links: listed.links, odd: listed.odd }, NOT_BUILT));

// The editor's config (public/admin/config.yml, written by `npm run dev`) is never deployed (Andrew, 2026-12-21): `npm run build`, what a
// host runs, passes --deploy, and a config left over from a dev run is taken out of public/ before the host publishes it.
if (process.argv.includes("--deploy")) {
  rmSync(new URL("public/admin/config.yml", root), { force: true });
  console.log("left the editor's config out of what is deployed");
}

// The notes gate (Andrew, 2026-12-21): a page put straight into public/ by hand is published as it is, so one that mentions something kept
// private stops the build, named by the page, never by what it matched. The pages this build writes come from the slice, already gated.
const checked = checkPublic(museum, noteGateIndex(root), "cleared", asShipped, publicFiles(museum, "cleared"));
{
  const held = checked.mentions;
  // Never passed over in silence: a file the gate can't read is named, and the site waits (Andrew, 2026-12-22).
  stop([
    held.length ? `${held.join(", ")} ${held.length === 1 ? "mentions" : "mention"} something kept private, so the site wasn't built. Edit ${held.length === 1 ? "it" : "them"}, or take ${held.length === 1 ? "it" : "them"} out of public/.` : "",
    ...sayRefused({ ...checked, mentions: [] }, NOT_BUILT),
  ].filter(Boolean));
}

// MW-OVS-032: the build never puts a link in public/images/uploads, so any link there (or in a folder in it) came from elsewhere and could
// hand the host a hidden file or one outside the museum. Links go, before anything is copied there: a copy onto a link would be written
// through it, over the file it leads to (Chief's V2 of #119). Real files are left alone.
const dropLinks = (at: string) => {
  if (!existsSync(at)) return;
  for (const e of readdirSync(at, { withFileTypes: true })) {
    if (e.isSymbolicLink()) rmSync(join(at, e.name), { force: true });
    else if (e.isDirectory()) dropLinks(join(at, e.name));
  }
};
dropLinks(join(museum, "public/images/uploads"));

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
const recordsDir = join(museum, "src/model/records");
const listedByShown = new Set(slice.records.flatMap((r) => { const m = (r as { media?: unknown }).media; return (Array.isArray(m) ? m : []).flatMap((x) => listedNames(x).map((n) => n.toLowerCase())); }));
const hidden = (existsSync(recordsDir) ? readdirSync(recordsDir).filter((f) => f.endsWith(".json")) : []).flatMap((f) => {
  try {
    const r = JSON.parse(readFileSync(join(recordsDir, f), "utf8")) as { id?: unknown; media?: unknown };
    // One shown with no values may have a photograph left out for its file name: that file stays back too, unless something shown lists it.
    if (shownIds.has(String(r.id))) return [{ id: "", files: (Array.isArray(r.media) ? r.media : []).flatMap((m) => listedNames(m).map((n) => n.toLowerCase())).filter((n) => !listedByShown.has(n)) }];
    return [{ id: String(r.id ?? ""), files: (Array.isArray(r.media) ? r.media : []).flatMap((m) => listedNames(m).map((n) => n.toLowerCase())) }];
  } catch {
    return [];
  }
});
const namedFor = (name: string, id: string) => !!id && name.toLowerCase().startsWith(id.toLowerCase()) && !/[\p{L}\p{N}]/u.test(name.charAt(id.length));
// A file whose name names a record kept back, or one retired, stays back too, unless a shown record lists it (Chief's V2 of #134).
const ids = noteGateIndex(root);
const isHidden = (name: string) => hidden.some((h) => h.files.includes(name.toLowerCase()) || namedFor(name, h.id)) || (!listedByShown.has(name.toLowerCase()) && namesKept(name, ids));
// Joined as paths, never as addresses: in an address, #, ? and % in a file's name mean something else, so it was another file, or none
// (Chief's re-V2 of #119).
const held = join(museum, "media/uploads");
const served = join(museum, "public/images/uploads");
if (existsSync(held)) {
  mkdirSync(served, { recursive: true });
  let copied = 0;
  let kept = 0;
  // MW-OVS-029/030: only plain files are copied. A link is never followed (git keeps links and a pull brings them; the target may be a
  // hidden record's file, or anything on the computer that builds), and a folder is passed over rather than stopping the build.
  const entry = (f: string) => {
    try {
      return lstatSync(join(held, f));
    } catch {
      return undefined;
    }
  };
  const plain = (f: string) => !!entry(f)?.isFile();
  for (const f of readdirSync(held)) {
    if (f.startsWith(".")) continue;
    if (!plain(f)) continue;
    if (isHidden(f)) kept++;
    else {
      const was = entry(f)!;
      copyFileSync(join(held, f), join(served, f));
      const now = entry(f);
      if (!now?.isFile() || now.ino !== was.ino || now.dev !== was.dev) {
        rmSync(join(served, f), { force: true });
        stop(sayRefused({ changed: [`media/uploads/${f}`] }, NOT_BUILT));
      }
      copied++;
    }
  }
  // public/images/uploads is the build's own copy here (git ignores it), so a hidden record's file is taken out of it, wherever it came from.
  // An earlier build may have copied a link's target under the link's name: that copy goes too.
  for (const f of readdirSync(served)) if (isHidden(f) || (entry(f) && !plain(f))) rmSync(join(served, f), { recursive: true, force: true });
  console.log(`copied ${copied} held file${copied === 1 ? "" : "s"} into public/images/uploads${kept ? `; ${kept} kept back (records off the visitor view)` : ""}`);
} else if (existsSync(served)) {
  const exposed = readdirSync(served).filter(isHidden).length;
  if (exposed) console.warn(`warning: ${exposed} file${exposed === 1 ? "" : "s"} of records kept off the visitor view sit in public/images/uploads, which the host publishes. Move the museum's uploads (Desk, Site: "Move uploads out of public/") to stop that.`);
}

// Last of all: what the host will publish is what was checked. Anything swapped, added or edited while the build ran stops it here.
stop(sayRefused(sinceChecked(museum, checked.pins), NOT_BUILT));
