/**
 * What the museum keeps private but that sits in its git history: Both Stand
 * entries the owner has not released (or that have a sealed side) and records
 * marked private. The public site never shows them, but the repository and
 * its export carry them verbatim, so a copy that leaves the owner's hands
 * must be checked (independent privacy attack, 2026-12-18, findings 2 and 4).
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { listedAs } from "../publicfiles.ts";

export type Withheld = { pairs: string[]; records: string[]; heldBack: string[] };

const files = (dir: string, folder: string) => (existsSync(join(dir, folder)) ? readdirSync(join(dir, folder)).filter((f) => f.endsWith(".json")).map((f) => `${folder}/${f}`) : []);
const read = (dir: string, rel: string): Record<string, unknown> | undefined => { try { return JSON.parse(readFileSync(join(dir, rel), "utf8")); } catch { return undefined; } };

export function withheld(dir: string): Withheld {
  const pairs = files(dir, "src/model/both-stand").filter((f) => {
    const b = read(dir, f) as { released?: boolean; sealed_sides?: string[]; claim_a?: { span?: string }; claim_b?: { span?: string } } | undefined;
    if (!b) return true; // unreadable: not shared
    const sealed = (b.sealed_sides?.length ?? 0) > 0 || [b.claim_a, b.claim_b].some((c) => String(c?.span ?? "").startsWith("sealed:"));
    return !(b.released === true && !sealed);
  });
  const records = files(dir, "src/model/records").filter((f) => read(dir, f)?.visibility === "private");
  // Unverified records with no visibility of their own are held off the visitor view (ruling 2026-12-20); a public repository would publish them all the same (retest of 15c0a7e).
  const heldBack = files(dir, "src/model/records").filter((f) => { const r = read(dir, f); return !!r && r.visibility === undefined && r.status !== "verified" && r.status !== "not-held"; });
  return { pairs, records, heldBack };
}

export const anyWithheld = (w: Withheld) => w.pairs.length + w.records.length + w.heldBack.length > 0;

/** Plain words for what would be shared. */
export function describeWithheld(w: Withheld): string {
  const parts = [w.pairs.length ? `${w.pairs.length} Both Stand entr${w.pairs.length === 1 ? "y" : "ies"} you have not released or that ${w.pairs.length === 1 ? "has" : "have"} a sealed side` : "", w.records.length ? `${w.records.length} record${w.records.length === 1 ? "" : "s"} you marked private` : "", w.heldBack.length ? `${w.heldBack.length} unverified record${w.heldBack.length === 1 ? "" : "s"} kept off the visitor view` : ""].filter(Boolean);
  return parts.join(" and ");
}

export type Visibility = "public" | "private" | "unknown";

/** Is this GitHub repository open to anyone? Asked of GitHub with no sign-in: a repository that answers is public. Anything that is not GitHub, or does not answer, is unknown. */
export async function repoVisibility(repo: string): Promise<Visibility> {
  const m = /^([\w.-]+)\/([\w.-]+)$/.exec(repo) ?? /^https:\/\/github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/.exec(repo);
  if (!m) return /^(\/|\.{1,2}\/|[A-Za-z]:[\\/]|file:)/.test(repo) ? "private" : "unknown"; // a folder on this computer is no one's public repository
  try {
    const r = await fetch(`https://api.github.com/repos/${m[1]}/${m[2]}`, { headers: { accept: "application/vnd.github+json", "user-agent": "museumwright" }, signal: AbortSignal.timeout(6000) });
    if (r.status === 200) return (await r.json() as { private?: boolean }).private === false ? "public" : "private";
    return r.status === 404 ? "private" : "unknown";
  } catch {
    return "unknown";
  }
}

/** A file name that belongs to this record: its id, in any case, followed by anything but a letter or digit (MW-OVS-021: "r-0002 copy.txt", "R-0002_back.jpg"). */
export const namedFor = (name: string, id: string) => name.toLowerCase().startsWith(id.toLowerCase()) && !/[\p{L}\p{N}]/u.test(name.charAt(id.length));

/** Where held files can be: media/uploads (since MW-OVS-018) and public/images/uploads (the build's copy, or a museum not yet moved). */
const UPLOAD_FOLDERS = ["media/uploads", "public/images/uploads"];

const cache = new Map<string, { sig: string; files: Set<string>; at: number }>();
/** MW-OVS-025: the collection is statted at most once a second; the Desk's own writes clear the cache at once (forgetHidden). */
const RECHECK_MS = 1000;
export const forgetHidden = (dir: string) => void cache.delete(dir);

/**
 * The files of the records a visitor may not see (marked private, or unverified and held off): each one's own media and anything in
 * public/images/uploads named for it (intake writes <id>.<ext> there). Holding a record off the visitor view hid its JSON, not its
 * file (MW-OVS-018). Paths are relative to the museum, with forward slashes. Worked out again only when a record file or an upload
 * changes (names, sizes and modified times), so the box doesn't re-read every record on every request (MW-OVS-022), and that is
 * looked at no more than once a second, or at once after a Desk write (MW-OVS-025). A file named for a record is also judged on every
 * request from that one record's file (namedForHidden), so a record just made private hides its upload at once.
 */
export function hiddenFiles(dir: string, w?: Withheld): Set<string> {
  if (w) return findHidden(dir, w);
  const hit = cache.get(dir);
  const now = Date.now();
  if (hit && now - hit.at < RECHECK_MS) return hit.files;
  const sig = signature(dir);
  if (hit && hit.sig === sig) { hit.at = now; return hit.files; }
  const files = findHidden(dir, withheld(dir));
  cache.set(dir, { sig, files, at: now });
  return files;
}

/** Hidden by the same rule as withheld(): marked private, or unverified with no visibility of its own. */
const isHiddenRecord = (r: Record<string, unknown>) => r.visibility === "private" || (r.visibility === undefined && r.status !== "verified" && r.status !== "not-held");

/**
 * MW-OVS-025: is a file of this name one of a hidden record's, judged from that one record's file alone, on every request (no cache).
 * Covers names made from an id ("r-0002.txt", "R-0002 copy.txt"): the id is the name's leading run of letters, digits and hyphens,
 * shortened a hyphen at a time until a record file of that name is found.
 */
export function namedForHidden(dir: string, name: string): boolean {
  const run = /^[\p{L}\p{N}-]+/u.exec(name)?.[0] ?? "";
  for (let id = run.toLowerCase(); id; id = id.includes("-") ? id.slice(0, id.lastIndexOf("-")) : "") {
    const r = read(dir, `src/model/records/${id}.json`);
    if (!r) continue;
    return isHiddenRecord(r) && namedFor(name, String(r.id ?? id));
  }
  return false;
}

function signature(dir: string): string {
  const parts: string[] = [];
  for (const folder of ["src/model/records", ...UPLOAD_FOLDERS]) {
    const at = join(dir, folder);
    if (!existsSync(at)) continue;
    for (const n of readdirSync(at)) {
      try {
        const st = statSync(join(at, n));
        parts.push(`${folder}/${n}:${st.size}:${st.mtimeMs}`);
      } catch {
        parts.push(`${folder}/${n}:?`);
      }
    }
  }
  return parts.join("\n");
}

function findHidden(dir: string, w: Withheld): Set<string> {
  const out = new Set<string>();
  const folders = UPLOAD_FOLDERS.map((u) => ({ u, names: existsSync(join(dir, u)) ? readdirSync(join(dir, u)) : [] }));
  for (const f of [...w.records, ...w.heldBack]) {
    const r = read(dir, f);
    const id = String(r?.id ?? "");
    for (const m of Array.isArray(r?.media) ? (r!.media as unknown[]) : []) {
      if (typeof m !== "string" || !m) continue;
      for (const path of listedAs(m)) {
        out.add(path);
        // The same file under either uploads folder: the one it lives in and the build's copy (or a museum's file from before the move).
        const name = path.split("/").pop()!;
        for (const { u } of folders) out.add(`${u}/${name}`);
      }
    }
    if (id) for (const { u, names } of folders) for (const n of names) if (namedFor(n, id)) out.add(`${u}/${n}`);
  }
  return out;
}
