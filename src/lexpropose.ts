/**
 * Proposals from the keyword library, with no AI: field values the words on a
 * photograph state, in the collection's own vocabulary first. Same queue, same
 * citation rule as the model's: the value stands in every cited quote exactly
 * as the photograph spells it, and a private field is never proposed.
 */
import { splitSeams, type Seam } from "./seams.ts";
import { enabled } from "./synphorus.ts";
import { nearMisses, vocabFor } from "./typos.ts";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { allowlist, allowNormalized, baseFor, matchSpan, newWords, patternHits, readLibrary, refused, type Library, type Hit } from "./lexicon.ts";
import { publicFields, type Pack } from "./pack.ts";
import { proposalItem, type Provenance } from "./records.ts";
import type { Item } from "./repo.ts";
import { inputHash } from "./util.ts";

export type LexSpan = { record: string; span: string; text: string; prov: Provenance; clarity?: number };

export type LexResult = { items: Item[]; byField: Record<string, number>; milliseconds: number; spans: number; seams: number };

/** Field proposals for every record the spans belong to. Pure lookups; the library is read once by the caller and kept hot. */
export function libraryProposals(spans: LexSpan[], pack: Pack, lib: Library, opts: { subtype?: string; year?: number; /** Names of the museum's entities, a second vocabulary for typo recovery. */ entities?: { field: string; canon: string }[] } = {}): LexResult {
  const t0 = performance.now();
  const subtype = opts.subtype ?? Object.keys(pack.types)[0];
  const fields = new Map(publicFields(pack, subtype));
  const base = baseFor(pack.name);
  const wanted = new Set(fields.keys());
  const items: Item[] = [];
  const byField: Record<string, number> = {};
  const byRecord = new Map<string, LexSpan[]>();
  for (const s of spans) if (s.text.trim()) byRecord.set(s.record, [...(byRecord.get(s.record) ?? []), s]);
  // Stage one: seams. Glued tokens (1986FLEER, PSA10) are read with spaces put in; the span itself is untouched.
  const known = allowNormalized(allowlist(lib, base));
  const seamsOf = new Map<LexSpan, { text: string; seams: Seam[] }>();
  let seamCount = 0;
  for (const s of spans) {
    const r = enabled("seams") ? splitSeams(s.text, known, opts.year) : { text: s.text, seams: [] as Seam[] };
    seamsOf.set(s, r);
    seamCount += r.seams.length;
  }
  for (const [record, own] of byRecord) {
    const found = new Map<string, Hit & { rank: number }>();
    for (const s of own) {
      const seen = seamsOf.get(s)!;
      const exact = matchSpan(lib, base, { text: seen.text, clarity: s.clarity }, wanted);
      // Stage three: a word one slip from one the collection knows (B0WMAN) is proposed as printed, under the collection's spelling.
      const explained = new Set(exact.flatMap((h) => h.surface.toUpperCase().split(/\s+/)));
      const near = !enabled("typos") ? [] : nearMisses(seen.text, vocabFor(lib, base, wanted, opts.entities ?? []), explained).map((n): Hit => ({ field: n.field, surface: n.surface, canonical: n.canon, score: n.weight * (s.clarity ?? 1), fromBase: false, nearMiss: true as const }));
      const hits = [...patternHits(seen.text, wanted, opts.year), ...exact, ...near];
      for (const h of hits) {
        const def = fields.get(h.field);
        if (!def || def.type === "boolean") continue;
        if (def.type === "number" && !/^-?\d+(\.\d+)?$/.test(h.surface)) continue;
        if (refused(lib, h.field, h.surface)) continue;
        const k = `${h.field}=${h.surface}`;
        const prev = found.get(k);
        // The same value standing in more spans is worth more: it will carry more citations.
        if (!prev || prev.rank < h.score) found.set(k, { ...h, rank: (prev?.rank ?? 0) + h.score * (prev ? 0.5 : 1) });
        else prev.rank += h.score * 0.5;
      }
    }
    const perField = new Map<string, number>();
    for (const h of [...found.values()].sort((a, b) => b.rank - a.rank)) {
      if ((perField.get(h.field) ?? 0) >= 4) continue;
      // A value stands in a span as printed, or inside a glued token the seam splitter opened: then the quote is the glued token itself.
      const quoteIn = (s: LexSpan) => {
        const g = seamsOf.get(s)!.seams.find((x) => x.parts.some((p) => p.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, "") === h.surface || p === h.surface));
        // Cited as the glued token when that is where it was read; the glued token holds the value, so the rule holds.
        if (g && g.original.includes(h.surface)) return { quote: g.original, glued: g.original as string | undefined };
        return s.text.includes(h.surface) ? { quote: h.surface, glued: undefined as string | undefined } : undefined;
      };
      const holding = own.flatMap((s) => { const q = quoteIn(s); return q ? [{ s, ...q }] : []; });
      if (!holding.length) continue;
      const glued = holding.find((x) => x.glued)?.glued;
      perField.set(h.field, (perField.get(h.field) ?? 0) + 1);
      byField[h.field] = (byField[h.field] ?? 0) + 1;
      items.push(
        proposalItem({
          hash: inputHash("field", record, h.field, h.surface),
          kind: "field",
          cites: holding.map((x) => ({ ref: { hash: x.s.record }, span: x.s.span, quote: x.quote })),
          field: { record: { hash: record }, name: h.field, subtype },
          summary: () => `${h.field}: ${h.surface}`,
          rank: h.rank,
          ...(h.canonical ? { canonical: h.canonical } : {}),
          reason: h.nearMiss
            ? `Possibly a misreading: the photograph says “${h.surface}”, and your collection knows “${h.canonical}”. Matched by shape, without a model. A proposal: the curator keeps it or holds it back.`
            : glued
            ? `Read from the glued token “${glued}” by splitting it where the words meet, without a model. The original token is untouched in the sealed words. A proposal: the curator keeps it or holds it back.`
            : h.canonical
            ? `Matched your library without a model: the photograph spells it “${h.surface}”, and your library spells that “${h.canonical}”. A proposal: the curator keeps it or holds it back.`
            : h.fromBase
              ? "Matched the base vocabulary for this kind of collection, without a model. A proposal: the curator keeps it or holds it back."
              : "Matched your collection's library, without a model. A proposal: the curator keeps it or holds it back.",
          model: "library",
          prov: holding[0].s.prov,
        }),
      );
    }
  }
  return { items, byField, milliseconds: performance.now() - t0, spans: spans.length, seams: seamCount };
}

/** For the null-state filter at upload: the pack's and the collection's words always pass. */
export function allowFor(dir: string, packName: string | undefined) {
  const lib = readLibrary(dir);
  return allowlist(lib, baseFor(packName));
}

export { newWords, readLibrary };

/** Names of the museum's entities as a vocabulary: people become values of the pack's `player` field when it has one. Single words, as typo recovery matches words. */
export function entityVocab(dir: string, pack: Pack | null): { field: string; canon: string }[] {
  const folder = join(dir, "src/model/entities");
  const fields = new Set(Object.values(pack?.types ?? {}).flatMap((t) => Object.entries(t.fields).filter(([, d]) => !d.private).map(([n]) => n)));
  if (!existsSync(folder) || !fields.has("player")) return [];
  const out: { field: string; canon: string }[] = [];
  for (const f of readdirSync(folder).filter((x) => x.endsWith(".json"))) {
    try {
      const e = JSON.parse(readFileSync(join(folder, f), "utf8")) as { kind?: string; label?: string; aliases?: { name: string }[] };
      if (e.kind !== "person") continue;
      for (const name of [e.label ?? "", ...(e.aliases ?? []).map((a) => a.name)]) for (const w of name.match(/[A-Za-z]{4,}/g) ?? []) out.push({ field: "player", canon: w });
    } catch {
      /* a record that doesn't parse is the check's to report, not ours */
    }
  }
  return out;
}
