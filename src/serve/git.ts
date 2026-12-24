/**
 * The museum's history, in git: every desk write is a commit, made on the
 * box whether or not the web is there. When it is, the same history goes to
 * GitHub and comes back from it. Plain git commands; git must be installed.
 */
import { execFileSync } from "node:child_process";
import { rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { limitMs } from "../limits.ts";

export type GitResult = { ok: boolean; out: string };

export function git(dir: string, args: string[], env: Record<string, string> = {}): GitResult {
  try {
    const out = execFileSync("git", args, { cwd: dir, encoding: "utf8", env: { ...process.env, GIT_TERMINAL_PROMPT: "0", ...env }, stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26, timeout: limitMs("git", 300_000) });
    return { ok: true, out: out.trim() };
  } catch (e) {
    const err = e as { stdout?: string; stderr?: string; message: string; code?: string };
    if (err.code === "ETIMEDOUT") return { ok: false, out: `git did not answer in ${Math.round(limitMs("git", 300_000) / 1000)} seconds, so it was stopped.` };
    return { ok: false, out: `${err.stdout ?? ""}${err.stderr ?? ""}`.trim() || err.message };
  }
}

const must = (r: GitResult, what: string) => {
  if (!r.ok) throw new Error(`${what}: ${r.out}`);
  return r.out;
};

/** The curator as git's author and committer. */
const as = (name: string) => ({
  GIT_AUTHOR_NAME: name,
  GIT_AUTHOR_EMAIL: "desk@museum.local",
  GIT_COMMITTER_NAME: name,
  GIT_COMMITTER_EMAIL: "desk@museum.local",
});

export const isRepo = (dir: string) => git(dir, ["rev-parse", "--is-inside-work-tree"]).ok;

export function initRepo(dir: string, name: string, message: string) {
  must(git(dir, ["init", "-q", "-b", "main"]), "git init");
  commitAll(dir, name, message);
}

/** What the working tree holds that the last commit doesn't (ignored files aside). */
export const dirty = (dir: string) => git(dir, ["status", "--porcelain"]).out.split("\n").filter(Boolean);

export function commitAll(dir: string, name: string, message: string): string | undefined {
  must(git(dir, ["add", "-A"]), "git add");
  if (!dirty(dir).length) return undefined;
  must(git(dir, ["commit", "-q", "-m", message], as(name)), "git commit");
  return git(dir, ["rev-parse", "--short", "HEAD"]).out;
}

/** Git holds index.lock for milliseconds; one this old was left by a git that was killed (a crash, a power cut). */
const STALE_LOCK_MS = 10_000;

/**
 * A git killed mid-command leaves .git/index.lock behind, and every later git that writes the index fails until it goes. Removed
 * only when it is old enough that no running git can be holding it. Says whether one was removed.
 */
export function clearStaleLock(dir: string): boolean {
  const g = git(dir, ["rev-parse", "--absolute-git-dir"]);
  if (!g.ok) return false;
  const lock = join(g.out, "index.lock");
  try {
    if (Date.now() - statSync(lock).mtimeMs < STALE_LOCK_MS) return false;
    rmSync(lock);
    return true;
  } catch {
    return false;
  }
}

/**
 * Back to the last commit: what a refused write leaves behind is taken away, staged or not. A write killed between `git add` and
 * `git commit` leaves its change staged; resetting the index as well as the files is what takes that away (forced kill, 2026-12-21).
 * If the reset fails, nothing more is done (cleaning alone would delete new files while edited records stayed) and the failure is
 * returned, for the owner to be told.
 */
export function discard(dir: string): GitResult {
  clearStaleLock(dir);
  const reset = git(dir, ["reset", "-q", "--hard", "HEAD"]);
  if (!reset.ok) return reset;
  return git(dir, ["clean", "-fdq"]);
}

export function log(dir: string, n = 15) {
  const r = git(dir, ["log", `-${n}`, "--format=%h%x00%an%x00%cI%x00%s"]);
  if (!r.ok || !r.out) return [];
  return r.out.split("\n").map((l) => {
    const [hash, author, date, subject] = l.split("\0");
    return { hash, author, date, subject };
  });
}

/** The remote's address: owner/name means GitHub; anything else is used as given. */
export const remoteUrl = (repo: string) => (/^[\w.-]+\/[\w.-]+$/.test(repo) ? `https://github.com/${repo}.git` : repo);

/** A token, if any, as an HTTP header for this one command: never written into the repository's config. */
const auth = (token?: string) => (token ? ["-c", `http.extraHeader=Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`] : []);

export function setRemote(dir: string, repo: string) {
  const url = remoteUrl(repo);
  if (git(dir, ["remote", "get-url", "origin"]).ok) must(git(dir, ["remote", "set-url", "origin", url]), "git remote");
  else must(git(dir, ["remote", "add", "origin", url]), "git remote");
}

export function sync(dir: string) {
  const remote = git(dir, ["remote", "get-url", "origin"]);
  const tracking = git(dir, ["rev-parse", "--verify", "-q", "refs/remotes/origin/main"]);
  const counts = tracking.ok ? git(dir, ["rev-list", "--left-right", "--count", "HEAD...origin/main"]).out.split(/\s+/).map(Number) : [];
  return {
    remote: remote.ok ? remote.out : null,
    ahead: tracking.ok ? counts[0] : null,
    behind: tracking.ok ? counts[1] : null,
  };
}

export function fetchRemote(dir: string, token?: string): GitResult {
  return git(dir, [...auth(token), "fetch", "-q", "origin", "main"]);
}

/** Take the remote's commits, only if that needs no merge: the desk never resolves a conflict by guessing. */
export function pullRemote(dir: string, token?: string): GitResult {
  const f = fetchRemote(dir, token);
  if (!f.ok) return f;
  return git(dir, ["merge", "--ff-only", "-q", "origin/main"]);
}

/** Sends the commit that was checked, by its hash, and no other, whatever main has come to mean since (Chief's V2 of #119). */
export const pushCommit = (dir: string, commit: string, token?: string): GitResult => git(dir, [...auth(token), "push", "-q", "origin", `${commit}:refs/heads/main`]);

export function pushRemote(dir: string, commit: string, token?: string): GitResult {
  const r = pushCommit(dir, commit, token);
  if (r.ok) fetchRemote(dir, token);
  return r;
}

export function cloneInto(url: string, dir: string, token?: string): GitResult {
  return git(process.cwd(), [...auth(token), "clone", "-q", "-b", "main", url, dir]);
}

/**
 * The committed museum's files written into a folder (for the shareable copy, which is scrubbed before it is packed). Links are never
 * written there: what works on that folder would follow one out of it and delete or rewrite the owner's own files (S1, 2026-12-22). Their
 * paths are returned. Asked of git, not of the disk: some computers' tar writes a link as a small file holding its target.
 */
export function extractHead(dir: string, into: string): string[] {
  const links = execFileSync("git", ["ls-tree", "-r", "-z", "--full-tree", "HEAD"], { cwd: dir, encoding: "utf8", maxBuffer: 1 << 30 }).split("\0").filter((l) => l.startsWith("120000 ")).map((l) => l.slice(l.indexOf("\t") + 1));
  const tar = execFileSync("git", ["archive", "--format=tar", "HEAD", "--", ".", ...links.map((p) => `:(exclude,literal)${p}`)], { cwd: dir, maxBuffer: 1 << 30 });
  execFileSync("tar", ["-xf", "-", "-C", into], { input: tar, maxBuffer: 1 << 30 });
  return links;
}

/** The committed museum, as a gzipped tarball: the export. */
export function archive(dir: string, without: string[] = []): Buffer {
  return execFileSync("git", ["archive", "--format=tar.gz", "HEAD", "--", ".", ...without.map((p) => `:(exclude)${p}`)], { cwd: dir, maxBuffer: 1 << 30 });
}
