/**
 * Writes the public slice (scripts/lib/public.ts) to public/data/museum.json,
 * for whatever render reads it. Run by `npm run build`, after the model check.
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { ARCHIVE_CSS, archiveHtml } from "./lib/archive.ts";
import { createCite, type Slice } from "./lib/cite.ts";
import { publicSlice } from "./lib/public.ts";

const root = new URL("../", import.meta.url);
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
