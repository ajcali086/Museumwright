/**
 * What the desk can do to the museum, each as a plan of file writes. A plan
 * is shown first (the diff: what the repository will say), then written,
 * then checked by the museum's own check:model. If the check refuses, the
 * writes are taken back and the refusal is the answer; if it passes, the
 * public slice is rebuilt and the change is one git commit in the curator's
 * name. The desk never writes around the check.
 */
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { limitMs } from "../limits.ts";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { packFor } from "../pack.ts";
import { teach } from "./lexhooks.ts";
import { slugify } from "../util.ts";
import { DeskError } from "./auth.ts";
import { commitAll, discard, dirty, git } from "./git.ts";
import { FACES, hasScanned } from "../faces.ts";
import { PATHS, readMuseum, recordText, spanRecord, spans, type Correction, type Entity, type Museum } from "./museum.ts";

/** A file written whole, or (retiring a record) taken away. */
export type Write = { path: string; after: string; delete?: false; from?: undefined } | { path: string; delete: true; from?: undefined } | { path: string; from: string; delete?: false; after?: undefined };
export type Diff = { path: string; before: string | null; after: string | null };
export type Plan = { summary: string; writes: Write[] };

const KINDS = ["person", "family", "place", "organization", "event"];
export const body = (data: unknown) => JSON.stringify(data, null, 2) + "\n";

/** Today, as the curator's decisions are dated. MW_NOW pins it (tests). */
export const today = () => (process.env.MW_NOW ? new Date(process.env.MW_NOW) : new Date()).toISOString().slice(0, 10);

/** A script of the museum's own (check-model, build-public), run as the museum runs it. */
export function museumScript(dir: string, script: string) {
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", script], { cwd: dir, encoding: "utf8", timeout: limitMs("script", 300_000) });
  if (r.error && (r.error as NodeJS.ErrnoException).code === "ETIMEDOUT") return { ok: false, out: `${script} did not answer in ${Math.round(limitMs("script", 300_000) / 1000)} seconds, so it was stopped.` };
  return { ok: r.status === 0, out: `${r.stdout ?? ""}${r.stderr ?? ""}`.trim() };
}

/** The check, in lines a curator can read: the rule, then what it found. */
export function check(dir: string) {
  const r = museumScript(dir, "scripts/check-model.ts");
  // Each line is a rule, then what it found: kept whole, since both halves may hold a colon.
  const problems = r.ok ? [] : r.out.split("\n").slice(1).map((l) => l.trim()).filter(Boolean);
  return { ok: r.ok, problems, out: r.out };
}

export function diffOf(dir: string, plan: Plan): Diff[] {
  return plan.writes.map((w) => {
    const p = join(dir, w.path);
    if (w.from !== undefined) return { path: w.path, before: null, after: `(moved here from ${w.from})` };
    const before = existsSync(p) ? (/\.(json|txt|md|log)$/.test(w.path) ? readFileSync(p, "utf8") : `(a file of ${readFileSync(p).length} bytes)`) : null;
    return { path: w.path, before, after: w.delete ? null : w.after };
  });
}

/** Write a plan, check it, and keep it (rebuild the slice, commit) or take it back. */
export function apply(dir: string, plan: Plan, who: string) {
  if (dirty(dir).length) throw new DeskError(409, "The museum has changes no commit holds. Commit or discard them on the Sync desk first.");
  // A refusal is taken back from git, so a file git doesn't hold (a photograph in private/, the faces found in one) can't go until the check has
  // let the plan through: deleted first, it would be gone from a museum told that nothing was kept (MW-OVS-040).
  const last = notInGit(dir, plan.writes.filter((w) => w.delete).map((w) => w.path));
  for (const w of plan.writes) {
    if (w.delete) {
      if (!last.has(w.path)) rmSync(join(dir, w.path), { force: true });
      continue;
    }
    mkdirSync(dirname(join(dir, w.path)), { recursive: true });
    if (w.from !== undefined) {
      renameSync(join(dir, w.from), join(dir, w.path));
      continue;
    }
    writeFileSync(join(dir, w.path), w.after);
  }
  const done = settle(dir, plan.summary, who);
  if (done.ok) for (const path of last) rmSync(join(dir, path), { force: true });
  return done;
}

/** Of these files, the ones git doesn't hold: once deleted, nothing brings them back. */
function notInGit(dir: string, paths: string[]): Set<string> {
  if (!paths.length) return new Set();
  const r = git(dir, ["--literal-pathspecs", "ls-files", "-z", "--", ...paths]);
  if (!r.ok) throw new DeskError(500, "The museum's history couldn't be read, so nothing was changed.");
  const held = new Set(r.out.split("\0"));
  return new Set(paths.filter((p) => !held.has(p)));
}

/**
 * What a preview says before a record with a photograph goes. The same words for every such record, whatever the box holds on it: whether faces
 * were found in a photograph is private, and a preview must not tell.
 */
export function cantUndo(dir: string, plan: Plan): string | undefined {
  const goes = plan.writes.some((w) => {
    if (!w.delete || !/^src\/model\/records\/[^/]+\.json$/.test(w.path)) return false;
    try { return ((JSON.parse(readFileSync(join(dir, w.path), "utf8")) as { media?: string[] }).media ?? []).length > 0; } catch { return true; }
  });
  return goes ? "This can't be undone in full. The record's photographs go with it, and so does anything private the museum keeps about them, which isn't in its history. A backup made before this still has them." : undefined;
}

/** Does undoing back to `before` bring back a record whose private files are gone? Those aren't in git, so no revert restores them. */
function lostSince(dir: string, before: string): boolean {
  const r = git(dir, ["diff", "--name-only", "--no-renames", "--diff-filter=D", "-z", before, "HEAD", "--", "src/model/records"]);
  if (!r.ok) return true;
  return r.out.split("\0").filter(Boolean).some((path) => {
    try {
      const was = JSON.parse(git(dir, ["show", `${before}:${path}`]).out) as { media?: string[]; source?: { bytes_hashes?: string[] } };
      const media = was.media ?? [];
      if (media.some((f) => !existsSync(join(dir, f)) && !git(dir, ["cat-file", "-e", `${before}:${f}`]).ok)) return true;
      // Which photographs had been looked at for faces isn't written down anywhere, so where the box looks at all, a missing file counts as lost.
      return media.length > 0 && existsSync(join(dir, FACES)) && (was.source?.bytes_hashes ?? []).some((h) => !hasScanned(dir, h));
    } catch {
      return true;
    }
  });
}

/**
 * In a museum whose held files live in media/uploads, public/images/uploads is the build's copy and git ignores it. A museum that
 * committed it before the move keeps it tracked (ignoring doesn't untrack), so it is taken out of the index here, in the same commit.
 */
function untrackBuildCopy(dir: string) {
  if (!existsSync(join(dir, "media/uploads")) || !existsSync(join(dir, ".gitignore"))) return;
  if (!readFileSync(join(dir, ".gitignore"), "utf8").split(/\r?\n/).includes("public/images/uploads/")) return;
  git(dir, ["rm", "-r", "-q", "--cached", "--ignore-unmatch", "public/images/uploads"]);
}

/** After any write (a plan, a pull, an upload): the check decides whether it stays. */
export function settle(dir: string, summary: string, who: string) {
  const c = check(dir);
  if (!c.ok) {
    discard(dir);
    return { ok: false as const, refusal: `The check refused this, so nothing was kept. ${c.problems.join(" · ")}`, problems: c.problems };
  }
  museumScript(dir, "scripts/build-public.ts");
  untrackBuildCopy(dir);
  const commit = commitAll(dir, who, summary);
  return { ok: true as const, commit, summary };
}

const findCorrection = (m: Museum, id: string): Correction => {
  const c = m.corrections.find((x) => x.id === id);
  if (!c) throw new DeskError(404, `No proposal ${id}.`);
  return c;
};

/** The span rule, at the desk: a name its span doesn't contain can't be kept, and the refusal names the span. */
export function spanRefusal(m: Museum, c: Correction): string | undefined {
  const text = spans(m.records).get(c.target);
  if (text === undefined) return `Can't keep “${c.proposed_text}”: its span ${c.target} isn't in the museum.`;
  if (!text.includes(c.proposed_text)) return `Can't keep “${c.proposed_text}”: the span ${c.target} doesn't contain it. The span reads: “${text}”`;
  return undefined;
}

function decided(c: Correction, status: string, who: string, note?: string): Write {
  const out: Correction = { ...c, status, decided_by: who, decided_on: today() };
  if (note?.trim()) out.curator_note = note.trim();
  return { path: `${PATHS.corrections}/${c.id}.json`, after: body(out) };
}

export type KeepAs = { mode: "new"; label: string; kind: string } | { mode: "existing"; entity: string };

/**
 * Keep a noticed name: as a new entity, or as another name of one the
 * museum has. Either way the entity is anchored to the record whose span
 * spells the name, and the proposal is accepted, by this curator, today.
 */
export function planKeep(dir: string, id: string, as: KeepAs, who: string): Plan {
  const m = readMuseum(dir);
  const c = findCorrection(m, id);
  if (c.kind !== "name") throw new DeskError(400, `${id} isn't a name proposal.`);
  if (c.status !== "proposed" && c.status !== "held") throw new DeskError(409, `${id} is already ${c.status}.`);
  const refusal = spanRefusal(m, c);
  if (refusal) throw new DeskError(422, refusal);
  const record = spanRecord(c.target);
  const name = c.proposed_text;

  let entity: Entity;
  let path: string;
  if (as.mode === "new") {
    const label = as.label.trim() || name;
    if (!KINDS.includes(as.kind)) throw new DeskError(400, `An entity is a ${KINDS.join(", ")}.`);
    const r = m.records.find((x) => x.id === record);
    if (label !== name && !(r && recordText(r).includes(label)))
      throw new DeskError(422, `“${label}” isn't how ${record} spells it. Keep the name as spelled, “${name}”, or pick an existing entity.`);
    const used = new Set(m.entities.map((e) => e.id));
    let eid: string;
    do eid = randomBytes(4).toString("hex");
    while (used.has(eid));
    const slugs = new Set(m.entities.map((e) => e.slug));
    const base = slugify(label);
    let slug = base;
    for (let i = 2; slugs.has(slug); i++) slug = `${base}-${i}`;
    entity = { id: eid, slug, kind: as.kind, label, aliases: label === name ? [] : [{ name, sources: [record] }], anchors: [record], notes: [] };
    path = `${PATHS.entities}/${slug}.json`;
  } else {
    const found = m.entityFiles.find((f) => f.data.id === as.entity || f.data.slug === as.entity);
    if (!found) throw new DeskError(404, `No entity ${as.entity}.`);
    const e = found.data;
    const aliases = [...(e.aliases ?? [])];
    if (e.label !== name) {
      const a = aliases.find((x) => x.name === name);
      if (a) a.sources = [...new Set([...(a.sources ?? []), record])];
      else aliases.push({ name, sources: [record] });
    }
    entity = { ...e, aliases, anchors: [...new Set([...(e.anchors ?? []), record])] };
    path = `${PATHS.entities}/${found.file}`;
  }
  return {
    summary: `Keep “${name}” (${c.id}) as ${as.mode === "new" ? "the entity" : "a name of"} ${entity.label}, anchored to ${record}`,
    writes: [{ path, after: body(entity) }, decided(c, "accepted", who)],
  };
}

/**
 * Keep one name once: every proposal in the group becomes one entity (a new one, or another name of an existing one), the other spellings its aliases,
 * every record its anchor, each proposal accepted. One commit, so one undo. Any proposal whose span doesn't spell it is refused by name and nothing is written.
 */
export function planKeepGroup(dir: string, ids: string[], as: KeepAs, who: string): Plan {
  const m = readMuseum(dir);
  const unique = [...new Set(ids)];
  if (!unique.length) throw new DeskError(400, "Pick at least one mention to keep.");
  const cs = unique.map((id) => findCorrection(m, id));
  for (const c of cs) {
    if (c.kind !== "name") throw new DeskError(400, `${c.id} isn't a name proposal.`);
    if (c.status !== "proposed" && c.status !== "held") throw new DeskError(409, `${c.id} is already ${c.status}.`);
    const refusal = spanRefusal(m, c);
    if (refusal) throw new DeskError(422, refusal);
  }
  const recordOf = (c: Correction) => spanRecord(c.target);
  let entity: Entity;
  let path: string;
  const found = as.mode === "existing" ? m.entityFiles.find((f) => f.data.id === as.entity || f.data.slug === as.entity) : undefined;
  if (as.mode === "existing" && !found) throw new DeskError(404, `No entity ${as.entity}.`);
  if (as.mode === "new") {
    const label = as.label.trim() || cs[0].proposed_text;
    if (!KINDS.includes(as.kind)) throw new DeskError(400, `An entity is a ${KINDS.join(", ")}.`);
    if (!cs.some((c) => c.proposed_text === label)) throw new DeskError(422, `“${label}” isn't one of the spellings being kept (${[...new Set(cs.map((c) => c.proposed_text))].join(", ")}). Pick one of them.`);
    const used = new Set(m.entities.map((e) => e.id));
    let eid: string;
    do eid = randomBytes(4).toString("hex");
    while (used.has(eid));
    const slugs = new Set(m.entities.map((e) => e.slug));
    const base = slugify(label);
    let slug = base;
    for (let i = 2; slugs.has(slug); i++) slug = `${base}-${i}`;
    entity = { id: eid, slug, kind: as.kind, label, aliases: [], anchors: [], notes: [] };
    path = `${PATHS.entities}/${slug}.json`;
  } else {
    entity = { ...found!.data, aliases: [...(found!.data.aliases ?? [])], anchors: [...(found!.data.anchors ?? [])] };
    path = `${PATHS.entities}/${found!.file}`;
  }
  for (const c of cs) {
    const record = recordOf(c);
    if (c.proposed_text !== entity.label) {
      const a = entity.aliases!.find((x) => x.name === c.proposed_text);
      if (a) a.sources = [...new Set([...(a.sources ?? []), record])];
      else entity.aliases!.push({ name: c.proposed_text, sources: [record] });
    }
    if (!entity.anchors!.includes(record)) entity.anchors!.push(record);
  }
  const spellings = [...new Set(cs.map((c) => c.proposed_text))];
  return {
    summary: `Keep ${cs.length} mention${cs.length === 1 ? "" : "s"} as ${as.mode === "new" ? "the entity" : "names of"} ${entity.label}${spellings.length > 1 ? ` (spelled ${spellings.map((x) => `“${x}”`).join(", ")})` : ""}, anchored to ${entity.anchors!.length} record${entity.anchors!.length === 1 ? "" : "s"}`,
    writes: [{ path, after: body(entity) }, ...cs.map((c) => decided(c, "accepted", who))],
  };
}

/** Hold back (a decision, not a deletion) or reject a proposal. */
export function planDecide(dir: string, ids: string[], status: "held" | "rejected" | "accepted", who: string, note?: string): Plan {
  const m = readMuseum(dir);
  const writes = ids.map((id) => {
    const c = findCorrection(m, id);
    if (status === "accepted" && c.kind === "name") throw new DeskError(400, `${id} is a name: keep it as an entity instead.`);
    if (c.status !== "proposed" && !(c.status === "held" && status !== "held")) throw new DeskError(409, `${id} is already ${c.status}.`);
    return decided(c, status, who, note);
  });
  const verb = status === "held" ? "Hold back" : status === "accepted" ? "Accept" : "Reject";
  const plan = { summary: ids.length === 1 ? `${verb} “${findCorrection(m, ids[0]).proposed_text}” (${ids[0]})` : `${verb} ${ids.length} proposals`, writes };
  // A refused field value is a lesson: the library stops proposing it. Holding back teaches nothing.
  if (status !== "rejected") return plan;
  const refused = ids.map((id) => findCorrection(m, id) as { kind?: string; field?: { name: string }; proposed_text: string }).filter((c) => c.kind === "field" && c.field);
  return teach(dir, plan, refused.map((c) => ({ type: "dismissed" as const, field: c.field!.name, value: c.proposed_text.replace(/^[^:]*: /, "") })), packFor(dir));
}

/** A record's status changes only with a dated note saying why. */
export function planStatus(dir: string, id: string, status: "verified" | "unverified", note: string): Plan {
  const m = readMuseum(dir);
  const r = m.records.find((x) => x.id === id);
  if (!r) throw new DeskError(404, `No record ${id}.`);
  if (!note.trim()) throw new DeskError(400, "A status changes only with a note saying why.");
  if (!r.held) throw new DeskError(409, `${id} isn't held, so it can't be ${status}.`);
  if (r.status === status) throw new DeskError(409, `${id} is already ${status}.`);
  return {
    summary: `${id}: ${r.status} → ${status}`,
    writes: [{ path: `${PATHS.records}/${id}.json`, after: body({ ...r, status, notes: [...(r.notes ?? []), { date: today(), note: note.trim() }] }) }],
  };
}

/** A curator's note on a record (a capture's "what this is", say): dated, never a caption. */
export function planNote(dir: string, id: string, note: string): Plan {
  const m = readMuseum(dir);
  const r = m.records.find((x) => x.id === id);
  if (!r) throw new DeskError(404, `No record ${id}.`);
  if (!note.trim()) throw new DeskError(400, "An empty note says nothing.");
  return { summary: `Note on ${id}`, writes: [{ path: `${PATHS.records}/${id}.json`, after: body({ ...r, notes: [...(r.notes ?? []), { date: today(), note: note.trim() }] }) }] };
}

/**
 * Take back a run of decisions exactly: revert every commit since `before`, and only if the museum then matches `before` byte for byte.
 * A change since (a pull, a photograph, another decision) that can't be reverted cleanly stops it, and nothing is touched.
 */
export function undoDecisions(dir: string, before: string, who: string) {
  if (!/^[0-9a-f]{4,40}$/.test(before)) throw new DeskError(400, "That isn't a point in the museum's history.");
  if (dirty(dir).length) throw new DeskError(409, "The museum has changes no commit holds, so it can't be put back exactly.");
  const g = (args: string[]) => git(dir, args);
  if (!g(["merge-base", "--is-ancestor", before, "HEAD"]).ok) throw new DeskError(409, "That point isn't in this museum's recent history.");
  const list = g(["rev-list", "--reverse", `${before}..HEAD`]);
  const shas = list.out.split("\n").filter(Boolean);
  if (!shas.length) throw new DeskError(409, "Nothing has changed since then.");
  if (shas.length > 100) throw new DeskError(409, "That is more than 100 commits ago; it can't be undone in one go.");
  if (g(["rev-list", "--merges", "--count", `${before}..HEAD`]).out.trim() !== "0") throw new DeskError(409, "A merge sits in between, so this can't be undone exactly.");
  // Only decisions about the museum's own content: nothing in the private register, the vault or the program's files can be undone this way.
  const touched = g(["diff", "--name-only", before, "HEAD"]).out.split("\n").filter(Boolean);
  if (touched.some((f) => !/^(src\/(model|data)|public|meta)\//.test(f))) throw new DeskError(409, "Something other than the museum's own content changed since then, so this can't be undone from here.");
  if (lostSince(dir, before)) throw new DeskError(409, "A record with a photograph was merged away or retired since then, and what the museum kept privately about it is gone, so this can't be put back exactly. Nothing was touched. A backup made before then still has it.");
  const r = g(["-c", "core.editor=true", "revert", "--no-commit", `${before}..HEAD`]);
  const same = r.ok && g(["diff", "--cached", "--quiet", before]).ok;
  if (!same) {
    g(["revert", "--abort"]);
    g(["reset", "--hard", "HEAD"]);
    throw new DeskError(409, "Something changed since those decisions that can't be reverted cleanly, so nothing was touched. Undo it by hand on the Sync desk.");
  }
  const done = settle(dir, `Undo ${shas.length} change${shas.length === 1 ? "" : "s"}: back to ${before}`, who);
  return done.ok ? { ...done, reverted: shas.length } : done;
}
