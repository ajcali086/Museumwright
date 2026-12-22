/**
 * Keeping the newer kinds of proposal at the desk. The machine only ever
 * wrote to the queue; what a kept proposal becomes is the curator's act:
 *
 *   contradiction  → a Both Stand entry, both claims cited, neither resolved
 *   question, gap  → an open question, raised by its record
 *   link           → a quiet door between the two records
 *   duplicate      → a merge pending at the desk; the merge itself, later,
 *                    is a curator's act too: one record retired, a dated note
 *                    on the other
 *
 * Holding one back (a considered non-conflict, two records judged distinct,
 * a link never rendered) is the queue's own decision, unchanged.
 */
import { DeskError } from "./auth.ts";
import { OLD_CHECK, randomId, randomIdsAccepted } from "../newid.ts";
import { body, today, type Plan, type Write } from "./actions.ts";
import { planNote } from "./actions.ts";
import { planRetire } from "./edit.ts";
import { PATHS, readMuseum, spans, type Correction, type Museum } from "./museum.ts";
import { packFor } from "../pack.ts";
import { slipOf, teach } from "./lexhooks.ts";
import type { Learn } from "../lexicon.ts";
import { slugify } from "../util.ts";
import { newEntryId } from "./sealedpairs.ts";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { needCurrentTools, opened, planSettleV2 } from "./bothstand.ts";
import { canSeal, readSealedEntries } from "./sealedpairs.ts";
import { join } from "node:path";

type Cite = { span: string; quote: string };
type Proposal = Correction & { cites?: Cite[]; question?: { text: string; record: string }; gap?: { record: string; missing: string }; pair?: { a: string; b: string }; basis?: string; canonical?: string; field?: { record: string; name: string; subtype: string } };

function proposal(m: Museum, id: string, kind?: string): Proposal {
  const c = m.corrections.find((x) => x.id === id) as Proposal | undefined;
  if (!c) throw new DeskError(404, `No proposal ${id}.`);
  if (kind && c.kind !== kind) throw new DeskError(400, `${id} is a ${c.kind ?? "text"} proposal.`);
  if (c.status !== "proposed" && c.status !== "held") throw new DeskError(409, `${id} is already ${c.status}.`);
  return c;
}

/** The span rule, for every citation: no citation, no acceptance; the refusal quotes the span. */
export function citeRefusal(m: Museum, c: Proposal): string | undefined {
  const text = spans(m.records);
  if (!(c.cites ?? []).length) return `Can't keep ${c.id}: it cites no span.`;
  for (const x of c.cites ?? []) {
    const words = text.get(x.span);
    if (words === undefined) return /#ocr(-\d+)?$/.test(x.span) ? `Can't keep ${c.id}: the words it rests on are sealed. The owner or family signs in to keep it.` : `Can't keep ${c.id}: it cites ${x.span}, which isn't in the museum.`;
    if (!words.includes(x.quote)) return /#ocr(-\d+)?$/.test(x.span) ? `Can't keep ${c.id}: the sealed words no longer hold what it cites.` : `Can't keep ${c.id}: the span ${x.span} doesn't contain “${x.quote}”. The span reads: “${words}”`;
  }
  return undefined;
}

const accepted = (c: Proposal, who: string): Write => ({ path: `${PATHS.corrections}/${c.id}.json`, after: body({ ...c, status: "accepted", decided_by: who, decided_on: today() }) });

function guard(m: Museum, c: Proposal) {
  const refusal = citeRefusal(m, c);
  if (refusal) throw new DeskError(422, refusal);
}

/** Both Stand entries on disk (the desk reads them; museum.ts doesn't need them). */
export function readBothStand(dir: string): { id: string; title: string; status: string; [k: string]: unknown }[] {
  // What is in git, and (for the owner at the laptop, who holds the key) what is sealed. Nobody else is handed a sealed entry.
  const sealed = readSealedEntries(dir) as unknown as { id: string; title: string; status: string; [k: string]: unknown }[];
  const ids = new Set(sealed.map((e) => e.id));
  return [...readBothStandGit(dir).filter((b) => !ids.has(b.id)), ...sealed].sort((a, b) => a.id.localeCompare(b.id));
}

/** Only what git holds: the public entries, and any private ones not yet moved into sealed storage. */
export function readBothStandGit(dir: string): { id: string; title: string; status: string; [k: string]: unknown }[] {
  const folder = join(dir, "src/model/both-stand");
  return existsSync(folder)
    ? readdirSync(folder)
        .filter((f) => f.endsWith(".json"))
        .sort()
        .map((f) => JSON.parse(readFileSync(join(folder, f), "utf8")))
    : [];
}

export function readLinks(dir: string): { id: string; from: string; to: string; basis: string; cites: Cite[]; [k: string]: unknown }[] {
  const file = join(dir, "src/model/links.json");
  return existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : [];
}

/** Keep a contradiction: a Both Stand entry with both claims cited, neither resolved. */
export function planKeepContradiction(dir: string, id: string, title: string, who: string): Plan {
  const m = readMuseum(dir);
  const c = proposal(m, id, "contradiction");
  guard(m, c);
  needCurrentTools(dir);
  const t = title.trim() || c.proposed_text;
  const taken = new Set(readBothStand(dir).map((b) => b.id));
  // The entry's name is random, never made from its title: a file name or id must not say what the entry is about.
  let bid = newEntryId();
  while (taken.has(bid)) bid = newEntryId();
  const [a, b] = c.cites!;
  const entry = opened({ id: bid, title: t, claim_a: a, claim_b: b, status: "standing", opened_by: who, opened_on: today(), from_proposal: c.id }, who, `Kept from ${c.id}; private until you release it.`);
  // A private entry's title never goes into a commit message: the history is carried by a push and by an export (MW-OVS-010).
  return { summary: canSeal(dir) ? `Both stand: a private entry (from ${c.id})` : `Both stand: ${t} (from ${c.id})`, writes: [{ path: `src/model/both-stand/${bid}.json`, after: body(entry) }, accepted(c, who)] };
}

export type QuestionFields = { title?: string; what_we_know?: string; what_we_dont?: string; what_might_answer_it?: string; evidence_needed?: string };

/** Keep a question or a gap: an open question, raised by its record, carrying the proposal's words. */
export function planKeepQuestion(dir: string, id: string, f: QuestionFields, who: string): Plan {
  const m = readMuseum(dir);
  const c = proposal(m, id);
  if (c.kind !== "question" && c.kind !== "gap") throw new DeskError(400, `${id} is a ${c.kind} proposal.`);
  guard(m, c);
  const record = c.kind === "question" ? c.question!.record : c.gap!.record;
  const need = (v: string | undefined, what: string) => {
    if (!v?.trim()) throw new DeskError(400, `${what} can't be empty: a question is bounded.`);
    return v.trim();
  };
  const title = need(f.title || (c.kind === "question" ? c.question!.text : c.proposed_text), "The question");
  const ids = new Set(m.questions.map((q) => q.id));
  const base = slugify(title).slice(0, 60).replace(/-+$/, "");
  let qid = base;
  for (let i = 2; ids.has(qid); i++) qid = `${base}-${i}`;
  const q = {
    id: qid,
    title,
    what_we_know: need(f.what_we_know, "What we know"),
    what_we_dont: need(f.what_we_dont || (c.kind === "gap" ? c.gap!.missing : ""), "What we don't"),
    what_might_answer_it: need(f.what_might_answer_it, "What might answer it"),
    evidence_needed: need(f.evidence_needed, "Evidence needed"),
    last_known_source: [record],
    entities: [],
    status: "open",
    evidence: [],
    curator: who,
    date: today(),
    from_proposal: c.id,
  };
  return { summary: `Open a question from ${c.id}: ${title}`, writes: [{ path: `${PATHS.questions}/${qid}.json`, after: body(q) }, accepted(c, who)] };
}

/** Keep a link: a quiet door between the two records, its basis cited on both sides. */
export function planKeepLink(dir: string, id: string, who: string): Plan {
  const m = readMuseum(dir);
  const c = proposal(m, id, "link");
  guard(m, c);
  const links = readLinks(dir);
  // Random, never the next in a sequence (Andrew, 2026-12-21): a link to a private record is held back from other sessions.
  if (!randomIdsAccepted(dir)) throw new DeskError(409, OLD_CHECK);
  const lid = randomId("ln-", new Set(links.map((l) => l.id)));
  const link = { id: lid, from: c.pair!.a, to: c.pair!.b, basis: c.basis, cites: c.cites, curator: who, date: today(), from_proposal: c.id };
  return { summary: `Link ${c.pair!.a} and ${c.pair!.b} (${c.basis}), from ${c.id}`, writes: [{ path: "src/model/links.json", after: body([...links, link]) }, accepted(c, who)] };
}

/** Keep a duplicate: the pair is marked for a merge, pending at the desk. Nothing merges yet. */
export function planKeepDuplicate(dir: string, id: string, who: string): Plan {
  const m = readMuseum(dir);
  const c = proposal(m, id, "duplicate");
  guard(m, c);
  return { summary: `Mark ${c.pair!.a} and ${c.pair!.b} for merging (${c.id})`, writes: [accepted(c, who)] };
}

/**
 * Merge a pair marked as a duplicate: the curator's act. One record stays,
 * with a dated note; the other is retired (its ID tombstoned, its files
 * gone), and the check refuses while anything still points at it.
 */
export function planMerge(dir: string, id: string, keep: string, who: string): Plan {
  const m = readMuseum(dir);
  const c = m.corrections.find((x) => x.id === id) as Proposal | undefined;
  if (!c || c.kind !== "duplicate") throw new DeskError(404, `No duplicate proposal ${id}.`);
  if (c.status !== "accepted") throw new DeskError(409, `${id} is ${c.status}; only a pair marked for merging is merged.`);
  const { a, b } = c.pair!;
  if (keep !== a && keep !== b) throw new DeskError(400, `Keep ${a} or ${b}.`);
  const gone = keep === a ? b : a;
  const retire = planRetire(dir, gone, `The same as ${keep} (${c.id}), merged by ${who}.`);
  const note = planNote(dir, keep, `${gone} merged into this record: the same thing twice (${c.id}).`);
  return {
    summary: `Merge ${gone} into ${keep} (${c.id})`,
    writes: [...retire.writes, ...note.writes, { path: `${PATHS.corrections}/${c.id}.json`, after: body({ ...c, status: "applied", decided_by: who, decided_on: today() }) }],
  };
}

/** Settle a Both Stand entry: only with a note saying how; the owner's decision unless closing evidence is cited. */
export function planSettle(dir: string, bid: string, note: string, who = "owner", resolution: "evidence" | "decision" = "decision", cites: Cite[] = []): Plan {
  return planSettleV2(readBothStand(dir) as never, bid, note, who, resolution, cites);
}

/** A field proposal's value, as the pack types it; a refusal if it does not fit. */
export function typed(value: string, type: "string" | "number" | "boolean", name: string): string | number | boolean {
  if (type === "number") {
    const n = Number(value);
    if (!/^-?\d+(\.\d+)?$/.test(value.trim()) || !Number.isFinite(n)) throw new DeskError(422, `${name} is a number; “${value}” isn't one.`);
    return n;
  }
  if (type === "boolean") {
    if (value !== "true" && value !== "false") throw new DeskError(422, `${name} is true or false.`);
    return value === "true";
  }
  return value;
}

/** How many distinct spans hold a field proposal's value: the machine's mechanical agreement, never a score. */
export const agreement = (c: Proposal) => new Set((c.cites ?? []).map((x) => x.span)).size;

/**
 * Keep field proposals: each sets a field on its record, from the span's own
 * words, and marks the proposal kept. `ids` names the ones to keep; with no
 * ids, every proposal the machine can vouch for mechanically (its value in
 * two or more distinct spans, and no rival value for the same field) is kept
 * at once. Nothing else is kept in bulk.
 */
export function planKeepFields(dir: string, ids: string[] | null, who: string): Plan {
  const m = readMuseum(dir);
  const pack = packFor(dir);
  if (!pack) throw new DeskError(409, "This museum names no pack, so there are no fields to keep.");
  const all = m.corrections.filter((c) => c.kind === "field" && (c.status === "proposed" || c.status === "held")) as Proposal[];
  let chosen: Proposal[];
  if (ids) {
    chosen = ids.map((id) => proposal(m, id, "field"));
  } else {
    const values = new Map<string, Set<string>>();
    for (const c of all) values.set(`${c.field!.record}:${c.field!.name}`, (values.get(`${c.field!.record}:${c.field!.name}`) ?? new Set()).add(c.proposed_text));
    chosen = all.filter((c) => c.status === "proposed" && agreement(c) >= 2 && values.get(`${c.field!.record}:${c.field!.name}`)!.size === 1 && !citeRefusal(m, c));
    if (!chosen.length) throw new DeskError(409, "Nothing here the machine can vouch for: a value must stand in two spans, with no rival.");
  }
  const records = new Map<string, Record<string, unknown>>();
  const writes: Write[] = [];
  const taught: Learn[] = [];
  for (const c of chosen) {
    guard(m, c);
    const f = c.field;
    if (!f) throw new DeskError(400, `${c.id} names no field.`);
    const def = pack.types[f.subtype]?.fields[f.name];
    if (!def || def.private) throw new DeskError(422, `${f.name} isn't a public field of ${f.subtype}.`);
    const r = records.get(f.record) ?? (m.records.find((x) => x.id === f.record) as Record<string, unknown> | undefined);
    if (!r) throw new DeskError(404, `No record ${f.record}.`);
    if (r.subtype && r.subtype !== f.subtype) throw new DeskError(409, `${f.record} is a ${r.subtype}, not a ${f.subtype}.`);
    // The cited quote is the photograph's spelling; when the owner has already taught the library their own, that is the value kept.
    const spelled = c.proposed_text.replace(/^[^:]*: /, "");
    const value = typed(c.canonical && def.type === "string" ? c.canonical : spelled, def.type, f.name);
    taught.push({ type: "kept", field: f.name, value: String(value) });
    records.set(f.record, { ...r, subtype: f.subtype, fields: { ...((r.fields as Record<string, unknown>) ?? {}), [f.name]: value } });
    writes.push(accepted(c, who));
  }
  for (const [rid, r] of records) writes.push({ path: `${PATHS.records}/${rid}.json`, after: body(r) });
  return teach(dir, { summary: chosen.length === 1 ? `Keep ${chosen[0].id}: ${chosen[0].proposed_text}` : `Keep ${chosen.length} fields the machine read twice`, writes }, taught, pack);
}

/**
 * The owner's own word for a field, typed at the desk: a human's write, not
 * a proposal, so it needs no cited span. Only a public field of the pack
 * (a private one belongs in the private register, which is not built yet);
 * the machine's open proposals for that field of that record are set aside.
 */
export function planEditField(dir: string, id: string, name: string, value: string, who: string): Plan {
  const m = readMuseum(dir);
  const pack = packFor(dir);
  if (!pack) throw new DeskError(409, "This museum names no pack, so there are no fields.");
  const r = m.records.find((x) => x.id === id) as Record<string, unknown> | undefined;
  if (!r) throw new DeskError(404, `No record ${id}.`);
  const subtype = (r.subtype as string | undefined) ?? Object.keys(pack.types)[0];
  const def = pack.types[subtype]?.fields[name];
  if (!def) throw new DeskError(422, `${name} isn't a field of ${subtype}.`);
  if (def.private) throw new DeskError(422, `${name} is private: it is kept in the private register, never here.`);
  const v = typed(value.trim(), def.type, name);
  const open = (m.corrections as Proposal[]).filter((c) => c.kind === "field" && c.status === "proposed" && c.field?.record === id && c.field.name === name);
  const rejected = open.map((c): Write => ({ path: `${PATHS.corrections}/${c.id}.json`, after: body({ ...c, status: "rejected", decided_by: who, decided_on: today() }) }));
  // What the owner's own word teaches: it is a term worth remembering; a proposed or held spelling that is a slip of it becomes
  // a variant (so the next photograph with that slip is recognised), and one that is something else was simply wrong.
  const taught: Learn[] = [];
  if (def.type === "string") {
    const before = ((r.fields as Record<string, unknown>) ?? {})[name];
    const spellings = [...open.map((c) => c.proposed_text.replace(/^[^:]*: /, "")), ...(typeof before === "string" ? [before] : [])];
    taught.push({ type: "kept", field: name, value: String(v) });
    for (const from of new Set(spellings)) if (from !== v) taught.push(slipOf(from, String(v)) ? { type: "corrected", field: name, from, to: String(v) } : { type: "dismissed", field: name, value: from });
  } else taught.push({ type: "kept", field: name, value: String(v) });
  return teach(dir, {
    summary: `Set ${name} of ${id} to ${v}`,
    writes: [{ path: `${PATHS.records}/${id}.json`, after: body({ ...r, subtype, fields: { ...((r.fields as Record<string, unknown>) ?? {}), [name]: v } }) }, ...rejected],
  }, taught, pack, subtype);
}
