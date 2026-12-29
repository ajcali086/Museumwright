/**
 * The model's checks. Each returns the problems it finds, as lines naming
 * the file or ID; an empty list is a pass. An empty museum passes: the
 * build's first green comes before any content exists.
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  ENTITY_KINDS,
  LINK_BASES,
  PROPOSAL_KINDS,
  loadModel,
  recordText,
  spanRecord,
  spans,
  type Model,
  type Sequence,
} from "./model.ts";
import { metadataIn } from "./media-check.ts";
import { loadPack, packProblems } from "./pack.ts";
import { listedFiles, listedNames } from "./publicfiles.ts";
import { readWhen } from "./when.ts";
import { heldOffByDefault, PUBLIC_FILES, PUBLIC_FOLDERS, publicSlice } from "./public.ts";

const iso = /^\d{4}-\d{2}-\d{2}$/;
const instant = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/;
const fail = (cond: boolean, msg: string) => (cond ? [] : [msg]);
const dupes = (ids: string[]) => ids.filter((id, i) => ids.indexOf(id) !== i);

const RECORD_KINDS = ["image", "document", "object", "log"];
const RECORD_STATUSES = ["verified", "unverified", "not-held"];
const CORRECTION_STATUSES = ["proposed", "accepted", "applied", "rejected", "held"];

type Check = { name: string; run: (m: Model, base: URL) => string[] };

/**
 * A decided proposal citing a record since retired (merged into another,
 * say) is history: its citation stands. One still undecided does not, and
 * keeps the record from being retired until the curator decides it.
 */
const retiredSpan = (m: Model) => {
  const dead = new Set((m.tombstones ?? []).map((t) => t.id));
  return (c: { status: string }, span: string | undefined) => !!span && c.status !== "proposed" && dead.has(spanRecord(span));
};

/** A sequence-shaped ID's number, or undefined if the ID isn't one of the sequence's. */
function seqNumber(seq: Sequence, id: string): number | undefined {
  const m = new RegExp(`^${seq.prefix.replace(/[-]/g, "\\-")}(\\d+)$`).exec(id);
  return m ? Number(m[1]) : undefined;
}

const isItemRecord = (r: { kind: string; source?: Record<string, unknown> }) => r.kind === "object" && Array.isArray(r.source?.bytes_hashes);

export const checks: Check[] = [
  {
    name: "the structure is in place: the museum record, sequences and tombstones",
    run: (m) => [
      ...fail(!!m.museum?.slug && !!m.museum?.title, "src/model/museum.json: no slug or title"),
      ...fail(
        !!m.sequences?.record && !!m.sequences?.correction && !!m.sequences?.claims,
        "meta/sequences.json: missing or malformed",
      ),
      ...fail(Array.isArray(m.tombstones), "meta/tombstones.json: missing or not a list"),
    ],
  },
  {
    name: "each record, question and correction is filed under its ID, each entity under its slug",
    run: (m) => [
      ...m.files.records.flatMap(({ file, data }) => fail(file === `${data.id}.json`, `records/${file}: ID ${data.id}`)),
      ...m.files.questions.flatMap(({ file, data }) => fail(file === `${data.id}.json`, `questions/${file}: ID ${data.id}`)),
      ...m.files.corrections.flatMap(({ file, data }) => fail(file === `${data.id}.json`, `corrections/${file}: ID ${data.id}`)),
      ...m.files.entities.flatMap(({ file, data }) => fail(file === `${data.slug}.json`, `entities/${file}: slug ${data.slug}`)),
      ...m.files.bothStand.flatMap(({ file, data }) => fail(file === `${data.id}.json`, `both-stand/${file}: ID ${data.id}`)),
    ],
  },
  {
    name: "IDs are well formed and unique",
    run: (m) => [
      ...m.records.flatMap((r) => fail(/^[a-z0-9-]+$/.test(r.id ?? ""), `record ${r.id}: malformed`)),
      ...m.entities.flatMap((e) => [
        ...fail(/^[0-9a-f]{8}$/.test(e.id ?? ""), `entity ${e.slug}: ID ${e.id} malformed`),
        ...fail(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(e.slug ?? ""), `entity ${e.id}: slug ${e.slug} malformed`),
      ]),
      ...m.questions.flatMap((q) => fail(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(q.id ?? ""), `question ${q.id}: malformed`)),
      ...m.corrections.flatMap((c) => fail(/^c-[a-z0-9-]+$/.test(c.id ?? ""), `correction ${c.id}: malformed`)),
      // New IDs are random, evidence and links too (Andrew, 2026-12-21): ev- and three digits as before, or ev- and 8 to 10 letters and digits.
      ...m.evidence.flatMap((l) => fail(/^ev-(\d{3}|[0-9a-z]{8,10})$/.test(l.id ?? ""), `evidence ${l.id}: malformed`)),
      ...dupes(m.records.map((r) => r.id)).map((id) => `record ${id}: duplicate`),
      ...dupes(m.entities.map((e) => e.id)).map((id) => `entity ${id}: duplicate ID`),
      ...dupes(m.questions.map((q) => q.id)).map((id) => `question ${id}: duplicate`),
      ...dupes(m.corrections.map((c) => c.id)).map((id) => `correction ${id}: duplicate`),
      ...dupes(m.evidence.map((l) => l.id)).map((id) => `evidence ${id}: duplicate`),
    ],
  },
  {
    // What OCR reads off an item's photographs can hold anything the label does (a slab's certificate number among it).
    // It is sealed in the private register, never in a record, which is in git and may be shown.
    name: "an item's record holds none of the words read off its photographs (they are sealed in private/ocr)",
    run: (m) =>
      m.records.filter(isItemRecord).flatMap((r) => {
        const rec = r as unknown as Record<string, unknown>;
        const allowed = ["id", "kind", "title", "credit", "caption", "alt", "visibility", "rights_holder", "held", "status", "media", "source", "notes", "note_override", "subtype", "fields"];
        const sourceKeys = ["url", "file", "file_url", "page", "bytes_hashes", "extracted_at", "input_hash", "tool"];
        const problems: string[] = [];
        for (const k of Object.keys(rec)) if (!allowed.includes(k)) problems.push(`${r.id}: has a field "${k}" an item doesn't have (the words read off a photograph are sealed, not kept here)`);
        for (const k of Object.keys((rec.source as Record<string, unknown>) ?? {})) if (!sourceKeys.includes(k)) problems.push(`${r.id}: source names "${k}", which an item's source doesn't have`);
        if ((r.passages ?? []).length) problems.push(`${r.id}: an item has no passages: words read off a photograph are sealed in private/ocr, not kept in the record`);
        const walk = (v: unknown, path: string) => {
          if (typeof v === "string" && v.length > 300) problems.push(`${r.id}: ${path} is ${v.length} characters; long text here may be words read off a photograph`);
          else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${path}[${i}]`));
          else if (v && typeof v === "object")
            for (const [k, x] of Object.entries(v)) {
              if (/ocr|machine_read|read_?text|scan_?(text|words)|label_?(text|words)|transcri/i.test(k)) problems.push(`${r.id}: ${path}.${k} looks like words read off a photograph`);
              walk(x, `${path}.${k}`);
            }
        };
        walk(rec, "record");
        return problems;
      }),
  },
  {
    name: "each record has a kind, a title and a status; held and status agree; a held copy is a file or the text; every file named exists",
    run: (m, base) =>
      m.records.flatMap((r) => {
        const media = r.media ?? [];
        const passages = r.passages ?? [];
        return [
          ...fail(RECORD_KINDS.includes(r.kind), `${r.id}: kind ${r.kind}`),
          ...fail(!!r.title?.trim(), `${r.id}: no title`),
          ...fail(RECORD_STATUSES.includes(r.status), `${r.id}: status ${r.status}`),
          ...fail(r.held === (r.status !== "not-held"), `${r.id}: held ${r.held}, status ${r.status}`),
          ...(r.held
            ? fail(media.length > 0 || passages.length > 0, `${r.id}: held, but no file and no text`)
            : fail(media.length === 0, `${r.id}: not held, names files`)),
          ...media.flatMap((path) => fail(listedFiles(fileURLToPath(base), path).length > 0, `${r.id}: ${path} missing`)),
          ...dupes(passages.map((p) => p.id)).map((id) => `${r.id}: passage ${id} twice`),
          ...passages.flatMap((p) => fail(/^[a-z0-9-]+$/.test(p.id ?? "") && typeof p.text === "string", `${r.id}: passage ${p.id} malformed`)),
          ...(r.found_in
            ? fail(m.records.some((x) => x.id === r.found_in) && r.found_in !== r.id, `${r.id}: found in ${r.found_in}, no such record`)
            : []),
          ...(r.notes ?? []).flatMap((n) => fail(iso.test(n.date ?? "") && !!n.note?.trim(), `${r.id}: a note undated or empty`)),
        ];
      }),
  },
  {
    name: "a record mw wrote says where from and when, and its input hash claims its ID",
    run: (m) =>
      m.records.flatMap((r) => {
        const s = r.source;
        if (!s) return [];
        return [
          ...fail(!!(s.url || s.file), `${r.id}: source names no URL or file`),
          ...fail(instant.test(s.extracted_at ?? ""), `${r.id}: extracted_at ${s.extracted_at}`),
          ...fail(!!s.input_hash && m.sequences?.claims[s.input_hash] === r.id, `${r.id}: its input hash doesn't claim it in meta/sequences.json`),
        ];
      }),
  },
  {
    name: "IDs are claimed once: no ID claimed twice, none past its sequence, none tombstoned in use",
    run: (m) => {
      if (!m.sequences || !Array.isArray(m.tombstones)) return [];
      const { record, correction, claims } = m.sequences;
      const claimed = Object.values(claims);
      const dead = new Set(m.tombstones.map((t) => t.id));
      const live = [...m.records.map((r) => r.id), ...m.corrections.map((c) => c.id)];
      return [
        ...[record, correction].flatMap((s) =>
          fail(typeof s.prefix === "string" && Number.isInteger(s.next) && s.next >= 1 && Number.isInteger(s.width), `sequence ${s.prefix}: malformed`),
        ),
        ...dupes(claimed).map((id) => `${id}: claimed by two inputs`),
        ...claimed.flatMap((id) => {
          const seq = id.startsWith(correction.prefix) ? correction : record;
          // New IDs are random (Shuck, 2026-12-21): only one shaped as a sequence number is held to its sequence.
          const n = seqNumber(seq, id);
          return fail(n === undefined || n < seq.next, `${id}: claimed, but past its sequence (next ${seq.next})`);
        }),
        ...live.flatMap((id) => fail(!dead.has(id), `${id}: tombstoned, but in use`)),
        ...m.tombstones.flatMap((t) => fail(!!t.id && iso.test(t.date ?? "") && !!t.reason?.trim(), `tombstone ${t.id}: needs an ID, a date and a reason`)),
        ...dupes(m.tombstones.map((t) => t.id)).map((id) => `tombstone ${id}: twice`),
      ];
    },
  },
  {
    name: "each entity is anchored: at least one record, every anchor exists, one spells its name, each alias as its sources write it",
    run: (m) =>
      m.entities.flatMap((e) => {
        const anchors = e.anchors ?? [];
        const names = [e.label, ...(e.aliases ?? []).map((a) => a.name)];
        const rec = (id: string) => m.records.find((r) => r.id === id);
        return [
          ...fail(ENTITY_KINDS.includes(e.kind), `${e.slug}: kind ${e.kind}`),
          ...fail(!!e.label?.trim(), `${e.slug}: no label`),
          ...fail(anchors.length > 0, `${e.slug}: no anchor; a kept name needs the record that spells it`),
          ...anchors.flatMap((id) => fail(!!rec(id), `${e.slug}: anchor ${id}, no such record`)),
          ...(anchors.length
            ? fail(anchors.some((id) => { const r = rec(id); return !!r && names.some((n) => recordText(r).includes(n)); }), `${e.slug}: no anchor spells "${e.label}" or an alias`)
            : []),
          ...(e.aliases ?? []).flatMap((a) =>
            (a.sources ?? []).flatMap((id) => {
              const r = rec(id);
              return r ? fail(recordText(r).includes(a.name), `${e.slug}: ${id} doesn't write "${a.name}"`) : [`${e.slug}: alias source ${id}, no such record`];
            }),
          ),
        ];
      }),
  },
  {
    name: "each question is bounded, its references resolve, and one closes only on evidence",
    run: (m) =>
      m.questions.flatMap((q) => [
        ...["title", "what_we_know", "what_we_dont", "what_might_answer_it", "evidence_needed", "curator"].flatMap((k) =>
          fail(!!String((q as Record<string, unknown>)[k] ?? "").trim(), `${q.id}: no ${k}`),
        ),
        ...fail(iso.test(q.date ?? ""), `${q.id}: date ${q.date}`),
        ...fail(["open", "answered"].includes(q.status), `${q.id}: status ${q.status}`),
        ...(q.last_known_source ?? []).flatMap((id) => fail(m.records.some((r) => r.id === id), `${q.id}: rests on ${id}, no such record`)),
        ...(q.entities ?? []).flatMap((id) => fail(m.entities.some((e) => e.id === id), `${q.id}: entity ${id}, none such`)),
        ...(q.evidence ?? []).flatMap((id) => fail(m.evidence.some((l) => l.id === id), `${q.id}: evidence ${id}, none such`)),
        ...(q.status === "answered" ? fail((q.evidence ?? []).length > 0, `${q.id}: answered, on no evidence`) : []),
      ]),
  },
  {
    name: "each evidence link quotes its span verbatim, names a record, and every contradiction is carried by a question",
    run: (m) => {
      const text = spans(m.records);
      return m.evidence.flatMap((l) => [
        ...fail(m.records.some((r) => r.id === l.record), `${l.id}: record ${l.record}, none such`),
        ...fail(["supports", "contradicts", "qualifies"].includes(l.type), `${l.id}: type ${l.type}`),
        ...fail(text.has(l.claim?.span), `${l.id}: span ${l.claim?.span}, none such`),
        ...(text.has(l.claim?.span)
          ? fail(!!l.claim.quote && text.get(l.claim.span)!.includes(l.claim.quote), `${l.id}: the quote isn't in ${l.claim.span}`)
          : []),
        ...fail(iso.test(l.date ?? "") && !!l.curator?.trim(), `${l.id}: who and when`),
        ...(l.type === "contradicts"
          ? fail(m.questions.some((q) => (q.evidence ?? []).includes(l.id)), `${l.id}: a contradiction no question carries`)
          : []),
      ]);
    },
  },
  {
    name: "each correction targets a span, says what, why, who and when, and is decided once it leaves the queue",
    run: (m) => {
      const text = spans(m.records);
      const gone = retiredSpan(m);
      return m.corrections.flatMap((c) => [
        ...fail(c.kind === undefined || PROPOSAL_KINDS.includes(c.kind), `${c.id}: kind ${c.kind}`),
        ...((c.kind ?? "text") === "text" || c.kind === "name" ? fail(text.has(c.target) || gone(c, c.target), `${c.id}: ${c.target} is no span`) : []),
        ...fail(CORRECTION_STATUSES.includes(c.status), `${c.id}: status ${c.status}`),
        ...fail(!!c.proposed_text?.trim(), `${c.id}: nothing proposed`),
        ...fail(!!c.reason?.trim(), `${c.id}: no reason`),
        ...fail(!!c.proposed_by?.trim(), `${c.id}: no proposer`),
        ...fail(iso.test(c.date ?? ""), `${c.id}: date ${c.date}`),
        // A text correction proposes words the span doesn't read yet; once applied, the span reads
        // them, and the correction keeps the words they replaced.
        ...((c.kind ?? "text") === "text" && text.has(c.target)
          ? c.status === "applied"
            ? [
                ...fail(c.proposed_text === text.get(c.target), `${c.id}: applied, but ${c.target} doesn't read as corrected`),
                ...fail(typeof c.original_text === "string", `${c.id}: applied, without the words it replaced`),
              ]
            : fail(c.proposed_text !== text.get(c.target), `${c.id}: changes nothing`)
          : []),
        ...(c.status === "proposed"
          ? []
          : [
              ...fail(!!c.decided_by?.trim(), `${c.id}: ${c.status}, but by nobody`),
              ...fail(iso.test(c.decided_on ?? ""), `${c.id}: ${c.status}, but undated`),
            ]),
      ]);
    },
  },
  {
    name: "the span rule: a name proposal's span contains the name as spelled, and a kept name is an entity anchored to that record",
    run: (m) => {
      const text = spans(m.records);
      return m.corrections
        .filter((c) => c.kind === "name" && !retiredSpan(m)(c, c.target))
        .flatMap((c) => {
          const span = text.get(c.target);
          const record = spanRecord(c.target);
          const kept = m.entities.find((e) => e.label === c.proposed_text || (e.aliases ?? []).some((a) => a.name === c.proposed_text));
          return [
            ...fail(span !== undefined && !!c.proposed_text && span.includes(c.proposed_text), `${c.id}: ${c.target} doesn't contain "${c.proposed_text}"`),
            ...(c.entity_kind ? fail(ENTITY_KINDS.includes(c.entity_kind), `${c.id}: entity kind ${c.entity_kind}`) : []),
            ...(c.status === "applied" ? [`${c.id}: a name is kept (accepted), not applied`] : []),
            ...(c.status === "accepted"
              ? fail(!!kept && (kept.anchors ?? []).includes(record), `${c.id}: kept, but no entity named "${c.proposed_text}" is anchored to ${record}`)
              : []),
          ];
        });
    },
  },
  {
    name: "every other kind of proposal cites its spans word for word, names what exists, and leaves what it says once kept",
    run: (m, base) => {
      const pack = loadPack(base, m.museum?.pack);
      const text = spans(m.records);
      const isRecord = (id: string | undefined) => !!id && m.records.some((r) => r.id === id);
      const dead = new Set((m.tombstones ?? []).map((t) => t.id));
      return m.corrections
        .filter((c) => c.kind && !["text", "name"].includes(c.kind))
        .flatMap((c) => {
          const cites = c.cites ?? [];
          // The span rule, generalized: no citation, no acceptance; a quote its span doesn't hold is refused at any status.
          const citing = cites.flatMap((x, i) => {
            if (retiredSpan(m)(c, x?.span)) return [];
            // Words sealed off an item's photograph can't be read here: the citation must name that item, and holds no more than a value.
            if (/#ocr(-\d+)?$/.test(x?.span ?? "")) return fail(c.kind === "field" && m.records.some((r) => r.id === spanRecord(x.span) && isItemRecord(r)) && !!x.quote, `${c.id}: citation ${i + 1} cites sealed words of ${spanRecord(x.span)}, which only an item's field proposal may do`);
            const words = text.get(x?.span);
            if (words === undefined) return [`${c.id}: citation ${i + 1} cites ${x?.span}, no such span`];
            return fail(!!x.quote && words.includes(x.quote), `${c.id}: ${x.span} doesn't contain "${x.quote}"`);
          });
          const sides = (a?: string, b?: string) => [
            ...fail(isRecord(a) || dead.has(a ?? ""), `${c.id}: no record ${a}`),
            ...fail(isRecord(b) || dead.has(b ?? ""), `${c.id}: no record ${b}`),
            ...fail(!!a && a !== b, `${c.id}: a pair is two records`),
            ...fail(cites.some((x) => spanRecord(x.span) === a) && cites.some((x) => spanRecord(x.span) === b), `${c.id}: cites no span on both sides`),
          ];
          const kept = c.status === "accepted";
          const k = c.kind!;
          return [
            ...citing,
            ...fail(!!c.proposed_text?.trim(), `${c.id}: no summary line`),
            ...(c.status === "applied" && k !== "duplicate" ? [`${c.id}: a ${k} is kept (accepted), not applied`] : []),
            ...(k === "contradiction"
              ? [
                  ...fail(cites.length === 2 && cites[0].span + cites[0].quote !== cites[1].span + cites[1].quote, `${c.id}: a contradiction is two claims, each cited`),
                  ...(kept ? fail(m.bothStand.some((b) => b.from_proposal === c.id) || m.sealedKept.includes(c.id), `${c.id}: kept, but no Both Stand entry carries it`) : []),
                ]
              : []),
            ...(k === "question"
              ? [
                  ...fail(!!c.question?.text?.trim(), `${c.id}: no question`),
                  ...fail(isRecord(c.question?.record), `${c.id}: raised by ${c.question?.record}, no such record`),
                  ...(kept ? fail(m.questions.some((q) => q.from_proposal === c.id), `${c.id}: kept, but no question was opened from it`) : []),
                ]
              : []),
            ...(k === "gap"
              ? [
                  ...fail(isRecord(c.gap?.record), `${c.id}: no record ${c.gap?.record}`),
                  ...fail(!!c.gap?.missing?.trim(), `${c.id}: says nothing of what is missing`),
                  ...fail(cites.length >= 2, `${c.id}: a gap cites both ends of its chain`),
                  ...(kept ? fail(m.questions.some((q) => q.from_proposal === c.id), `${c.id}: kept, but no question was opened against ${c.gap?.record}`) : []),
                ]
              : []),
            ...(k === "duplicate"
              ? [
                  ...sides(c.pair?.a, c.pair?.b),
                  // Kept is a merge pending at the desk; applied, one of the two is retired.
                  ...(c.status === "applied" ? fail(dead.has(c.pair?.a ?? "") || dead.has(c.pair?.b ?? ""), `${c.id}: merged, but neither record is retired`) : []),
                ]
              : []),
            ...(k === "field"
              ? (() => {
                  const f = c.field;
                  const def = pack && f ? pack.types[f.subtype]?.fields[f.name] : undefined;
                  const rec = m.records.find((r) => r.id === f?.record);
                  const held = rec?.fields?.[f?.name ?? ""];
                  return [
                    ...fail(isRecord(f?.record), `${c.id}: no record ${f?.record}`),
                    ...fail(!!def && !def.private, `${c.id}: ${f?.name} isn't a public field of ${f?.subtype} in the pack: a machine proposes no private field`),
                    ...fail(cites.length >= 1 && cites.every((x) => x.quote.includes(c.proposed_text.replace(/^[^:]*: /, ""))), `${c.id}: its value isn't in every cited quote`),
                    ...(kept ? fail(rec !== undefined && held !== undefined, `${c.id}: kept, but ${f?.record} holds no ${f?.name}`) : []),
                  ];
                })()
              : []),
            ...(k === "link"
              ? [
                  ...sides(c.pair?.a, c.pair?.b),
                  ...fail(LINK_BASES.includes(c.basis as (typeof LINK_BASES)[number]), `${c.id}: basis ${c.basis}`),
                  ...(kept ? fail(m.links.some((l) => l.from_proposal === c.id), `${c.id}: kept, but no link carries it`) : []),
                ]
              : []),
          ];
        });
    },
  },
  {
    name: "each Both Stand entry cites both claims word for word, and is settled only with a note",
    run: (m) => {
      const text = spans(m.records);
      const ids = new Set(m.corrections.map((c) => c.id));
      return m.bothStand.flatMap((b) => [
        ...fail(/^[a-z0-9]+(-[a-z0-9]+)*$/.test(b.id ?? ""), `${b.id}: malformed`),
        ...fail(!!b.title?.trim(), `${b.id}: no title`),
        ...[b.claim_a, b.claim_b].flatMap((x, i) => {
          const side = i ? "b" : "a";
          if (String(x?.span ?? "").startsWith("sealed:")) return fail(!!b.sealed_sides?.includes(side) && /^sealed:[a-z0-9-]{6,}$/.test(x.span) && !x.quote, `${b.id}: claim ${side} is a sealed reference, so it is listed in sealed_sides, has a plain reference and carries no words`);
          if (b.sealed_sides?.includes(side)) return [`${b.id}: claim ${side} is listed as sealed but is not a sealed reference`];
          const words = text.get(x?.span);
          return words === undefined ? [`${b.id}: claim ${side} cites ${x?.span}, no such span`] : fail(!!x.quote && words.includes(x.quote), `${b.id}: ${x.span} doesn't contain "${x.quote}"`);
        }),
        ...fail(["standing", "settled"].includes(b.status), `${b.id}: status ${b.status}`),
        ...(b.status === "settled" ? fail(!!b.settled_note?.trim(), `${b.id}: settled, with no note saying how`) : []),
        ...fail(b.resolution === undefined || ["evidence", "decision"].includes(b.resolution), `${b.id}: resolution ${b.resolution}`),
        ...(["believed_a", "believed_b"] as const).flatMap((k) => (b[k] === undefined ? [] : fail(readWhen(b[k]!).ok, `${b.id}: ${k} "${b[k]}" is not a date form the museum reads`))),
        ...(b.resolution === "evidence" ? fail(b.status === "settled" && !!b.resolution_cites?.length && b.resolution_cites.every((c) => text.get(c?.span) !== undefined && !!c.quote && text.get(c.span)!.includes(c.quote)), `${b.id}: resolved by evidence needs the closing evidence cited word for word`) : []),
        ...fail(b.leaning === undefined || ["a", "b"].includes(b.leaning), `${b.id}: leaning ${b.leaning}`),
        ...fail(!(b.released === true && (b.sealed_sides?.length ?? 0) > 0), `${b.id}: released, but a side is sealed: a pair with a sealed side is never public`),
        ...fail(b.released === undefined || typeof b.released === "boolean", `${b.id}: released is true or false`),
        ...fail(b.history === undefined || (Array.isArray(b.history) && b.history.every((h) => !!h?.by && iso.test(h.on ?? "") && !!h.change)), `${b.id}: history rows need who, when and what changed`),
        ...fail(!!b.opened_by?.trim() && iso.test(b.opened_on ?? ""), `${b.id}: who opened it and when`),
        ...(b.from_proposal ? fail(ids.has(b.from_proposal), `${b.id}: from ${b.from_proposal}, no such proposal`) : []),
      ]);
    },
  },
  {
    name: "each link joins two records on a basis cited on both sides",
    run: (m) => {
      const text = spans(m.records);
      const isRecord = (id: string) => m.records.some((r) => r.id === id);
      return [
        ...dupes(m.links.map((l) => l.id)).map((id) => `link ${id}: duplicate`),
        ...m.links.flatMap((l) => [
          ...fail(/^ln-(\d{3,}|[0-9a-z]{8,10})$/.test(l.id ?? ""), `${l.id}: malformed`),
          ...fail(isRecord(l.from) && isRecord(l.to) && l.from !== l.to, `${l.id}: joins ${l.from} and ${l.to}`),
          ...fail(LINK_BASES.includes(l.basis), `${l.id}: basis ${l.basis}`),
          ...fail((l.cites ?? []).some((x) => spanRecord(x.span) === l.from) && (l.cites ?? []).some((x) => spanRecord(x.span) === l.to), `${l.id}: its basis isn't cited on both sides`),
          ...(l.cites ?? []).flatMap((x) => fail(text.get(x.span)?.includes(x.quote) ?? false, `${l.id}: ${x.span} doesn't contain "${x.quote}"`)),
          ...fail(!!l.curator?.trim() && iso.test(l.date ?? ""), `${l.id}: who and when`),
        ]),
      ];
    },
  },
  {
    name: "the public slice has no path to the queue: it reads only its own folders, and carries no proposal",
    run: (m, base) => {
      const listed = [...PUBLIC_FOLDERS, ...PUBLIC_FILES].join(" ");
      // The one thing it reads beyond its list is the IDs retired, once, to hold back what names one (Chief's V2, 2026-12-28).
      const source = readFileSync(new URL("scripts/lib/public.ts", base), "utf8");
      const slice = JSON.stringify(publicSlice(base));
      return [
        ...fail(!/corrections|meta\//.test(listed), "scripts/lib/public.ts: lists the queue or meta/"),
        ...fail(!/src\/data|meta\/|model\.ts|validate\.ts/.test(source.replace(/^\s*(\*|\/\/).*$/gm, "").replace('readJson<unknown>(base, "meta/tombstones.json", null)', "")), "scripts/lib/public.ts: reaches beyond its list"),
        ...m.corrections.flatMap((c) => fail(!slice.includes(`"${c.id}"`), `${c.id}: in the public slice`)),
      ];
    },
  },
  {
    name: "a record's type and fields are declared by the museum's pack, and no private field is in the repository",
    run: (m, base) => {
      const pack = loadPack(base, m.museum?.pack);
      return [
        ...fail(!m.museum?.pack || pack !== null, `museum.json names the pack ${m.museum?.pack}, and packs/${m.museum?.pack}.json isn't there`),
        ...m.records.flatMap((r) => packProblems(r, pack)),
      ];
    },
  },
  {
    name: "when the museum strips metadata, no public image carries any: no GPS, no camera, no time",
    run: (m, base) =>
      m.museum?.media_policy !== "strip"
        ? []
        : m.records
            .filter((r) => (r as { visibility?: string }).visibility !== "private")
            .flatMap((r) =>
              (r.media ?? []).flatMap((path) => {
                return listedFiles(fileURLToPath(base), path).flatMap((file) => {
                  const found = metadataIn(readFileSync(file), file.split(".").pop() ?? "");
                  return fail(found.length === 0, `${r.id}: ${path} carries ${found.join(", ")}`);
                });
              }),
            ),
  },
  {
    name: "the public slice carries nothing private: no private or held-off record, no `private` key, no media from private/",
    run: (m, base) => {
      const slice = JSON.stringify(publicSlice(base));
      const privateIds = m.records.filter((r) => (r as { visibility?: string }).visibility === "private").map((r) => r.id);
      return [
        ...privateIds.flatMap((id) => fail(!slice.includes(`"${id}"`) && !slice.includes(`"${id}#`) && !slice.includes(`plate:${id}"`), `${id}: private, and in the public slice`)),
        // MW-OVS-011: an unverified record held off by default must not be named in the slice either (a side door is a citation, closing evidence or an alias source).
        ...m.records
          .filter((r) => heldOffByDefault(r as unknown as Record<string, unknown>))
          .map((r) => r.id)
          .flatMap((id) => fail(!slice.includes(`"${id}"`) && !slice.includes(`"${id}#`) && !slice.includes(`plate:${id}"`), `${id}: unverified (held off the visitor view), and in the public slice`)),
        ...fail(!/"private":/.test(slice), "a `private` key is in the public slice"),
        ...m.records.flatMap((r) =>
          fail(
            (r as { visibility?: string }).visibility === "private" || !(r.media ?? []).some((p) => /^(\.\/)?private\//.test(p)),
            `${r.id}: public, but its media is under private/`,
          ),
        ),
        ...m.records.flatMap((r) => fail([undefined, "private", "public", "public-no-value"].includes((r as { visibility?: string }).visibility), `${r.id}: visibility is private, public or public-no-value`)),
      ];
    },
  },
  {
    name: "a private record's photographs are not in public/ or media/uploads: no path into either, no copy of its file there",
    run: (m, base) =>
      m.records
        .filter((r) => (r as { visibility?: string }).visibility === "private")
        .flatMap((r) =>
          (r.media ?? []).flatMap((p) => [
            ...fail(!/^(\.\/)?(public|media\/uploads)\//.test(p), `${r.id}: private, but its media ${p} is under ${/^(\.\/)?public\//.test(p) ? "public/" : "media/uploads"}`),
            // In a museum whose held files live in media/uploads, public/images/uploads is the build's copy (git ignores it, and every
            // build takes a hidden record's file out of it), so the committed folder is the one that counts.
            ...(existsSync(new URL("media/uploads/", base)) ? ["media/uploads"] : ["public/images/uploads"]).flatMap((u) =>
              fail(!listedNames(p).some((n) => existsSync(join(fileURLToPath(base), u, n))) || /^(\.\/)?(public|media\/uploads)\//.test(p), `${r.id}: private, but a copy of ${p.split("/").pop()} is in ${u}`),
            ),
          ]),
        ),
  },
];

/** Every problem the checks find in the repository at `base`. */
export function problems(base: URL): string[] {
  const model = loadModel(base);
  return checks.flatMap((c) => c.run(model, base).map((p) => `${c.name}: ${p}`));
}
