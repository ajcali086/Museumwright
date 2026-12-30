/**
 * PDFs, Word files, zips and the like in public/ (Andrew, 2026-12-30). What they hold is packed, so the notes gate can't read it: a push stops
 * and names each one until the owner approves that file, and stops again if the file changes. An approval is for one path and one exact
 * content (git's own hash of it, in the commit that goes). It is kept on this computer, outside the museum, so no commit, copy or backup
 * can bring one along.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { stateDirFor } from "./serve/auth.ts";

export type PackedFile = { path: string; hash: string };

const NAMED = /\.(?:pdf|do[ct][xm]?|rtf|xl[st][xmb]?|xlam|pp[ts][xm]?|pot[xm]?|od[tspgbf]|ot[tspg]|pages|numbers|key|epub|mobi|azw3?|xps|oxps|zipx?|cb[zr7]|jar|7z|rar|tar|t?gz|tgz|t?bz2?|tbz2?|t?xz|txz|t?zst|lzh|lzma|cab|iso|dmg|svgz)$/i;
const STARTS = /^(?:PK(?:\x03\x04|\x05\x06|\x07\x08)|\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1|\{\\rtf|\x1f\x8b|7z\xbc\xaf\x27\x1c|Rar!\x1a\x07|BZh[1-9](?:1AY&SY|\x17rE8P\x90)|\xfd7zXZ\0|\x28\xb5\x2f\xfd|MSCF\0\0\0\0)/;
/** By its name, or by what is in it whatever it is called: a PDF may begin a little way in, and a zip is read from its end. */
export function isPacked(name: string, bytes: Uint8Array): boolean {
  if (NAMED.test(name)) return true;
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (STARTS.test(b.toString("latin1", 0, 16)) || b.subarray(0, 1029).includes("%PDF-") || b.toString("latin1", 257, 262) === "ustar") return true;
  for (let at = b.lastIndexOf("PK\x05\x06", undefined, "latin1"), least = Math.max(0, b.length - 22 - 0xffff); at >= least; at = at ? b.lastIndexOf("PK\x05\x06", at - 1, "latin1") : -1)
    if (at + 22 <= b.length && at + 22 + b.readUInt16LE(at + 20) <= b.length && b.readUInt32LE(at + 12) + b.readUInt32LE(at + 16) <= at) return true;
  return false;
}

/** Each one in public/, in this commit: every file there, the photographs' folder too. */
export function packedIn(dir: string, commit: string): PackedFile[] {
  const git = (args: string[], input?: string) => execFileSync("git", ["--no-replace-objects", ...args], { cwd: dir, input, maxBuffer: 1 << 30, stdio: ["pipe", "pipe", "pipe"] });
  const out: PackedFile[] = [];
  let some: PackedFile[] = [], bytes = 0;
  const look = () => {
    if (!some.length) return;
    const all = git(["cat-file", "--batch"], some.map((f) => f.hash).join("\n") + "\n");
    let at = 0;
    for (const f of some) {
      const end = all.indexOf(10, at), size = Number(/ blob (\d+)$/.exec(all.toString("latin1", at, end))?.[1] ?? NaN);
      if (!Number.isInteger(size)) throw new Error(`${f.path} can't be read from the museum's saved history.`);
      if (isPacked(f.path, all.subarray(end + 1, end + 1 + size))) out.push(f);
      at = end + size + 2;
    }
    some = []; bytes = 0;
  };
  for (const l of git(["ls-tree", "-r", "-l", "-z", "--full-tree", commit, "--", "public"]).toString().split("\0")) {
    const m = /^100\d+ blob (\S+) +(\d+)\t([\s\S]+)$/.exec(l);
    if (!m) continue; // links, and other repositories, are refused by the check of what would be published
    const f = { path: m[3], hash: m[1] }, size = Number(m[2]);
    if (size > 256 << 20) { out.push(f); continue; } // too big to look into: the owner says
    if (bytes + size > 64 << 20) look();
    some.push(f); bytes += size;
  }
  look();
  return out.sort((a, b) => (a.path < b.path ? -1 : 1));
}

const file = (state: string) => join(state, "approved-files.json");
/** Path → the content approved there. A list that can't be read approves nothing. */
function approved(state: string): Map<string, string> {
  try {
    const x: unknown = JSON.parse(readFileSync(file(state), "utf8"));
    return new Map((Array.isArray(x) ? x : []).filter((r): r is PackedFile => typeof r?.path === "string" && typeof r?.hash === "string").map((r) => [r.path, r.hash]));
  } catch { return new Map(); }
}
/** Those the owner hasn't approved as they now stand. */
export function packedWaiting(dir: string, commit: string, state = stateDirFor(dir)): PackedFile[] {
  const ok = approved(state);
  return packedIn(dir, commit).filter((f) => ok.get(f.path) !== f.hash);
}
/** The owner has looked at this file, and it may go as it is. A later version of it needs a word of its own. */
export function approvePacked(dir: string, f: PackedFile, state = stateDirFor(dir)): void {
  const ok = approved(state).set(f.path, f.hash);
  mkdirSync(state, { recursive: true, mode: 0o700 });
  const tmp = `${file(state)}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify([...ok].map(([path, hash]) => ({ path, hash })), null, 2) + "\n", { mode: 0o600 });
  renameSync(tmp, file(state));
}

export const describePacked = (files: PackedFile[]) =>
  `Museumwright can't read inside ${files.length === 1 ? "this file" : "these files"} in the public folder, so it can't tell whether ${files.length === 1 ? "it holds" : "they hold"} something you keep private: ${files.map((f) => f.path).join(", ")}. Nothing was sent. Look at ${files.length === 1 ? "it" : "each one"}, then approve it, or take it out of the public folder and commit that.`;
