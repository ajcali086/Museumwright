// This file is copied byte for byte to structure/scripts/lib/publicfiles.ts (a museum cannot import from the program); a test keeps them identical.
/**
 * What stands in public/, for the site build and the push check alike, so the two can't disagree. The host publishes public/ as it is, and
 * git carries links: a link there can publish a private photograph, a hidden record or a file outside the museum, and the build would write
 * its own files, or clear old ones, through a link that stands in their place. No link is ever followed here, at any depth. One that stays
 * inside public/ is left alone (what it opens is judged under its own name); any other is refused, by its name. So is anything that is
 * neither a file nor a folder (a pipe, a socket, a device): it can't be checked, and opening one waits for ever.
 */
import { closeSync, constants, fstatSync, lstatSync, openSync, readdirSync, readSync, realpathSync, statSync, type Stats } from "node:fs";
import { join, sep } from "node:path";
import { namesKept, scanFile, tooBig, type NoteIndex } from "./notescan.ts";

/** Files in public/ the build writes itself, from the slice the notes gate has already run over. */
const GENERATED = new Set(["data/museum.json", "data/cite.json", "archive.html", "archive.css"]);
const UPLOADS = "images/uploads";
/** Where the build writes or clears files: never a link, wherever it leads. (A Mac or Windows disk takes "Data" for "data".) */
const BUILDS_OWN = new Set([...GENERATED, "data", "images", UPLOADS, "admin", "admin/config.yml"]);
export const buildsOwn = (rel: string) => BUILDS_OWN.has(rel.toLowerCase());
export const inUploads = (rel: string) => rel.toLowerCase().startsWith(`${UPLOADS}/`);
/** A path under public/ (with "/"), hand-written unless the build writes it or a photograph's file was put there. */
export const isHandWritten = (rel: string) => !GENERATED.has(rel) && rel !== UPLOADS && !rel.startsWith(`${UPLOADS}/`);
/** The folders the build copies photographs from: a link here would put another folder's files on the site. */
export const COPIED_FROM = ["media", "media/uploads"];
/** What the build and the push read beside public/. */
const READ_TOO = ["src", "meta", "packs", "media", "private"];

/**
 * What a record's media path can name: the file so spelled, and the one it opens when read as an address (`scan%20one.jpg` is "scan one.jpg",
 * and # or ? ends the name). Records have been written both ways, so a hidden record holds back both, and a check looks at both.
 */
export function listedAs(path: unknown): string[] {
  const p = String(path ?? "").replace(/\\/g, "/").replace(/^(?:\.\/)+/, "");
  const address = p.split(/[#?]/)[0].replace(/(?:%[0-9a-f]{2})+/gi, (x) => { try { return decodeURIComponent(x); } catch { return x; } }).replace(/\\/g, "/");
  return [...new Set([p, address])].filter((x) => x && !x.endsWith("/"));
}
/** The file names of those, without their folders. */
export const listedNames = (path: unknown): string[] => [...new Set(listedAs(path).map((p) => p.split("/").pop()!))];
/** Those that are files in the museum. */
export const listedFiles = (museum: string, path: unknown): string[] => listedAs(path).map((p) => join(museum, p)).filter((at) => { try { return statSync(at).isFile(); } catch { return false; } });

/** Paths from the museum's root. `links`: refused links. `odd`: neither a file nor a folder, or a folder that can't be read. */
export type Refused = { links: string[]; odd: string[] };
const stat = (at: string): Stats | undefined => { try { return lstatSync(at); } catch { return undefined; } };

/** Pipes, sockets and devices (or links to one) where the museum keeps what the build and the push read. */
export function oddFiles(museum: string, folders = READ_TOO): string[] {
  const odd: string[] = [];
  const walk = (rel: string) => {
    let names;
    try { names = readdirSync(join(museum, rel), { withFileTypes: true }); } catch { return; }
    for (const e of names) {
      const r = `${rel}/${e.name}`;
      if (e.isDirectory()) walk(r);
      else if (!e.isFile()) {
        let st: Stats | undefined;
        try { st = statSync(join(museum, r)); } catch { continue; } // a dead link: reads as missing
        if (!st.isFile() && !st.isDirectory()) odd.push(r);
      }
    }
  };
  for (const f of folders) walk(f);
  return odd;
}

/**
 * `pages`: the hand-written files, by path under public/. `uploads: "cleared"` is the build's: it takes the links out of
 * public/images/uploads itself before it copies anything there (MW-OVS-032).
 */
export function publicFiles(museum: string, uploads: "refused" | "cleared" = "refused"): Refused & { pages: string[] } {
  const root = join(museum, "public");
  const pages: string[] = [], links = COPIED_FROM.filter((f) => stat(join(museum, f))?.isSymbolicLink()), odd: string[] = [];
  const st = stat(root);
  if (!st) return { pages, links, odd };
  if (st.isSymbolicLink()) return { pages, links: [...links, "public"], odd };
  const top = realpathSync(root);
  const staysInside = (at: string) => { try { const to = realpathSync(at); const s = statSync(to); return to.startsWith(top + sep) && (s.isFile() || s.isDirectory()); } catch { return false; } };
  const walk = (rel: string) => {
    let names: string[];
    try { names = readdirSync(join(root, rel)); } catch { odd.push(rel ? `public/${rel}` : "public"); return; }
    for (const n of names) {
      const r = rel ? `${rel}/${n}` : n;
      const st = stat(join(root, r));
      if (!st) continue; // gone since
      if (st.isSymbolicLink()) {
        if (inUploads(r) ? uploads === "refused" : buildsOwn(r) || !staysInside(join(root, r))) links.push(`public/${r}`);
      } else if (st.isDirectory()) walk(r);
      else if (!st.isFile()) odd.push(`public/${r}`);
      else if (isHandWritten(r)) pages.push(r);
    }
  };
  walk("");
  return { pages, links, odd };
}

const sameFile = (a: Stats, b: Stats) => a.dev === b.dev && a.ino === b.ino && a.size === b.size && a.mtimeMs === b.mtimeMs;
const pin = (s: Stats) => `${s.dev}|${s.ino}|${s.size}|${s.mtimeMs}`;
/**
 * Opens one listed file and nothing else, then hands it to `use`: undefined if what stands at that path is no longer the plain file it was, or
 * a folder above it is now a link. Judged by where the path really leads, not by how it is spelled, before and after the opening; and
 * it is read from the open file, so a swap made meanwhile changes nothing that was read.
 */
function withFile<T>(root: string, rel: string, use: (st: Stats, read: (n?: number) => Uint8Array) => T): { value: T; pin: string } | undefined {
  let fd: number | undefined;
  try {
    const at = join(root, rel), real = join(realpathSync(root), rel);
    const stands = () => { if (realpathSync(at) !== real) return undefined; const s = lstatSync(at); return s.isFile() ? s : undefined; };
    const before = stands();
    if (!before) return undefined;
    fd = openSync(at, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)); // a pipe put there meanwhile opens at once
    const st = fstatSync(fd), open = fd;
    const now = stands();
    if (!st.isFile() || !sameFile(st, before) || !now || !sameFile(st, now)) return undefined;
    const value = use(st, (n = st.size) => {
      const b = Buffer.alloc(Math.min(n, st.size));
      let got = 0;
      for (let k; got < b.length && (k = readSync(open, b, got, b.length - got, got)) > 0; ) got += k;
      return b.subarray(0, got);
    });
    return sameFile(fstatSync(fd), st) ? { value, pin: pin(st) } : undefined;
  } catch {
    return undefined;
  } finally {
    if (fd !== undefined) closeSync(fd);
  }
}

/** What the check of public/ found, by path from the museum's root. `changed`: a page that was swapped or edited while it was looked at. */
export type PublicCheck = Refused & { mentions: string[]; big: string[]; changed: string[] };
/** The links and odd files, then the notes gate over every hand-written page. `own(path, read)`: the program's own file, unchanged, is clean. */
export function checkPublic(museum: string, idx: NoteIndex, uploads: "refused" | "cleared", own?: (path: string, read: () => Uint8Array) => boolean, listed = publicFiles(museum, uploads)): PublicCheck & { pins: Map<string, string> } {
  const { pages, links, odd } = listed;
  const out = { links, odd, mentions: [] as string[], big: [] as string[], changed: [] as string[], pins: new Map<string, string>() };
  for (const r of pages) {
    const path = `public/${r}`;
    const seen = withFile(join(museum, "public"), r, (st, read) => (own && st.size <= 8 << 20 && own(path, read) ? "clean" : namesKept(r, idx) ? "mentions" : scanFile(r, st.size, read, idx))); // its name is its address
    if (!seen) { if (stat(join(museum, path))) out.changed.push(path); continue; } // one that is gone is not published
    out.pins.set(path, seen.pin);
    if (seen.value !== "clean") (seen.value === "mentions" ? out.mentions : out.big).push(path);
  }
  return out;
}
/** Is public/ still what was checked? Looked at again when the build is done, for what was swapped, added or edited since. */
export function sinceChecked(museum: string, pins: Map<string, string>): Refused & { changed: string[] } {
  const { pages, links, odd } = publicFiles(museum);
  return { links, odd, changed: pages.map((r) => `public/${r}`).filter((p) => { const s = stat(join(museum, p)); return s && pins.get(p) !== pin(s); }) };
}

const some = (names: string[]) => `${names.slice(0, 12).join(", ")}${names.length > 12 ? ` (and ${names.length - 12} more)` : ""}`;
/** What to say of each kind, one sentence each: by its name only, never where a link leads or what a page matched. `so`: what didn't happen. */
export function sayRefused(c: Partial<PublicCheck>, so: string): string[] {
  const { links = [], odd = [], changed = [], big = [] } = c;
  const it = (l: string[]) => (l.length === 1 ? "it" : "them");
  return [
    links.length ? `${some(links)} ${links.length === 1 ? "is a link that leads" : "are links that lead"} out of public/, or nowhere, or ${links.length === 1 ? "stands" : "stand"} where the build puts or takes its own files, ${so}. Take ${it(links)} out, or put the real file or folder there.` : "",
    odd.length ? `${some(odd)} ${odd.length === 1 ? "isn't a file or a folder" : "aren't files or folders"} that can be read (a pipe or a device, say), ${so}. Take ${it(odd)} out of the museum.` : "",
    changed.length ? `${some(changed)} changed while ${changed.length === 1 ? "it was" : "they were"} being checked, ${so}. Try again.` : "",
    big.length ? `${tooBig(big.slice(0, 12))}${big.length > 12 ? ` (and ${big.length - 12} more)` : ""}, ${so}. Make ${it(big)} smaller, or take ${it(big)} out of public/.` : "",
  ].filter(Boolean);
}
