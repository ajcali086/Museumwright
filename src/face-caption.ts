/**
 * Face-to-caption proposals, version 1: a named face against a generic caption.
 *
 * The rules (the designer's, 2026-12-16 and 2026-12-17; docs/face-to-caption-spec.md):
 *  - Face identity is evidence, not an edit. A caption is never rewritten; a
 *    kept suggestion is a sealed reading beside it, in a Both Stand entry with
 *    a sealed side. This file never touches a caption.
 *  - A fixed phrase list, no model. Nothing outside the list is found.
 *  - A position word ("on the left") is proposed only when exactly one face
 *    lies in that part of the picture and it is a named one. Anything unclear
 *    is an ask, never a proposal.
 *  - The name, the person and the cluster live only in the sealed face state.
 *    Nothing here is written anywhere else.
 *  - Dismissals are recorded and shown. A phrase-and-person pairing dismissed
 *    on DEMOTE_AFTER different photographs stops being suggested, visibly, and
 *    the owner can undo that. No other learning exists.
 */
import { createHash, createHmac, randomBytes } from "node:crypto";

export const PHRASES = [
  "a man", "the man", "an older man", "a young man", "a boy", "the boy",
  "a woman", "the woman", "an older woman", "a young woman", "a girl", "the girl",
  "a child", "the child", "a person", "the person", "someone", "a stranger",
  "an unidentified man", "an unidentified woman", "unknown man", "unknown woman",
] as const;

export const DEMOTE_AFTER = 2;

export type Side = "left" | "centre" | "right";
export type Slot = { phrase: string; quote: string; start: number; end: number; side: Side | null };

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const POSITION = "(?:\\s*,?\\s*(?:(?:standing|seated|sitting)\\s+)?(?:on|at|to|in)\\s+the\\s+(?:far\\s+)?(left|right|centre|center|middle))?";
const FINDER = new RegExp(`\\b(${[...PHRASES].sort((a, b) => b.length - a.length).map(esc).join("|")})\\b${POSITION}`, "gi");

/** Every phrase from the list in the words, with the position word after it if there is one. `quote` is verbatim. */
export function findPhrases(text: string): Slot[] {
  const out: Slot[] = [];
  for (const m of text.matchAll(FINDER)) {
    const where = m[2]?.toLowerCase();
    out.push({ phrase: m[1].toLowerCase(), quote: m[0], start: m.index!, end: m.index! + m[0].length, side: where === "left" ? "left" : where === "right" ? "right" : where ? "centre" : null });
  }
  return out;
}

export type OnPhoto = { key: string; box: [number, number, number, number]; person?: string };
export type Verdict =
  | { kind: "propose"; slot: Slot; person: string; face: string }
  | { kind: "ask"; slot: Slot; why: string };

const zone = (b: OnPhoto["box"]): Side => {
  const cx = b[0] + b[2] / 2;
  return cx < 1 / 3 ? "left" : cx > 2 / 3 ? "right" : "centre";
};

/**
 * What the faces in one photograph allow for the phrases in its caption.
 * No named face: nothing to say. Otherwise each phrase is proposed (one clear
 * match) or asked about (anything less), never guessed.
 */
export function verdicts(slots: Slot[], faces: OnPhoto[]): Verdict[] {
  if (!slots.length || !faces.some((f) => f.person)) return [];
  const out: Verdict[] = [];
  const used = new Map<string, number>();
  for (const slot of slots) {
    if (slot.side) {
      const inZone = faces.filter((f) => zone(f.box) === slot.side);
      if (inZone.length !== 1) { out.push({ kind: "ask", slot, why: inZone.length ? `${inZone.length} faces are on the ${slot.side} of this picture, so it can't tell which one the caption means.` : `No face is on the ${slot.side} of this picture.` }); continue; }
      if (!inZone[0].person) { out.push({ kind: "ask", slot, why: `The face on the ${slot.side} isn't one you have named.` }); continue; }
      out.push({ kind: "propose", slot, person: inZone[0].person, face: inZone[0].key });
      used.set(inZone[0].key, (used.get(inZone[0].key) ?? 0) + 1);
      continue;
    }
    if (slots.length > 1) { out.push({ kind: "ask", slot, why: "The caption names more than one person, so it can't tell which is which." }); continue; }
    if (faces.length !== 1) { out.push({ kind: "ask", slot, why: `There are ${faces.length} faces in this picture, so it can't tell which one the caption means.` }); continue; }
    if (!faces[0].person) { out.push({ kind: "ask", slot, why: "The face in this picture isn't one you have named." }); continue; }
    out.push({ kind: "propose", slot, person: faces[0].person, face: faces[0].key });
    used.set(faces[0].key, 1);
  }
  // Two phrases landing on one face is no clear match for either.
  return out.map((v) => (v.kind === "propose" && (used.get(v.face) ?? 0) > 1 ? { kind: "ask", slot: v.slot, why: "Two phrases in the caption point at the same face." } as Verdict : v));
}

/** The caption as it would read with the name in. Display only: nothing is written to the caption. */
export const readingOf = (text: string, slot: Slot, name: string) => text.slice(0, slot.start) + name + text.slice(slot.end);

/**
 * A stable id for one suggestion, keyed with a random secret kept only in the
 * sealed state, so it cannot be recomputed from a record and a guessed person.
 * It never leaves the sealed state and the desk's own answers: it is not a
 * file name, not a reference in git.
 */
export const suggestionId = (salt: string, record: string, slot: Slot, person: string) => "fc-" + createHmac("sha256", salt).update(`${record}|${slot.start}|${slot.quote}|${person}`).digest("hex").slice(0, 10);
/** The id the first build derived with no secret. Used only to recognise old sealed entries, never to make new ones. */
export const legacySuggestionId = (record: string, slot: Slot, person: string) => "fc-" + createHash("sha256").update(`${record}|${slot.start}|${slot.quote}|${person}`).digest("hex").slice(0, 10);
export const legacyReadingRef = (id: string) => "cr-" + createHash("sha256").update(`ref|${id}`).digest("hex").slice(0, 12);
/** What goes into git for a kept reading: a pair name and a sealed reference, each random and unrelated to anything else. */
export const newPairId = () => "fc-" + randomBytes(6).toString("hex");
export const newReadingRef = () => "cr-" + randomBytes(8).toString("hex");

export type Dismissal = { id: string; at: string; record: string; hash: string; phrase: string; person: string };
export type Reading = { id: string; ref: string; at: string; record: string; quote: string; person: string; text: string; pair: string };
export type CaptionState = { /** A random secret for suggestion ids; sealed with the rest, made once. */ salt: string; dismissals: Dismissal[]; readings: Reading[]; /** Pairings the owner brought back after they were stopped. */ restored: string[] };
export const emptyCaptions = (): CaptionState => ({ salt: randomBytes(16).toString("hex"), dismissals: [], readings: [], restored: [] });

export const pairKey = (phrase: string, person: string) => `${phrase.toLowerCase()}|${person}`;

/** Pairings no longer suggested: dismissed on enough different photographs and not brought back. Shown to the owner. */
export function stopped(c: CaptionState): { phrase: string; person: string; photographs: number }[] {
  const by = new Map<string, Set<string>>();
  for (const d of c.dismissals) by.set(pairKey(d.phrase, d.person), (by.get(pairKey(d.phrase, d.person)) ?? new Set()).add(d.hash));
  return [...by].filter(([k, hs]) => hs.size >= DEMOTE_AFTER && !c.restored.includes(k)).map(([k, hs]) => { const [phrase, person] = k.split("|"); return { phrase, person, photographs: hs.size }; });
}

export type Photo = { hash: string; record: string; caption: string; faces: OnPhoto[] };
export type Suggestion = { id: string; record: string; hash: string; phrase: string; quote: string; person: string; face: string; reading: string };
export type Ask = { record: string; hash: string; phrase: string; quote: string; why: string };

/** Suggestions and asks for every photograph, minus what the owner has kept, dismissed or stopped. */
export function suggest(photos: Photo[], names: (person: string) => string | undefined, c: CaptionState): { suggestions: Suggestion[]; asks: Ask[] } {
  const stop = new Set(stopped(c).map((s) => pairKey(s.phrase, s.person)));
  const done = new Set([...c.readings.map((r) => r.id), ...c.dismissals.map((d) => d.id)]);
  const salt = c.salt;
  const suggestions: Suggestion[] = [];
  const asks: Ask[] = [];
  for (const p of photos) {
    if (!p.caption) continue;
    for (const v of verdicts(findPhrases(p.caption), p.faces)) {
      if (v.kind === "ask") { asks.push({ record: p.record, hash: p.hash, phrase: v.slot.phrase, quote: v.slot.quote, why: v.why }); continue; }
      const name = names(v.person);
      const id = suggestionId(salt, p.record, v.slot, v.person);
      if (!name || done.has(id) || done.has(legacySuggestionId(p.record, v.slot, v.person)) || stop.has(pairKey(v.slot.phrase, v.person))) continue;
      suggestions.push({ id, record: p.record, hash: p.hash, phrase: v.slot.phrase, quote: v.slot.quote, person: v.person, face: v.face, reading: readingOf(p.caption, v.slot, name) });
    }
  }
  return { suggestions, asks };
}
