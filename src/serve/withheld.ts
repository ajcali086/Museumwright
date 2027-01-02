/**
 * What the museum keeps private but that sits in its git history: Both Stand
 * entries the owner has not released (or that have a sealed side) and records
 * marked private. The public site never shows them, but the repository and
 * its export carry them verbatim, so a copy that leaves the owner's hands
 * must be checked (independent privacy attack, 2026-12-18, findings 2 and 4).
 */
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { lessWorth } from "../notescan.ts";
import { listedAs } from "../publicfiles.ts";

export type Withheld = { pairs: string[]; records: string[]; heldBack: string[] };

const PAIRS = "src/model/both-stand", RECORDS = "src/model/records";
const files = (dir: string, folder: string) => (existsSync(join(dir, folder)) ? readdirSync(join(dir, folder)).filter((f) => f.endsWith(".json")).map((f) => `${folder}/${f}`) : []);
const read = (dir: string, rel: string): Record<string, unknown> | undefined => { try { return JSON.parse(readFileSync(join(dir, rel), "utf8")); } catch { return undefined; } };

type Row = Record<string, unknown> | undefined;
/** A Both Stand entry the owner has not released, or with a sealed side. One that can't be read counts. */
function pairKept(row: Row): boolean {
  const b = row as { released?: boolean; sealed_sides?: string[]; claim_a?: { span?: string }; claim_b?: { span?: string } } | undefined;
  if (!b) return true; // unreadable: not shared
  const sealed = (b.sealed_sides?.length ?? 0) > 0 || [b.claim_a, b.claim_b].some((c) => String(c?.span ?? "").startsWith("sealed:"));
  return !(b.released === true && !sealed);
}
// Unverified records with no visibility of their own are held off the visitor view (ruling 2026-12-20); a public repository would publish them all the same (retest of 15c0a7e).
const heldOff = (r: Row) => !!r && r.visibility === undefined && r.status !== "verified" && r.status !== "not-held";

export function withheld(dir: string): Withheld {
  const pairs = files(dir, PAIRS).filter((f) => pairKept(read(dir, f)));
  const records = files(dir, RECORDS).filter((f) => read(dir, f)?.visibility === "private");
  const heldBack = files(dir, RECORDS).filter((f) => heldOff(read(dir, f)));
  return { pairs, records, heldBack };
}

/**
 * What a push of this commit would carry (MW-OVS-047): what is kept private now, on disk or in the commit, and what ever was in the saved
 * history, which goes with it. Showing something later, or deleting it, or giving its file name to something else, takes nothing out of the
 * history, so none of them lifts this (Andrew, 2026-12-28). A record that only waited to be verified counts if it went while it waited.
 * If the history can't be read this throws, and nothing is sent.
 */
export function withheldToSend(dir: string, commit: string): Withheld & { past: string[]; partly: string[] } {
  // The owner's own git settings, and any replaced commits, must not change what is seen here.
  const git = (args: string[], input?: string) => execFileSync("git", ["--no-replace-objects", "-c", "log.showRoot=true", "-c", "diff.relative=false", ...args], { cwd: dir, input, maxBuffer: 1 << 30, stdio: ["pipe", "pipe", "pipe"] });
  const ours = (p: string) => p.endsWith(".json") && [PAIRS, RECORDS].includes(p.slice(0, p.lastIndexOf("/")));
  const now = new Map<string, string>(); // path → blob, in the commit
  for (const l of git(["ls-tree", "-r", "-z", "--full-tree", commit, "--", PAIRS, RECORDS]).toString().split("\0")) {
    const m = /^\d+ blob (\S+)\t(.*)$/s.exec(l);
    if (m && ours(m[2])) now.set(m[2], m[1]);
  }
  // Every version of every file on the way to this commit, on every side of every merge (without --full-history git leaves out a side that came to nothing).
  const versions: [path: string, blob: string, deleted: boolean][] = [];
  const raw = git(["log", "--full-history", "-m", "--format=", "--raw", "-z", "--no-abbrev", "--no-renames", commit, "--", PAIRS, RECORDS]).toString().split("\0");
  for (let i = 0; i + 1 < raw.length; i++) {
    const m = /^\s*:(\d+) (\d+) (\S+) (\S+) ([A-Z])\d*$/.exec(raw[i]);
    if (!m) { if (raw[i].trim()) throw new Error("The museum's saved history can't be read in full."); continue; }
    const p = raw[++i];
    if (!ours(p)) continue;
    if (m[1] !== "000000") versions.push([p, m[3], m[5] === "D"]);
    if (m[2] !== "000000") versions.push([p, m[4], false]);
  }
  const blobs = new Map<string, Row>();
  const wanted = [...new Set([...now.values(), ...versions.map((x) => x[1])])];
  const out = wanted.length ? git(["cat-file", "--batch"], wanted.join("\n") + "\n") : Buffer.alloc(0);
  let at = 0;
  for (const h of wanted) {
    const end = out.indexOf(10, at), size = Number(/ blob (\d+)$/.exec(out.subarray(at, end).toString())?.[1] ?? NaN);
    if (!Number.isInteger(size)) throw new Error("The museum's saved history can't be read in full.");
    try { blobs.set(h, JSON.parse(out.subarray(end + 1, end + 1 + size).toString())); } catch { blobs.set(h, undefined); }
    at = end + size + 2;
  }
  const w = withheld(dir);
  const add = (to: string[], p: string) => { if (!to.includes(p)) to.push(p); };
  for (const [p, h] of now) {
    const r = blobs.get(h);
    if (p.startsWith(PAIRS)) { if (pairKept(r)) add(w.pairs, p); } else if (r?.visibility === "private") add(w.records, p); else if (heldOff(r)) add(w.heldBack, p);
  }
  const kept = new Set([...w.pairs, ...w.records]), past = new Set<string>();
  for (const [p, h, deleted] of versions) {
    const r = blobs.get(h);
    if (!kept.has(p) && (p.startsWith(PAIRS) ? pairKept(r) : !r || r.visibility === "private" || (deleted && heldOff(r)))) past.add(p);
  }
  // Shown with no values, now or in the saved history: the site leaves values out (on the record, what rests on it, or renamed photos),
  // while the repository and its history hold all of it, so once any item is shown with no values a public repository is refused.
  const partlySet = new Set(files(dir, RECORDS).filter((f) => !kept.has(f) && read(dir, f)?.visibility === "public-no-value"));
  for (const [p, h] of now) if (p.startsWith(RECORDS) && !kept.has(p) && blobs.get(h)?.visibility === "public-no-value") partlySet.add(p);
  for (const [p, h] of versions) if (p.startsWith(RECORDS) && !kept.has(p) && blobs.get(h)?.visibility === "public-no-value") partlySet.add(p);
  const partly = [...partlySet];
  return { ...w, past: [...past], partly };
}

export const anyWithheld = (w: Withheld & { past?: string[]; partly?: string[] }) => w.pairs.length + w.records.length + w.heldBack.length + (w.partly?.length ?? 0) + (w.past?.length ?? 0) > 0;

/** Plain words for what would be shared. */
export function describeWithheld(w: Withheld & { past?: string[]; partly?: string[] }): string {
  const parts = [w.pairs.length ? `${w.pairs.length} Both Stand entr${w.pairs.length === 1 ? "y" : "ies"} you have not released or that ${w.pairs.length === 1 ? "has" : "have"} a sealed side` : "", w.records.length ? `${w.records.length} record${w.records.length === 1 ? "" : "s"} you marked private` : "", w.heldBack.length ? `${w.heldBack.length} unverified record${w.heldBack.length === 1 ? "" : "s"} kept off the visitor view` : ""].filter(Boolean);
  if (w.partly?.length) parts.push(`${w.partly.length} item${w.partly.length === 1 ? "" : "s"} shown with no values, now or before, whose grade or worth may still be in the museum's files or its saved history`);
  if (w.past?.length) parts.push(`${w.past.length} item${w.past.length === 1 ? "" : "s"} you once kept private, still in its saved history`);
  return parts.length > 2 ? `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}` : parts.join(" and ");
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
  // A photograph left out of what "Show it, no values" publishes, for its file name, isn't given out either, unless something shown lists it.
  const left: string[] = [], listed = new Set<string>();
  for (const f of files(dir, RECORDS)) {
    const r = read(dir, f);
    if (!r || w.records.includes(f) || w.heldBack.includes(f) || !Array.isArray(r.media)) continue;
    const kept = lessWorth(r).row.media as unknown[];
    for (const m of r.media as unknown[]) (kept.includes(m) ? (x: string) => void listed.add(x) : (x: string) => void left.push(x))(String(m));
  }
  for (const m of left) if (!listed.has(m)) for (const p of listedAs(m)) for (const u of UPLOAD_FOLDERS) { out.add(p); if (UPLOAD_FOLDERS.some((v) => p.startsWith(`${v}/`))) out.add(`${u}/${p.split("/").pop()}`); }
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
