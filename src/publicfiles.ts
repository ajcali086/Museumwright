// This file is copied byte for byte to structure/scripts/lib/publicfiles.ts (a museum cannot import from the program); a test keeps them identical.
/**
 * What stands in public/, for the site build and the push check alike, so the two can't disagree. The host publishes public/ as it is, and
 * git carries links: a link there can publish a private photograph, a hidden record or a file outside the museum, and the build would write
 * its own files, or clear old ones, through a link that stands in their place. No link is ever followed here. One that stays inside public/
 * is left alone (what it opens is judged under its own name); any other is refused, by its name.
 */
import { existsSync, lstatSync, readdirSync, realpathSync } from "node:fs";
import { join, sep } from "node:path";

/** Files in public/ the build writes itself, from the slice the notes gate has already run over. */
const GENERATED = new Set(["data/museum.json", "data/cite.json", "archive.html", "archive.css"]);
/** Where the build writes or clears files: never a link, wherever it leads. (A Mac or Windows disk takes "Data" for "data".) */
const BUILDS_OWN = new Set([...GENERATED, "data", "images", "images/uploads", "admin", "admin/config.yml"]);
const UPLOADS = "images/uploads";
/** A path under public/ (with "/"), hand-written unless the build writes it or a photograph's file was put there. */
export const isHandWritten = (rel: string) => !GENERATED.has(rel) && rel !== UPLOADS && !rel.startsWith(`${UPLOADS}/`);

/** `pages`: the hand-written files, by path under public/. `links`: the links to refuse, by path from the museum's root. */
export function publicFiles(museum: string): { pages: string[]; links: string[] } {
  const root = join(museum, "public");
  const pages: string[] = [], links: string[] = [];
  let top: string;
  try {
    if (lstatSync(root).isSymbolicLink()) return { pages, links: ["public"] };
    top = realpathSync(root);
  } catch { return { pages, links }; }
  // With a media/uploads folder, the build takes every link out of public/images/uploads itself (MW-OVS-032).
  const cleared = existsSync(join(museum, "media/uploads"));
  const staysInside = (at: string) => { try { return realpathSync(at).startsWith(top + sep); } catch { return false; } };
  const walk = (rel: string) => {
    let names: string[];
    try { names = readdirSync(join(root, rel)); } catch { return; }
    for (const n of names) {
      const r = rel ? `${rel}/${n}` : n;
      let st;
      try { st = lstatSync(join(root, r)); } catch { continue; }
      if (st.isSymbolicLink()) {
        if (r.startsWith(`${UPLOADS}/`) && cleared) continue;
        if (BUILDS_OWN.has(r.toLowerCase()) || !staysInside(join(root, r))) links.push(`public/${r}`);
      } else if (st.isDirectory()) walk(r);
      else if (st.isFile() && isHandWritten(r)) pages.push(r);
    }
  };
  walk("");
  return { pages, links };
}
/** What to say of links that are refused. */
export const refusedLinks = (names: string[]) =>
  `${names.join(", ")} ${names.length === 1 ? "is a link that leads" : "are links that lead"} out of public/, or nowhere, or ${names.length === 1 ? "stands" : "stand"} where the build puts its own files`;
