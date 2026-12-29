/**
 * What a push would send, checked as it will be sent (Chief's V2 of #119, 2026-12-22): the commit itself, not the files on disk. The disk can
 * differ from the commit (an edit not committed yet), and can be changed between the check and the push. A commit can't: so the commit is
 * looked at, and that commit, by its hash, is what goes (`pushCommit` in git.ts). Links are judged from git's own tree and never written out.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { join, posix } from "node:path";
import { breaches, committedHiddenIn, sealedHidden, type Breach } from "./notegate.ts";
import { joinHidden, noteIndex, type HiddenText } from "./notescan.ts";
import { buildsOwn, COPIED_FROM, inUploads, isHandWritten, oddFiles } from "./publicfiles.ts";
import { stateDirFor } from "./serve/auth.ts";
import { clearUnfinished } from "./unfinished.ts";

type Entry = { mode: string; hash: string };
const run = (dir: string, args: string[], input?: string, env?: Record<string, string>) =>
  execFileSync("git", args, { cwd: dir, encoding: "utf8", maxBuffer: 1 << 30, input, stdio: ["pipe", "pipe", "pipe"], env: { ...process.env, ...env } });

/** The commit a push of main sends, or undefined when there is no main. */
export function commitToSend(dir: string): string | undefined {
  try { return run(dir, ["rev-parse", "--verify", "-q", "refs/heads/main^{commit}"]).trim(); } catch { return undefined; }
}

/** The links in a commit that would be published, or built through, and what isn't a file at all (another repository set inside public/). */
export function committedLinks(dir: string, tree: Map<string, Entry>): { links: string[]; odd: string[] } {
  const isLink = (p: string) => tree.get(p)?.mode === "120000";
  const folders = new Set<string>();
  for (const p of tree.keys()) for (let d = posix.dirname(p); d !== "." && !folders.has(d); d = posix.dirname(d)) folders.add(d);
  /** Where a path in the commit really leads, one step at a time through every link on the way; undefined if out of the museum, or nowhere. */
  const resolve = (path: string): string | undefined => {
    let todo = path.split("/"), at: string[] = [];
    for (let hops = 0; todo.length; ) {
      const step = todo.shift()!;
      if (!step || step === ".") continue;
      if (step === "..") { if (!at.length) return undefined; at.pop(); continue; }
      const here = [...at, step].join("/");
      if (isLink(here)) {
        const to = run(dir, ["cat-file", "blob", tree.get(here)!.hash]);
        if (++hops > 40 || /^(?:[\\/]|[A-Za-z]:)/.test(to)) return undefined;
        todo = [...to.split("/"), ...todo];
      } else if (tree.has(here) || folders.has(here)) at = [...at, step];
      else return undefined;
    }
    return at.join("/");
  };
  const links: string[] = [], odd: string[] = [];
  for (const [p, e] of tree) {
    const rel = p.startsWith("public/") ? p.slice(7) : undefined;
    if (e.mode === "160000" && (rel !== undefined || p === "public")) odd.push(p);
    if (e.mode !== "120000") continue;
    if (p === "public" || COPIED_FROM.includes(p.toLowerCase())) links.push(p);
    else if (rel !== undefined && (inUploads(rel) || buildsOwn(rel) || !resolve(p)?.startsWith("public/"))) links.push(p);
  }
  return { links, odd };
}

/** Where the check unpacks the commit, private records and all: Museumwright's own folder for this museum, outside it, so no backup or copy takes it in. */
export const checkRoot = (dir: string, state = stateDirFor(dir)) => join(state, "checking");
export const clearChecks = (work: string, temp?: string) => clearUnfinished(work, temp, "mw-push-");

/** Everything a push of this commit would publish that isn't cleared: as committed, and as it stands on disk. */
export function pushBreaches(dir: string, commit: string, key?: Buffer, work = checkRoot(dir)): Breach[] {
  clearChecks(work);
  // First, before anything is read: a pipe here would hold the check for ever.
  const stuck = oddFiles(dir);
  if (stuck.length) return stuck.map((id) => ({ kind: "page", id, odd: true }));
  const tree = new Map<string, Entry>();
  for (const l of run(dir, ["ls-tree", "-r", "-z", "--full-tree", commit]).split("\0")) {
    const m = /^(\d+) \w+ ([0-9a-f]+)\t([\s\S]+)$/.exec(l);
    if (m) tree.set(m[3], { mode: m[1], hash: m[2] });
  }
  const { links, odd } = committedLinks(dir, tree);
  const wanted = [...tree].filter(([p, e]) => e.mode.startsWith("100") && (/^(?:src\/model|packs)\/|^meta\/tombstones\.json$/.test(p) || (p.startsWith("public/") && isHandWritten(p.slice(7))))).map(([p]) => p);
  mkdirSync(work, { recursive: true, mode: 0o700 });
  const at = mkdtempSync(join(work, "mw-push-"));
  try {
    // Written out by git as a host's checkout would write it (not `git archive`, which leaves out what .gitattributes tells it to).
    const env = { GIT_INDEX_FILE: join(at, "index") };
    run(dir, ["read-tree", commit], undefined, env);
    const out = join(at, "museum");
    if (wanted.length) run(dir, ["checkout-index", "-z", "--stdin", `--prefix=${out}/`], wanted.join("\0") + "\0", env);
    const cut = () => { if (!existsSync(env.GIT_INDEX_FILE)) throw new Error("The check of what would be published was interrupted by another Museumwright on this museum. Nothing was sent. Try again."); };
    let sent: HiddenText;
    try { sent = committedHiddenIn(out); } catch (e) { cut(); throw e; } // a list that went with the folder isn't one the museum lacks
    const idx = noteIndex(joinHidden(sent, committedHiddenIn(dir), sealedHidden(dir, key)));
    const saved: Breach[] = [...links.map((id) => ({ kind: "page" as const, id, link: true as const })), ...odd.map((id) => ({ kind: "page" as const, id, odd: true as const })), ...breaches(out, idx)];
    // Cleared by another Museumwright meanwhile: what was read may lack records, so it proves nothing. Git wrote the index first, and a cleared folder is moved whole.
    cut();
    const disk = breaches(dir, idx);
    const same = (a: Breach) => (b: Breach) => a.kind === b.kind && a.id === b.id;
    return [...disk, ...saved.filter((s) => !disk.some(same(s))).map((s) => ({ ...s, saved: true as const }))];
  } finally {
    rmSync(at, { recursive: true, force: true, maxRetries: 3 });
  }
}
