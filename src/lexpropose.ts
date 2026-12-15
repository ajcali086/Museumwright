/**
 * Proposals from the keyword library, with no AI: field values the words on a
 * photograph state, in the collection's own vocabulary first. Same queue, same
 * citation rule as the model's: the value stands in every cited quote exactly
 * as the photograph spells it, and a private field is never proposed.
 */
import { allowlist, baseFor, matchSpan, newWords, patternHits, readLibrary, refused, type Library, type Hit } from "./lexicon.ts";
import { publicFields, type Pack } from "./pack.ts";
import { proposalItem, type Provenance } from "./records.ts";
import type { Item } from "./repo.ts";
import { inputHash } from "./util.ts";

export type LexSpan = { record: string; span: string; text: string; prov: Provenance; clarity?: number };

export type LexResult = { items: Item[]; byField: Record<string, number>; milliseconds: number; spans: number };

/** Field proposals for every record the spans belong to. Pure lookups; the library is read once by the caller and kept hot. */
export function libraryProposals(spans: LexSpan[], pack: Pack, lib: Library, opts: { subtype?: string; year?: number } = {}): LexResult {
  const t0 = performance.now();
  const subtype = opts.subtype ?? Object.keys(pack.types)[0];
  const fields = new Map(publicFields(pack, subtype));
  const base = baseFor(pack.name);
  const wanted = new Set(fields.keys());
  const items: Item[] = [];
  const byField: Record<string, number> = {};
  const byRecord = new Map<string, LexSpan[]>();
  for (const s of spans) if (s.text.trim()) byRecord.set(s.record, [...(byRecord.get(s.record) ?? []), s]);
  for (const [record, own] of byRecord) {
    const found = new Map<string, Hit & { rank: number }>();
    for (const s of own) {
      const hits = [...patternHits(s.text, wanted, opts.year), ...matchSpan(lib, base, { text: s.text, clarity: s.clarity }, wanted)];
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
      const holding = own.filter((s) => s.text.includes(h.surface));
      if (!holding.length) continue;
      perField.set(h.field, (perField.get(h.field) ?? 0) + 1);
      byField[h.field] = (byField[h.field] ?? 0) + 1;
      items.push(
        proposalItem({
          hash: inputHash("field", record, h.field, h.surface),
          kind: "field",
          cites: holding.map((s) => ({ ref: { hash: s.record }, span: s.span, quote: h.surface })),
          field: { record: { hash: record }, name: h.field, subtype },
          summary: () => `${h.field}: ${h.surface}`,
          rank: h.rank,
          ...(h.canonical ? { canonical: h.canonical } : {}),
          reason: h.canonical
            ? `Matched your library without a model: the photograph spells it “${h.surface}”, and your library spells that “${h.canonical}”. A proposal: the curator keeps it or holds it back.`
            : h.fromBase
              ? "Matched the base vocabulary for this kind of collection, without a model. A proposal: the curator keeps it or holds it back."
              : "Matched your collection's library, without a model. A proposal: the curator keeps it or holds it back.",
          model: "library",
          prov: holding[0].prov,
        }),
      );
    }
  }
  return { items, byField, milliseconds: performance.now() - t0, spans: spans.length };
}

/** For the null-state filter at upload: the pack's and the collection's words always pass. */
export function allowFor(dir: string, packName: string | undefined) {
  const lib = readLibrary(dir);
  return allowlist(lib, baseFor(packName));
}

export { newWords, readLibrary };
