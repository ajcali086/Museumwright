/**
 * Both Stand entries the owner keeps private live in sealed storage, not in
 * git (independent privacy attack, finding 2 and 4; Shuck's ruling 2026-12-18).
 *
 *   released and no sealed side  →  src/model/both-stand/<id>.json   (git: it is public)
 *   anything else                →  private/both-stand/<id>.json      (sealed with the vault; never in git)
 *
 * Releasing writes the entry to git and removes the sealed copy; taking it
 * back does the reverse. Git history keeps what was once released: that is
 * said to the owner, not hidden. Writes are routed here, in one place, so no
 * plan has to know where an entry lives.
 *
 * A museum with no private register has nothing to seal with: its entries
 * stay in git as before, and the sync check still guards them.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { randomBytes } from "node:crypto";
import { existsSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { DeskError } from "./auth.ts";
import { readMedia, vaultExists, writeMedia } from "../vault.ts";
import type { Plan, Write } from "./actions.ts";

const GIT = "src/model/both-stand";
const SEALED = "private/both-stand";
const KEPT = "src/model/sealed-kept.json";
const keyOf = new AsyncLocalStorage<Buffer | undefined>();

/** Run `fn` with the vault key of the owner at the laptop (or none). Only that session can read or write sealed entries. */
export const withPairKey = <T>(key: Buffer | undefined, fn: () => T): T => keyOf.run(key, fn);
export const pairKey = (): Buffer | undefined => keyOf.getStore();

export type Entry = { id: string; released?: boolean; sealed_sides?: string[]; claim_a?: { span?: string }; claim_b?: { span?: string }; [k: string]: unknown };

/** Public: released, and no side sealed. The one rule for where an entry lives. */
export const isPublicEntry = (b: Entry) => b.released === true && !((b.sealed_sides?.length ?? 0) > 0 || [b.claim_a, b.claim_b].some((c) => String(c?.span ?? "").startsWith("sealed:")));

const sealedFile = (id: string) => `${SEALED}/${id}.json`;
const safe = (id: string) => /^[A-Za-z0-9][\w.-]*$/.test(id);

export function readSealedEntries(dir: string, key = pairKey()): Entry[] {
  if (!key || !existsSync(join(dir, SEALED))) return [];
  return readdirSync(join(dir, SEALED)).filter((f) => f.endsWith(".json")).sort().flatMap((f) => { try { return [JSON.parse(readMedia(dir, key, `${SEALED}/${f}`).toString("utf8")) as Entry]; } catch { return []; } });
}
export const sealedEntryIds = (dir: string): string[] => (existsSync(join(dir, SEALED)) ? readdirSync(join(dir, SEALED)).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)) : []);

/** A name made of nothing but chance: bs-… for an entry opened at the desk (fc-… is the face readings'). */
export const newEntryId = () => "bs-" + randomBytes(6).toString("hex");
export const RANDOM_ID = /^(bs|fc)-[0-9a-f]{12}$/;

/** Private entries to move: those still in git, and those whose name is made from their title. Moving gives each a random name. */
export function toMove(dir: string, all: Entry[], gitEntries: Entry[]): Entry[] {
  if (!canSeal(dir)) return [];
  const inGit = new Set(gitEntries.map((e) => e.id));
  return all.filter((e) => !isPublicEntry(e) && (inGit.has(e.id) || !RANDOM_ID.test(e.id)));
}

/** True when this museum can seal entries at all. */
export const canSeal = (dir: string) => vaultExists(dir);

/**
 * Split a plan: the writes that belong in git, and the sealed work to do once
 * git has accepted them. Entries not written by this plan are untouched.
 */
export function routePairs(dir: string, plan: Plan): { git: Plan; sealed: { put: Entry[]; drop: string[] } } {
  const out: Write[] = [];
  const put: Entry[] = [];
  const drop: string[] = [];
  const own = new RegExp(`^${GIT}/([^/]+)\\.json$`);
  for (const w of plan.writes) {
    const m = own.exec(w.path);
    if (!m || !canSeal(dir) || w.from !== undefined) { out.push(w); continue; }
    const id = m[1];
    if (!safe(id)) throw new DeskError(400, "That isn't a name an entry can have.");
    if (w.delete) {
      if (existsSync(join(dir, w.path))) out.push(w); // a sealed entry has no file in git to delete
      drop.push(id);
      continue;
    }
    const entry = JSON.parse(w.after) as Entry;
    if (isPublicEntry(entry)) {
      out.push(w);
      if (existsSync(join(dir, sealedFile(id)))) drop.push(id);
    } else {
      if (!pairKey()) throw new DeskError(423, "This entry is private, so it is kept sealed. Sign in with the owner passcode to write it.");
      put.push(entry);
      if (existsSync(join(dir, w.path))) out.push({ path: w.path, delete: true }); // it was in git: it leaves
    }
  }
  // The proposals kept into sealed storage are listed in git (ids only) so the museum's check can see a kept contradiction is carried.
  const proposals = put.map((e) => e.from_proposal).filter((x): x is string => typeof x === "string");
  if (proposals.length) {
    const f = join(dir, KEPT);
    let have: string[] = [];
    try { have = JSON.parse(readFileSync(f, "utf8")); } catch { /* none yet */ }
    const next = [...new Set([...have, ...proposals])].sort();
    if (JSON.stringify(next) !== JSON.stringify(have)) out.push({ path: KEPT, after: JSON.stringify(next, null, 2) + "\n" });
  }
  return { git: { ...plan, writes: out }, sealed: { put, drop } };
}

export function writeSealed(dir: string, s: { put: Entry[]; drop: string[] }) {
  for (const e of s.put) writeMedia(dir, sealedFile(e.id), Buffer.from(JSON.stringify(e, null, 2) + "\n"));
  for (const id of s.drop) if (!s.put.some((e) => e.id === id)) rmSync(join(dir, sealedFile(id)), { force: true });
}

/** What the preview shows for the sealed part: the owner's own screen, never a file. */
export const describeSealed = (s: { put: Entry[]; drop: string[] }) => [
  ...s.put.map((e) => ({ path: `(sealed) ${e.id}`, before: null, after: JSON.stringify(e, null, 2) + "\n" })),
  ...s.drop.map((id) => ({ path: `(sealed) ${id}`, before: "(removed from sealed storage)", after: null })),
];

/** Entries sitting in git that belong in sealed storage: listed, and moved only when the owner confirms. */
export function misplaced(dir: string, gitEntries: Entry[]): Entry[] {
  return canSeal(dir) ? gitEntries.filter((e) => !isPublicEntry(e)) : [];
}
