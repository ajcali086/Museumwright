/**
 * Both Stand v2, the security base (docs/both-stand-v2-spec.md).
 *
 * Rules, each held by a test that names the leak it guards:
 *  - A pair is private until the owner releases it. Missing `released` means
 *    not released, so a pair is never public by default.
 *  - A pair with a sealed side is never public, whatever its flag says: its
 *    words live in the sealed register, the file keeps only an opaque
 *    reference, and the pair's title is withheld with it.
 *  - Every change of state is a history row (who, when, what): append-only,
 *    never public.
 *  - A settled pair is the owner's decision unless the owner cites the closing
 *    evidence word for word. The machine never sets "leaning".
 *  - Pairs that were public before this rule (no `released` field) are listed
 *    once; nothing is hidden or shown without the owner's confirmation, and
 *    nothing is written until they confirm.
 *  - A museum's own tool files are older than the desk's; until the owner
 *    updates them (a listed, confirmed step), the desk writes no new pair, so
 *    an older publishing tool cannot publish what the new rule hides.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { DeskError } from "./auth.ts";
import { body, today, type Plan, type Write } from "./actions.ts";
import { STRUCTURE } from "../init.ts";
import { randomIdsAccepted } from "../newid.ts";
import { earliestOf, readWhen } from "../when.ts";

export type Pair = { id: string; title: string; status: string; claim_a: { span: string; quote?: string }; claim_b: { span: string; quote?: string }; released?: boolean; sealed_sides?: string[]; history?: { on: string; by: string; change: string; note?: string }[]; [k: string]: unknown };

const RULE = "BOTH_STAND_RELEASE_RULE";

/** The museum's publishing tool knows the release rule. */
export function toolsCurrent(dir: string): boolean {
  const f = join(dir, "scripts/lib/public.ts");
  // ...and its check accepts the random IDs new records get (newid.ts), or a new record would be refused.
  // ...and it leaves out what an item shown "with no values" doesn't show.
  return existsSync(f) && [RULE, "lessWorth("].every((x) => readFileSync(f, "utf8").includes(x)) && randomIdsAccepted(dir);
}

export function needCurrentTools(dir: string) {
  if (!toolsCurrent(dir)) throw new DeskError(409, "This museum's publishing tools are older than the desk's. Update them first (Both Stand, then “Update the museum's tools”): nothing is written until you confirm the list of files.");
}

/** Is this one side sealed, by its reference or by the entry's list of sealed sides? */
export const sealedSide = (b: Pair, side: "a" | "b") => !!b.sealed_sides?.includes(side) || String((side === "a" ? b.claim_a : b.claim_b)?.span ?? "").startsWith("sealed:");

export const isSealed = (b: Pair) => (b.sealed_sides?.length ?? 0) > 0 || [b.claim_a, b.claim_b].some((c) => String(c?.span ?? "").startsWith("sealed:"));

const row = (by: string, change: string, note?: string) => ({ on: today(), by, change, ...(note?.trim() ? { note: note.trim() } : {}) });
const put = (b: Pair): Write => ({ path: `src/model/both-stand/${b.id}.json`, after: body(b) });

function find(pairs: Pair[], id: string): Pair {
  const b = pairs.find((x) => x.id === id);
  if (!b) throw new DeskError(404, `No Both Stand entry ${id}.`);
  return b;
}

/** A new pair: private, with the first history row. */
export function opened(entry: Record<string, unknown>, who: string, note: string): Record<string, unknown> {
  return { ...entry, released: false, history: [row(who, "opened", note)] };
}

/** Release or withdraw: the owner's act only, and never for a pair with a sealed side. */
export function planRelease(dir: string, pairs: Pair[], id: string, released: boolean, who: string): Plan {
  needCurrentTools(dir);
  const b = find(pairs, id);
  if (released && isSealed(b)) throw new DeskError(409, `${id} has a side sealed with the register, so it is never public.`);
  if ((b.released === true) === released) throw new DeskError(409, `${id} is already ${released ? "released" : "private"}.`);
  return { summary: `${released ? "Release" : "Take back"} ${id}${released ? " (visitors will see it)" : " (private again)"}`, writes: [put({ ...b, released, history: [...(b.history ?? []), row(who, released ? "released" : "taken back")] })] };
}

/** Settle: a note saying how; "evidence" only with the closing evidence cited word for word. */
export function planSettleV2(pairs: Pair[], id: string, note: string, who: string, resolution: "evidence" | "decision", cites: { span: string; quote: string }[]): Plan {
  const b = find(pairs, id);
  if (!note.trim()) throw new DeskError(400, "A Both Stand entry is settled only with a note saying how.");
  if (b.status === "settled") throw new DeskError(409, `${id} is already settled.`);
  if (resolution === "evidence" && !cites.length) throw new DeskError(400, "Resolved by evidence needs the closing evidence cited word for word.");
  const settled = { ...b, status: "settled", settled_note: note.trim(), resolution, ...(resolution === "evidence" ? { resolution_cites: cites } : {}), history: [...(b.history ?? []), row(who, resolution === "evidence" ? "settled by evidence" : "settled by the owner's decision", note)] };
  return { summary: `Settle ${id}`, writes: [put(settled as Pair)] };
}

/** Every settle is reversible; the history keeps both. */
export function planReopen(pairs: Pair[], id: string, who: string, note: string): Plan {
  const b = find(pairs, id);
  if (b.status !== "settled") throw new DeskError(409, `${id} is not settled.`);
  const { settled_note: _n, resolution: _r, resolution_cites: _c, ...rest } = b as Pair & { settled_note?: string; resolution?: string; resolution_cites?: unknown };
  return { summary: `Reopen ${id}`, writes: [put({ ...rest, status: "standing", history: [...(b.history ?? []), row(who, "reopened", note || `Was settled: ${String(b.settled_note ?? "").slice(0, 200)}`)] } as Pair)] };
}

/** The owner's reading of which side is heavier; clears with null. Never set by the machine. */
export function planLeaning(pairs: Pair[], id: string, side: "a" | "b" | null, who: string): Plan {
  const b = find(pairs, id);
  const { leaning: _l, ...rest } = b as Pair & { leaning?: string };
  return { summary: side ? `Lean ${id} toward the ${side === "a" ? "first" : "second"} side (still open)` : `Clear the leaning on ${id}`, writes: [put({ ...rest, ...(side ? { leaning: side } : {}), history: [...(b.history ?? []), row(who, side ? `leaning set to ${side}` : "leaning cleared")] } as Pair)] };
}

/**
 * A kept face-to-caption suggestion: the caption's own words on one side, and
 * on the other only an opaque reference to the sealed reading. Private, never
 * public (a sealed side), and it names nobody: the name lives in the sealed
 * face state, never here.
 */
export function planSealedReading(dir: string, e: { id: string; record: string; quote: string; ref: string }, who: string): Plan {
  needCurrentTools(dir);
  return { summary: `Keep a sealed reading of the caption of ${e.record} beside it`, writes: [put(opened({ id: e.id, title: `A caption of ${e.record} and a reading of it`, claim_a: { span: `plate:${e.record}`, quote: e.quote }, claim_b: { span: `sealed:${e.ref}` }, sealed_sides: ["b"], status: "standing", opened_by: who, opened_on: today() }, who, "a reading from a named face, kept by the owner") as Pair)] };
}

/**
 * Re-file sealed-reading entries under new random names: the file, the pair's
 * id and its sealed reference. Nothing else in the entry changes, and the
 * history says so.
 */
export function planRefile(dir: string, pairs: Pair[], moves: { from: string; to: string; ref: string }[], who: string): Plan {
  needCurrentTools(dir);
  const writes: Write[] = [];
  for (const m of moves) {
    const old = find(pairs, m.from);
    writes.push({ path: `src/model/both-stand/${m.from}.json`, delete: true });
    writes.push(put({ ...old, id: m.to, claim_b: { span: `sealed:${m.ref}` }, history: [...(old.history ?? []), row(who, "re-filed under a new random name (listed migration)")] } as Pair));
  }
  return { summary: `Re-file ${moves.length} sealed reading${moves.length === 1 ? "" : "s"} under new random names`, writes };
}

/**
 * The time layer: when a side was believed, kept exactly as the owner wrote it.
 * Empty clears it. Refused (never guessed at) when it isn't a form we read.
 */
export function planBelieved(pairs: Pair[], id: string, side: "a" | "b", when: string, who: string): Plan {
  const b = find(pairs, id);
  const key = side === "a" ? "believed_a" : "believed_b";
  const { [key]: _old, ...rest } = b as Pair & Record<string, unknown>;
  const clear = !when.trim();
  if (!clear) {
    const r = readWhen(when);
    if (!r.ok) throw new DeskError(422, r.why);
  }
  const which = side === "a" ? "first" : "second";
  return { summary: clear ? `Clear the date believed for the ${which} side of ${id}` : `Record that the ${which} side of ${id} was believed as of “${when}”`, writes: [put({ ...rest, ...(clear ? {} : { [key]: when }), history: [...(b.history ?? []), row(who, clear ? `date believed cleared (${which} side)` : `date believed set for the ${which} side: ${when}`)] } as Pair)] };
}

/** Pairs that were public before the release rule: no `released` field, no sealed side. Listed, never changed silently. */
export function legacyPairs(pairs: Pair[]): Pair[] {
  return pairs.filter((b) => b.released === undefined && !isSealed(b));
}

/** The one-time, owner-confirmed migration: each listed pair is released or made private, as the owner says. */
export function planMigration(dir: string, pairs: Pair[], keepPublic: string[], who: string): Plan {
  needCurrentTools(dir);
  const old = legacyPairs(pairs);
  if (!old.length) throw new DeskError(409, "No Both Stand entry is waiting for the release choice.");
  const unknown = keepPublic.filter((id) => !old.some((b) => b.id === id));
  if (unknown.length) throw new DeskError(400, `Not on the list: ${unknown.join(", ")}.`);
  return {
    summary: `Both Stand: ${keepPublic.length} stay public, ${old.length - keepPublic.length} become private`,
    writes: old.map((b) => put({ ...b, released: keepPublic.includes(b.id), history: [...(b.history ?? []), row(who, keepPublic.includes(b.id) ? "released (listed migration)" : "kept private (listed migration)")] })),
  };
}

const toolFiles = (root: string): string[] => {
  const base = join(root, "scripts");
  const walk = (d: string): string[] => readdirSync(d).sort().flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [relative(root, join(d, f)).split(sep).join("/")]));
  return existsSync(base) ? walk(base) : [];
};

/** Tool files of the museum that differ from the desk's own copy, or are missing. */
export function toolDiffs(dir: string): string[] {
  return toolFiles(STRUCTURE).filter((f) => !existsSync(join(dir, f)) || readFileSync(join(dir, f), "utf8") !== readFileSync(join(STRUCTURE, f), "utf8"));
}

/** Replace exactly the listed tool files with the desk's; the diff is the confirmation. */
export function planToolsUpdate(dir: string): Plan {
  const files = toolDiffs(dir);
  if (!files.length) throw new DeskError(409, "The museum's tools are already the desk's.");
  return { summary: `Update the museum's tools (${files.length} file${files.length === 1 ? "" : "s"})`, writes: files.map((f) => ({ path: f, after: readFileSync(join(STRUCTURE, f), "utf8") })) };
}

type EvidenceRow = { claim: { span: string }; record: string; type: string };
const places = (n: number) => `${n} other record${n === 1 ? "" : "s"}`;

/**
 * Evidence weight, in words and per side, never one score and never a verdict
 * ("agrees in N places", never "verified"). The side's own record is named
 * first; then the other records whose evidence links support or contradict
 * that exact span. Counts are of distinct records. A sealed side is not
 * counted here at all.
 */
export function weightCounts(b: Pair, side: "a" | "b", evidence: EvidenceRow[], textOf: (record: string) => string = () => ""): { agree: number; against: number; copies: number } | null {
  const c = side === "a" ? b.claim_a : b.claim_b;
  // One guard for every way a side can be sealed: the reference form, or the entry's own list of sealed sides.
  if (sealedSide(b, side)) return null;
  const own = c.span.startsWith("plate:") ? c.span.slice(6) : c.span.split("#")[0];
  const on = evidence.filter((e) => e.claim.span === c.span && e.record !== own);
  // Dependence is marked only for identical words (the same text twice is one source) or, later, an owner's declaration. Anything else is "may be dependent" territory and is never decided here.
  const distinct = (type: string) => {
    const recs = [...new Set(on.filter((e) => e.type === type).map((e) => e.record))];
    const seen = new Set<string>([textOf(own).trim()].filter(Boolean));
    let same = 0;
    let n = 0;
    for (const r of recs) {
      const t = textOf(r).trim();
      if (t && seen.has(t)) same++;
      else {
        n++;
        if (t) seen.add(t);
      }
    }
    return { n, same };
  };
  const agree = distinct("supports");
  const against = distinct("contradicts");
  return { agree: agree.n, against: against.n, copies: agree.same + against.same };
}

export function weightWords(b: Pair, side: "a" | "b", evidence: EvidenceRow[], textOf: (record: string) => string = () => ""): string {
  const name = side === "a" ? "First side" : "Second side";
  const w = weightCounts(b, side, evidence, textOf);
  if (!w) return `${name}: sealed with the register, so it is not counted here.`;
  return `${name}: its own record${w.agree ? ` and ${places(w.agree)} agree with it` : " only"}${w.against ? `; ${places(w.against)} disagree` : ""}${w.copies ? ` (${w.copies} more ${w.copies === 1 ? "has" : "have"} identical words, counted once)` : ""}.`;
}

/**
 * "Where do we disagree with ourselves?": every pair still standing, the most
 * evidenced first and, among equals, the oldest first. It is a research
 * agenda for the owner, labelled "where to look next", never "what is true":
 * the order is shown by position only (no score, no number, no leaning) and
 * a pair is never settled or changed from here. Owner-only, at the desk;
 * a pair with a sealed side is listed with that side unread.
 */
export function agenda(pairs: Pair[], evidence: EvidenceRow[], textOf: (record: string) => string, now: Date = new Date()) {
  const placesOf = (b: Pair) => (["a", "b"] as const).reduce((n, s) => { const w = weightCounts(b, s, evidence, textOf); return n + (w ? w.agree + w.against : 0); }, 0);
  const days = (b: Pair) => Math.max(0, Math.floor((now.getTime() - new Date(String(b.opened_on)).getTime()) / 86_400_000));
  const rows = pairs.filter((b) => b.status !== "settled").map((b) => ({ b, n: placesOf(b), age: days(b) }));
  rows.sort((x, y) => y.n - x.n || y.age - x.age || x.b.id.localeCompare(y.b.id));
  return {
    label: "Where to look next. This order is a place to start reading, not a statement of what is true.",
    pairs: rows.map(({ b, age }) => ({ believed: { a: typeof b.believed_a === "string" ? b.believed_a : null, b: typeof b.believed_b === "string" ? b.believed_b : null, earliest: [b.believed_a, b.believed_b].filter((x): x is string => typeof x === "string").map(earliestOf).sort()[0] ?? null }, id: b.id, title: b.title, ageDays: age, opened_on: b.opened_on, sealed: isSealed(b), first: weightWords(b, "a", evidence, textOf), second: weightWords(b, "b", evidence, textOf), released: b.released === true })),
  };
}

/** Records the museum keeps private, so the list can say whether a pair is public today. */
function hiddenRecords(dir: string): Set<string> {
  const f = join(dir, "src/model/records");
  if (!existsSync(f)) return new Set();
  return new Set(readdirSync(f).filter((n) => n.endsWith(".json")).flatMap((n) => { try { const r = JSON.parse(readFileSync(join(f, n), "utf8")); return r.visibility === "private" ? [String(r.id)] : []; } catch { return []; } }));
}

/**
 * What the desk shows: the release state of each pair and what waits for a
 * choice. The list's columns are the designer's: pair id, title, what it
 * cites, public today yes/no, new state "hidden until released".
 */
export function bothStandNotes(dir: string, pairs: Pair[], evidence: EvidenceRow[] = [], textOf: (record: string) => string = () => "") {
  const hidden = hiddenRecords(dir);
  const rec = (span: string) => (span.startsWith("plate:") ? span.slice(6) : span.split("#")[0]);
  return {
    weights: Object.fromEntries(pairs.map((b) => [b.id, { a: weightWords(b, "a", evidence, textOf), b: weightWords(b, "b", evidence, textOf), note: "These counts are for reading. They are not a verdict, and nothing here settles a pair." }])),
    toolsCurrent: toolsCurrent(dir),
    toolFiles: toolsCurrent(dir) ? [] : toolDiffs(dir),
    waiting: legacyPairs(pairs).map((b) => ({ id: b.id, title: b.title, cites: [b.claim_a.span, b.claim_b.span], publicToday: ![b.claim_a.span, b.claim_b.span].some((x) => hidden.has(rec(x))), newState: "hidden until released" })),
  };
}
