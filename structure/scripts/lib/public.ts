/**
 * The public slice: what a visitor's render may read. It is built from
 * these folders and files only, and nothing else in this file names a
 * path. The corrections queue and meta/ are not among them, so a proposal
 * (a name the machine noticed, a correction not yet applied) has no path to
 * the public render: a build property, not a policy. check:model holds this
 * file to that list.
 */
import { readFolder, readJson } from "./files.ts";
import { loadPack, privateFieldNames } from "./pack.ts";
import { committedHidden, lessMerges, lessNamed, lessSources, lessWorth, noteIndex, heldBack, overlaps, rowCleared, wordsCleared, worthOf, type Gated } from "./notescan.ts";

export const PUBLIC_FOLDERS = ["src/model/records", "src/model/entities", "src/model/questions", "src/model/both-stand"] as const;
export const PUBLIC_FILES = ["src/model/museum.json", "src/model/evidence.json", "src/model/links.json"] as const;

/**
 * What no row is published with, whatever its kind (Duet's V2 of #134: some kinds had kept it): where it came from in the queue, which is
 * the desk's business, what is kept `private`, and the owner's override.
 */
const bare = <T>(r: T): T => {
  if (!r || typeof r !== "object") return r;
  const { from_proposal: _from, private: _private, note_override: _override, ...rest } = r as Record<string, unknown>;
  return rest as T;
};

type Row = Record<string, unknown>;

/**
 * Visibility. A record is `private`, `public` or `public-no-value`; one with
 * no visibility is public, so a museum from before this field is unchanged.
 * A private record, and everything that rests on it (evidence quoting it, a
 * disagreement or link citing it, a name anchored only to it), is left out
 * of the slice. A record's reserved `private` key is never published,
 * whatever its visibility: values and locations belong in private/, and this
 * is the backstop. `public-no-value` leaves out more than `public` does: its grade
 * and condition, and whatever in it, or resting on it, says what it is worth.
 */
export const HIDDEN = "private";
/**
 * Unverified records are off the visitor view by default (ruling, 2026-12-20, after the 0.1.16 retest found 158 of them public).
 * A record with no visibility of its own is public only when it is verified; the owner's explicit `public` or `public-no-value`
 * is the way to show an unverified one. A record with no status counts as unverified.
 */
export const heldOffByDefault = (r: Row) => r.visibility === undefined && r.status !== "verified" && r.status !== "not-held";
// A record's own words, read as the check reads them (this file may import only its own list).
const wordsOf = (r: Row) => [r.title, r.caption ?? "", r.credit ?? "", r.alt ?? "", ...((r.passages as { text: string }[] | undefined) ?? []).map((p) => p.text)].join("\n");
const recordOf = (span: string) => (span.startsWith("plate:") ? span.slice(6) : span.split("#")[0]);

/** The IDs retired, to hold back whatever still names one (Chief's V2, 2026-12-28): matched against, never published. Every museum has the list, so one that is missing, or can't be read, stops the build. */
function retiredIds(base: URL): string[] {
  const list = readJson<unknown>(base, "meta/tombstones.json", null);
  const ids = Array.isArray(list) ? list.map((t) => (t as { id?: unknown } | null)?.id) : [undefined];
  if (!ids.every((id): id is string => typeof id === "string" && !!id)) throw new Error("The list of retired IDs can't be read, so nothing can be published.");
  return ids;
}

/** The notes gate's index from what is committed (no key: sealed words are the push's to check). The build checks hand-written pages with it. */
export function noteGateIndex(base: URL) {
  const [allRecords, , , allBothStand] = PUBLIC_FOLDERS.map((dir) => readFolder(base, dir).map((f) => f.data as Row));
  const [museum] = PUBLIC_FILES.map((path) => readJson<unknown>(base, path, null));
  return heldBack(allRecords, noteIndex(committedHidden(allRecords, { bothStand: allBothStand, secret: privateFieldNames(loadPack(base, (museum as { pack?: string } | null)?.pack)), gone: retiredIds(base) }))).idx;
}

export function publicSlice(base: URL) {
  const [allRecords, allEntities, questions, allBothStand] = PUBLIC_FOLDERS.map((dir) =>
    readFolder(base, dir).map((f) => f.data as Row),
  );
  const [museum, allEvidence, allLinks] = PUBLIC_FILES.map((path) => readJson<unknown>(base, path, null));
  const secret = privateFieldNames(loadPack(base, (museum as { pack?: string } | null)?.pack));
  const hidden = new Set(allRecords.filter((r) => r.visibility === HIDDEN || heldOffByDefault(r)).map((r) => String(r.id)));
  // The notes S1 gate (Shuck, 2026-12-21): a shown record whose note mentions a hidden record, or a private value, is not published until the
  // owner edits the note or explicitly publishes anyway (`note_override`, for exactly these notes). It is then hidden like any other, so
  // nothing that rests on it is published either. Sealed text (in private/) is checked by whoever holds the key: the desk when the note is
  // written, and every push (the desk's and `mw sync`), so a hand edit made outside the desk is caught before it reaches the host.
  // The same for its title, text and public details, and for a record that names one held off this way (Andrew, 2026-12-28).
  const { held: noteHeld, idx: notes } = heldBack(allRecords, noteIndex(committedHidden(allRecords, { bothStand: allBothStand, secret, also: hidden, gone: retiredIds(base) })));
  for (const id of noteHeld) hidden.add(id);
  const out = (id: unknown) => typeof id === "string" && hidden.has(recordOf(id));
  // What points at a record is published only if that record is: one retired, or never given, is no more shown than one kept private.
  const shown = new Set(allRecords.map((r) => String(r.id)).filter((id) => !hidden.has(id)));
  const worth = worthOf(allRecords.filter((r) => !hidden.has(String(r.id))));
  const away = (id: unknown) => id !== undefined && id !== null && (!(typeof id === "string" && shown.has(recordOf(id))) || worth.gone(id));
  const cites = (c: unknown) => away((c as { span?: string } | undefined)?.span);
  /** Free text and every other word of a row (Chief's V2 of #134): cleared, or published anyway by the owner. */
  const cleared = (kind: Gated, r: Row) => rowCleared(kind, r, notes) && wordsCleared(kind, r, notes);

  const records = allRecords
    .filter((r) => !hidden.has(String(r.id)))
    // Words a machine read off a photograph (OCR) are the owner's to check, not the public's: they stay in the repository, never in the slice.
    .map(({ private: _private, note_override: _override, ...r }): Row => ({ ...lessMerges(r), ...(Array.isArray(r.passages) ? { passages: (r.passages as { machine_read?: boolean }[]).filter((p) => !p.machine_read) } : {}) }))
    .map((r) => {
      const f = r.fields as Record<string, unknown> | undefined;
      return f ? { ...r, fields: Object.fromEntries(Object.entries(f).filter(([k]) => !secret.has(k))) } : r;
    })
    .map((r) => (away(r.found_in) ? { ...r, found_in: undefined } : r))
    .map((r) => (r.found_in && r.follows && worth.gone(`${String(r.found_in)}#${String(r.follows)}`) ? { ...r, follows: undefined } : r))
    .map((r) => lessSources(r, notes))
    .map((r) => lessWorth(r).row);
  // MW-OVS-011: an alias source names the record that spells the alias; a name only a hidden record holds goes with it.
  const aliasesOf = (e: Row) =>
    Array.isArray(e.aliases)
      ? {
          aliases: (e.aliases as { name: string; sources?: string[] }[]).flatMap((a) => {
            if (!Array.isArray(a.sources) || !a.sources.length) return [a];
            const kept = a.sources.filter((x) => !away(x));
            return kept.length ? [{ ...a, sources: kept }] : [];
          }),
        }
      : {};
  const shownText = new Map(records.map((r) => [String(r.id), wordsOf(r)]));
  const entities = allEntities.filter((e) => wordsCleared("entity", e, notes)).flatMap((e): Row[] => { const x = worth.named(e); return x ? [x] : []; }).map(({ note_override: _o, ...e }): Row => e).flatMap((e) => {
    const anchors = (e.anchors as string[] | undefined) ?? [];
    const kept = anchors.filter((a) => !away(a));
    if (anchors.length && !kept.length) return [];
    const ent: Row = { ...e, ...(anchors.length ? { anchors: kept } : {}), ...aliasesOf(e) };
    if (!anchors.length) return [ent];
    const spelled = (n: unknown) => typeof n === "string" && !!n && kept.some((a) => shownText.get(recordOf(a))?.includes(n));
    // MW-OVS-020, MW-OVS-024: an alias typed with no source rests on no record, so on every anchored entity it stays only if a shown
    // anchor spells it (a name copied from a hidden record, typed onto an entity of shown records, is not published).
    const aliases = ((ent.aliases as { name: string; sources?: unknown[] }[] | undefined) ?? []).filter((a) => (Array.isArray(a.sources) && a.sources.length > 0) || spelled(a.name));
    const named: Row = Array.isArray(ent.aliases) ? { ...ent, aliases } : ent;
    if (kept.length === anchors.length) return [named];
    // MW-OVS-017: once a hidden anchor goes, the label stays only if a shown anchor spells it; else a shown alias a shown anchor spells
    // becomes the label; else the entity goes, so a name only a hidden record holds is never published.
    if (spelled(ent.label)) return [named];
    const next = aliases.find((a) => spelled(a.name));
    return next ? [{ ...named, label: next.name, aliases: aliases.filter((a) => a !== next) }] : [];
  });
  // An evidence link whose note mentions something kept private goes, unless the owner published it anyway (Andrew, 2026-12-21: gated the same way).
  const evidence = ((allEvidence as Row[] | null) ?? []).filter((e) => !away(e.record) && !cites(e.claim) && !worth.tells(e) && cleared("evidence", e)).map(({ note_override: _o, ...e }) => e);
  // BOTH_STAND_RELEASE_RULE: a pair is public only when the owner released it, never when a side is sealed, never when it rests on a withheld record.
  const sealedPair = (b: Row) => (Array.isArray(b.sealed_sides) && b.sealed_sides.length > 0) || [b.claim_a, b.claim_b].some((c) => String((c as { span?: string } | undefined)?.span ?? "").startsWith("sealed:"));
  const bothStand = allBothStand
    .filter((b) => b.released === true && !sealedPair(b) && !cites(b.claim_a) && !cites(b.claim_b))
    // Its settling note is published with it: one that mentions something kept private keeps the entry off, unless the owner published it anyway.
    .filter((b) => !(typeof b.settled_note === "string" && overlaps(b.settled_note, notes)) || rowCleared("bothstand", b, notes))
    .filter((b) => wordsCleared("bothstand", b, notes) && !worth.tells(b))
    .map(({ history: _h, leaning: _l, sealed_sides: _s, released: _r, believed_a: _ba, believed_b: _bb, note_override: _o, ...b }) => b)
    // MW-OVS-011: closing evidence that quotes a hidden record goes; the pair then reads as the owner's decision, with no citation to it.
    .map((b) => (Array.isArray(b.resolution_cites) && (b.resolution_cites as unknown[]).some(cites) ? (({ resolution_cites: _rc, ...rest }) => ({ ...rest, resolution: "decision" }))(b) : b));
  // MW-OVS-011: a link stays when both its ends are shown, but a citation into a hidden record (the check allows extra ones) is dropped.
  const links = ((allLinks as Row[] | null) ?? [])
    .filter((l) => !away(l.from) && !away(l.to) && !worth.tells(l) && wordsCleared("link", l, notes))
    .map(({ note_override: _o, ...l }): Row => l)
    .map((l) => (Array.isArray(l.cites) && (l.cites as unknown[]).some(cites) ? { ...l, cites: (l.cites as unknown[]).filter((c) => !cites(c)) } : l));
  const leftOut = new Set(((allEvidence as Row[] | null) ?? []).map((e) => String(e.id)).filter((id) => !evidence.some((e) => String(e.id) === id)));
  // A question whose words mention something kept private goes, unless the owner published it anyway (gated the same way as notes).
  const asked = questions.filter((q) => cleared("question", q) && !worth.tells(q)).map(({ note_override: _o, ...q }) => q).map((q) => ({
    ...q,
    ...(Array.isArray(q.last_known_source) ? { last_known_source: (q.last_known_source as string[]).filter((x) => !away(x)) } : {}),
    ...(Array.isArray(q.evidence) ? { evidence: (q.evidence as string[]).filter((x) => !out(x) && !leftOut.has(x)) } : {}),
  }));
  // An entity's note that mentions something kept private is left out (the owner's override is for a record's notes, as ruled).
  const entityNotes = (e: Row): Row => (Array.isArray(e.notes) ? { ...e, notes: (e.notes as { note?: unknown }[]).filter((n) => !(typeof n?.note === "string" && overlaps(n.note, notes))) } : e);
  // The museum's own details, less any that name such an ID, unless the owner published them anyway.
  const { note_override: _m, ...about } = (museum ?? {}) as Row;
  const own = museum && !wordsCleared("museum", museum as Row, notes) ? lessNamed(about, notes) : museum ? about : museum;
  return { museum: bare(own), records: records.map(bare), entities: entities.map(entityNotes).map(bare), questions: asked.map(bare), evidence: evidence.map(bare), bothStand: bothStand.map(bare), links: links.map(bare) };
}
