/**
 * A field test: real photographs in, and what the program makes of them, counted.
 *
 * Each photograph's words are read (the same reader the desk uses), then compared, read-only, with what the museum already holds:
 *   - its documents (passages, captions, titles): a weighted word overlap, rare words counting more than common ones;
 *   - its objects: front/back agreement on year, number, set and player (the same signals pairing uses);
 *   - its names: the entities it already knows, and capitalised names it does not (what would queue);
 *   - the other photographs in the same run: which look like fronts and backs of one thing.
 * It suggests; it decides nothing and writes nothing to the museum. A match is a prompt for the owner to look, never a link.
 *
 * What a number is called: a run on photographs the owner took of their own things is REAL; the stand-in photographs this
 * project makes are SYNTHETIC and check the harness only. Photographs and words are private: the report holds ids,
 * counts, levels and field names, never a word read or a title.
 */
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { allowlist, baseFor, readLibrary } from "./lexicon.ts";
import { localNames, knownNames } from "./names.ts";
import { readWords, type OcrReport } from "./ocr.ts";
import { packFor } from "./pack.ts";
import { scorePair, signalsOf, suggestPairs, type Signals } from "./pairing.ts";
import { readMuseum } from "./serve/museum.ts";

const STOP = new Set("about after again also been before being between both came could does done each from have here into just made make many more most much only other over some such than that their them then there these they this those through very were what when where which while with would your".split(" "));
/** Every public word a record holds: its title and caption, its passages, its notes, and the values of its own fields (a hand-made museum keeps its words in notes and document fields, not passages). */
export function wordsOf(r: unknown): string {
  const x = r as { title?: string; caption?: string; passages?: { text: string }[]; notes?: ({ note?: string } | string)[]; document?: Record<string, unknown>; fields?: Record<string, unknown> };
  return [x.title, x.caption, ...(x.passages ?? []).map((p) => p.text), ...(x.notes ?? []).map((n) => (typeof n === "string" ? n : n.note)), ...Object.values(x.document ?? {}), ...Object.values(x.fields ?? {})].filter((v) => typeof v === "string" || typeof v === "number").map(String).join(" ");
}
export const tokensOf = (text: string) => new Set((text.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []).filter((t) => !STOP.has(t)));

export type Level = "likely" | "possible";
/** The levels a document match must reach. PROVISIONAL first guesses (2026-12-20), not settled: tune them with --labels on a labelled REAL sample and a hold-out, then test them on photographs from a box that was not used in tuning. */
export type Levels = { likely: { shared: number; score: number }; possible: { score: number } };
export const PROVISIONAL_LEVELS: Levels = { likely: { shared: 3, score: 0.3 }, possible: { score: 0.15 } };
/** A bare year (1600-2099). A year alone is noise, so it never makes, weighs in or levels a match, and never queues on its own. */
export const isYear = (t: string) => /^(1[6-9]|20)\d\d$/.test(t);
export type Match = { record: string; kind: string; score: number; shared: number; level: Level; /** The shared words, kept out of the report: only for the owner's own terminal. */ words?: string[] };
export type PhotoResult = {
  id: string;
  hash: string;
  outcome: "ok" | "noise" | "collapse" | "unreadable";
  clarity: number | null;
  tokens: number;
  facets: string[];
  names: { known: number; fresh: number };
  /** Field signals that would queue: every facet but a year standing alone. */
  queuedFacets: string[];
  /** Objects left out because a year was all they agreed on. */
  yearOnly: number;
  documents: Match[];
  objects: { record: string; verdict: string; agree: string[]; conflict: string[]; score: number }[];
  pairs: { with: string; score: number; agree: string[] }[];
  /** queue = names.fresh + queuedFacets.length. Sightings of names the museum already keeps (names.known) are never queued. */
  would: { queue: number; matches: number };
  /** The best document candidate at any score, kept only for a labelled evaluation (--labels), so levels can be tuned below the current ones. */
  top?: { record: string; score: number; shared: number };
  text?: string;
};
export type Report = { label: "REAL" | "SYNTHETIC"; corpus: string; date: string; build: string; museum: string; levels: Levels; photos: PhotoResult[]; totals: Record<string, number> };

/** Weighted overlap of a photograph's words with each record's own: a rare shared word counts for more than a common one. */
export function matchDocuments(photo: Set<string>, records: { id: string; kind: string; text: string }[], opts: { shown?: boolean; levels?: Levels; all?: boolean } = {}): Match[] {
  const L = opts.levels ?? PROVISIONAL_LEVELS;
  photo = new Set([...photo].filter((t) => !isYear(t)));
  const docs = records.map((r) => ({ r, t: new Set([...tokensOf(r.text)].filter((t) => !isYear(t))) }));
  const df = new Map<string, number>();
  for (const d of docs) for (const t of d.t) df.set(t, (df.get(t) ?? 0) + 1);
  const w = (t: string) => Math.log(1 + docs.length / (df.get(t) ?? 1));
  const total = [...photo].reduce((n, t) => n + w(t), 0);
  if (!total) return [];
  const out: Match[] = [];
  for (const d of docs) {
    const shared = [...photo].filter((t) => d.t.has(t));
    if (shared.length < 2) continue;
    const score = Math.round((shared.reduce((n, t) => n + w(t), 0) / total) * 100) / 100;
    const level: Level | null = shared.length >= L.likely.shared && score >= L.likely.score ? "likely" : score >= L.possible.score ? "possible" : null;
    if (level || opts.all) out.push({ record: d.r.id, kind: d.r.kind, score, shared: shared.length, level: level ?? "possible", ...(opts.shown ? { words: shared.sort() } : {}) });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 3);
}

export async function fieldTest(dir: string, files: string[], opts: { label: "REAL" | "SYNTHETIC"; corpus: string; build: string; shown?: boolean; levels?: Levels; keepTop?: boolean }): Promise<Report> {
  const m = readMuseum(dir);
  const pack = packFor(dir);
  const lib = readLibrary(dir);
  const base = baseFor(pack?.name);
  const have = knownNames(dir);
  const records = m.records.map((r) => ({ id: r.id, kind: String((r as { kind?: string }).kind ?? ""), r: r as unknown as { title?: string; caption?: string; passages?: { text: string }[]; fields?: Record<string, unknown> } }));
  const corpus = records.map(({ id, kind, r }) => ({ id, kind, text: wordsOf(r) }));
  const objects = records.filter((x) => x.kind === "object").map((x) => ({ id: x.id, signals: signalsOf([wordsOf(x.r)], lib, base, x.r.fields ?? {}) }));
  const known = allowlist(lib, base);
  void known;
  const photos: PhotoResult[] = [];
  const signals = new Map<string, Signals>();
  for (const [i, file] of files.entries()) {
    const id = `p${String(i + 1).padStart(2, "0")}`;
    const hash = createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 12);
    const rep: OcrReport = { byReason: {} };
    let text: string | undefined;
    try {
      text = await readWords(file, { allow: allowlist(lib, base) } as never, rep);
    } catch {
      text = undefined;
    }
    const outcome = text ? "ok" : rep.outcome ?? "unreadable";
    const toks = tokensOf(text ?? "");
    const sig = text ? signalsOf([text], lib, base) : signalsOf([], lib, base);
    signals.set(id, sig);
    const facets = (Object.keys(sig) as (keyof Signals)[]).filter((f) => sig[f].size);
    const queuedFacets = facets.some((f) => f !== "year") ? facets : [];
    const found = text ? localNames(text, have) : [];
    const lower = (text ?? "").toLowerCase();
    const knownSeen = [...have].filter((n) => n.length >= 4 && new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(lower)).length;
    const documents = text ? matchDocuments(toks, corpus, { shown: opts.shown, levels: opts.levels }) : [];
    const top = text && opts.keepTop ? matchDocuments(toks, corpus, { all: true })[0] : undefined;
    const scored = text ? objects.map((o) => ({ o, v: scorePair(sig, o.signals) })).filter((x) => x.v.agree.length > 0) /* a conflict with a thing it shares nothing with is just a different thing */ : [];
    // A year is all two old papers often share, so agreeing on a year alone is no match. A conflict still shows (the Tampa order's
    // disagreeing number stays in front of the owner, Both Stand), but it is never counted as a match.
    const yearOnly = scored.filter((x) => x.v.verdict !== "conflicted" && x.v.agree.every((f) => f === "year")).length;
    const objs = scored.filter((x) => x.v.verdict === "conflicted" || x.v.agree.some((f) => f !== "year")).sort((a, b) => b.v.score - a.v.score).slice(0, 3).map(({ o, v }) => ({ record: o.id, verdict: v.verdict, agree: v.agree as string[], conflict: v.conflict as string[], score: v.score }));
    photos.push({ id, hash, outcome: outcome as PhotoResult["outcome"], clarity: rep.clarity ?? null, tokens: toks.size, facets, names: { known: knownSeen, fresh: found.length }, queuedFacets, yearOnly, documents, objects: objs, pairs: [], ...(top ? { top: { record: top.record, score: top.score, shared: top.shared } } : {}), would: { queue: found.length + queuedFacets.length, matches: documents.filter((d) => d.level === "likely").length + objs.filter((o) => o.verdict === "pair").length }, ...(opts.shown ? { text } : {}) });
  }
  const pairs = suggestPairs(photos.filter((p) => p.outcome === "ok").map((p) => ({ id: p.id, signals: signals.get(p.id)! })));
  for (const s of pairs) {
    photos.find((p) => p.id === s.id)?.pairs.push({ with: s.into, score: s.score, agree: s.agree as string[] });
    photos.find((p) => p.id === s.into)?.pairs.push({ with: s.id, score: s.score, agree: s.agree as string[] });
  }
  const read = photos.filter((p) => p.outcome === "ok").length;
  const totals = {
    photographs: photos.length,
    read,
    noise: photos.filter((p) => p.outcome === "noise").length,
    unread: photos.filter((p) => p.outcome !== "ok" && p.outcome !== "noise").length,
    withDocumentMatch: photos.filter((p) => p.documents.length).length,
    likelyDocumentMatch: photos.filter((p) => p.documents.some((d) => d.level === "likely")).length,
    withObjectMatch: photos.filter((p) => p.objects.some((o) => o.verdict === "pair")).length,
    conflicted: photos.filter((p) => p.objects.some((o) => o.verdict === "conflicted")).length,
    pairedWithinRun: pairs.length,
    wouldQueue: photos.reduce((n, p) => n + p.would.queue, 0),
    freshNames: photos.reduce((n, p) => n + p.names.fresh, 0),
    fieldSignals: photos.reduce((n, p) => n + p.queuedFacets.length, 0),
    knownNamesSeen: photos.reduce((n, p) => n + p.names.known, 0),
    yearOnlyLeftOut: photos.reduce((n, p) => n + p.yearOnly, 0),
  };
  // One total stands: what would queue is the new names plus the field signals, and nothing else.
  if (totals.wouldQueue !== totals.freshNames + totals.fieldSignals) throw new Error("field test: the queued total does not reconcile");
  return { label: opts.label, corpus: opts.corpus, date: new Date().toISOString().slice(0, 10), build: opts.build, levels: opts.levels ?? PROVISIONAL_LEVELS, museum: `${records.length} records, ${m.entities.length} entities`, photos, totals };
}

export function describe(r: Report, shown = false): string {
  const t = r.totals;
  const lines = [
    `Field test: ${r.label} · corpus "${r.corpus}" · ${r.date} · build ${r.build}`,
    r.label === "SYNTHETIC" ? "SYNTHETIC: stand-in photographs. This checks the harness and proves nothing about your collection." : "REAL: your own photographs. Counts only below; no word read is in this report.",
    `Compared with: ${r.museum}. Nothing was written to it.`,
    `Document levels${r.levels === PROVISIONAL_LEVELS ? " (provisional first guesses, not settled)" : " (given for this run)"}: likely = ${r.levels.likely.shared}+ shared words and score ${r.levels.likely.score}+; possible = score ${r.levels.possible.score}+. A year never counts.`,
    "",
    `${t.photographs} photographs: ${t.read} read, ${t.noise} only noise, ${t.unread} not read at all.`,
    `Would queue ${t.wouldQueue} proposals = ${t.freshNames} new names + ${t.fieldSignals} field signals. Nothing is filed by itself.`,
    `Not queued: ${t.knownNamesSeen} sightings of names you already keep${t.yearOnlyLeftOut ? `; ${t.yearOnlyLeftOut} object${t.yearOnlyLeftOut === 1 ? "" : "s"} that agreed on a year alone (a year alone is no match)` : ""}.`,
    `Matches: ${t.likelyDocumentMatch} photographs likely match a document (${t.withDocumentMatch} at least possibly); ${t.withObjectMatch} agree with an object's front or back; ${t.conflicted} conflict with one; ${t.pairedWithinRun} front/back pair${t.pairedWithinRun === 1 ? "" : "s"} within this run.`,
    "",
  ];
  for (const p of r.photos) {
    lines.push(`${p.id} (${p.hash}) ${p.outcome}${p.clarity !== null ? `, clarity ${p.clarity}` : ""}, ${p.tokens} words${p.facets.length ? `, found: ${p.facets.join(", ")}` : ""}`);
    for (const d of p.documents) lines.push(`   ${d.level} match ${d.record} (${d.kind}) score ${d.score}, ${d.shared} shared words${shown && d.words ? `: ${d.words.join(" ")}` : ""}`);
    for (const o of p.objects) lines.push(`   object ${o.record}: ${o.verdict}${o.agree.length ? `, agrees on ${o.agree.join(", ")}` : ""}${o.conflict.length ? `, conflicts on ${o.conflict.join(", ")}` : ""}`);
    for (const x of p.pairs) lines.push(`   may be the other side of ${x.with} (agrees on ${x.agree.join(", ")})`);
    if (shown && p.text) lines.push(`   read: ${p.text}`);
  }
  lines.push("", "Every match is a prompt to look, never a link. Nothing was kept, proposed or changed.");
  return lines.join("\n");
}

/**
 * Stand-in photographs for trying the harness: a clipping of one record's own public words (with a slip or two, as a camera makes),
 * the front and back of an invented card, and a page that matches nothing. SYNTHETIC: a plain rendering is far easier to read than a
 * real photograph, so what this shows is that the plumbing works, not how well your things will read.
 */
export function makeExample(dir: string, folder: string): string[] {
  const texts = readMuseum(dir).records
    .flatMap((r) => [...(r.passages ?? []).map((p) => p.text), ...(((r as { notes?: { note?: string }[] }).notes ?? []).map((n) => n.note ?? ""))])
    .filter((t) => t.split(/\s+/).length >= 12)
    .sort((a, b) => b.length - a.length);
  const pick = (n: number) => texts.slice(n * 3, n * 3 + 1)[0];
  const slip = (t: string) => t.replace(/(\w{6,})/, (w) => w.slice(0, 3) + w.slice(4)); // one dropped letter
  const pages: [string, string][] = [
    ["clipping-1", slip((pick(0) ?? "").slice(0, 320))],
    ["clipping-2", (pick(1) ?? "").slice(0, 320)],
    ["card-front", "1952 TOPPS\nMICKEY MANTLE\nNEW YORK YANKEES\nCENTERFIELD"],
    ["card-back", "No. 311\nMICKEY MANTLE 1952 TOPPS\nBorn Spavinaw Oklahoma"],
    ["unrelated", "Invoice 4471 for roofing materials delivered to the north warehouse on Tuesday afternoon"],
  ];
  const out: string[] = [];
  for (const [name, text] of pages) {
    if (!text.trim()) continue;
    const file = `${folder}/${name}.png`;
    const r = spawnSync("convert", ["-size", "900x", "-background", "white", "-fill", "black", "-pointsize", "26", `caption:${text}`, "-bordercolor", "white", "-border", "30", file], { encoding: "utf8" });
    if (r.status === 0) out.push(file);
  }
  return out;
}

/**
 * Tuning the levels on a labelled sample. The owner says, for each photograph, which record it really is (or none), and the run is split:
 * levels are picked on the tuning share only, and judged on the hold-out it never saw. Then the levels are tried on a box that was not used
 * at all (--levels with --labels, no tuning) before anyone trusts them. It proposes levels; the owner decides, and nothing files by itself.
 *
 *   precision    of the photographs that would get a match, how many got the right record
 *   recall       of the photographs that are a record, how many got the right one
 *   false queues matches that would be put in front of the owner and are wrong (including on a photograph that is no record)
 */
export type Label = string | string[] | null;
export type Score = { photographs: number; labelled: number; proposed: number; right: number; falseQueues: number; precision: number | null; recall: number | null };
export type Evaluation = { tuning: string[]; holdout: string[]; chosen: Levels; tuned: boolean; onTuning: Score; onHoldout: Score; grid: { possible: number; score: Score }[] };

const round = (n: number) => Math.round(n * 100) / 100;
/** Score one photo set at a "possible" floor: the photo's best document candidate is proposed when it reaches the floor; a pairing match is always proposed. */
export function scoreAt(photos: { top?: { record: string; score: number }; objects: { record: string; verdict: string }[]; label: Label }[], possible: number): Score {
  let proposed = 0, right = 0, falseQueues = 0, labelled = 0;
  for (const p of photos) {
    const want = p.label === null ? [] : Array.isArray(p.label) ? p.label : [p.label];
    if (want.length) labelled++;
    const offers = [...(p.top && p.top.score >= possible ? [p.top.record] : []), ...p.objects.filter((o) => o.verdict === "pair").map((o) => o.record)];
    if (!offers.length) continue;
    proposed++;
    const hit = offers.some((r) => want.includes(r));
    if (hit) right++;
    falseQueues += offers.filter((r) => !want.includes(r)).length;
  }
  return { photographs: photos.length, labelled, proposed, right, falseQueues, precision: proposed ? round(right / proposed) : null, recall: labelled ? round(right / labelled) : null };
}

/** Split by each photograph's own content hash, so the split is the same every run and owes nothing to file order. */
export function splitHoldout(ids: { id: string; hash: string }[], share: number): { tuning: string[]; holdout: string[] } {
  const sorted = [...ids].sort((a, b) => createHash("sha256").update(a.hash).digest("hex").localeCompare(createHash("sha256").update(b.hash).digest("hex")));
  const n = Math.max(1, Math.round(sorted.length * share));
  const holdout = new Set(sorted.slice(0, n).map((x) => x.id));
  return { tuning: ids.filter((x) => !holdout.has(x.id)).map((x) => x.id), holdout: ids.filter((x) => holdout.has(x.id)).map((x) => x.id) };
}

/**
 * Pick a "possible" floor on the tuning share: the floor that finds the most right records with no more false queues than right ones
 * found (precision at least one half), the higher floor on a tie. With fixed levels given, nothing is tuned and every labelled photograph is a test.
 */
export function evaluate(r: Report, labels: Map<string, Label>, opts: { holdout?: number; levels?: Levels } = {}): Evaluation {
  const rows = r.photos.filter((p) => labels.has(p.id)).map((p) => ({ ...p, label: labels.get(p.id)! }));
  if (opts.levels) {
    const s = scoreAt(rows, opts.levels.possible.score);
    return { tuning: [], holdout: rows.map((p) => p.id), chosen: opts.levels, tuned: false, onTuning: scoreAt([], 0), onHoldout: s, grid: [] };
  }
  const { tuning, holdout } = splitHoldout(rows, opts.holdout ?? 0.3);
  const tune = rows.filter((p) => tuning.includes(p.id));
  const hold = rows.filter((p) => holdout.includes(p.id));
  const grid = Array.from({ length: 12 }, (_, i) => round(0.05 + i * 0.025)).map((possible) => ({ possible, score: scoreAt(tune, possible) }));
  const ok = grid.filter((g) => g.score.right >= g.score.falseQueues);
  const best = (ok.length ? ok : grid).reduce((a, b) => (b.score.right > a.score.right || (b.score.right === a.score.right && b.score.falseQueues <= a.score.falseQueues) ? b : a));
  const base = r.levels ?? PROVISIONAL_LEVELS;
  const chosen: Levels = { likely: { shared: base.likely.shared, score: Math.max(base.likely.score, best.possible) }, possible: { score: best.possible } };
  return { tuning, holdout, chosen, tuned: true, onTuning: best.score, onHoldout: scoreAt(hold, best.possible), grid };
}

export function describeEvaluation(e: Evaluation, r: Report): string {
  const pct = (n: number | null) => (n === null ? "n/a" : `${Math.round(n * 100)}%`);
  const line = (name: string, s: Score) => `${name}: ${s.photographs} photographs (${s.labelled} are a record): ${s.proposed} would get a match, ${s.right} right; precision ${pct(s.precision)}, recall ${pct(s.recall)}, ${s.falseQueues} false queue${s.falseQueues === 1 ? "" : "s"}.`;
  const small = e.onHoldout.photographs < 20 ? ` The hold-out is only ${e.onHoldout.photographs} photographs, so these numbers can swing a long way.` : "";
  const out = [`Labelled evaluation: ${r.label} · corpus "${r.corpus}" · ${r.date}`];
  if (e.tuned) {
    out.push(`Tuned on ${e.tuning.length} photographs, judged on ${e.holdout.length} it did not see.`, line("Tuning share", e.onTuning), line("Hold-out", e.onHoldout));
    out.push(`Proposed levels: possible = score ${e.chosen.possible.score}+ (now ${(r.levels ?? PROVISIONAL_LEVELS).possible.score}).${small}`);
    out.push("These are proposed, not settled. Next, try them on photographs from a box not used here:  --labels <file> --levels " + `possible=${e.chosen.possible.score}`);
  } else {
    out.push(`Test only, levels given (possible = score ${e.chosen.possible.score}+), nothing tuned.`, line("Test", e.onHoldout));
    if (small) out.push(small.trim());
  }
  out.push(r.label === "SYNTHETIC" ? "SYNTHETIC: this checks the harness and is never acceptance." : "Matches stay prompts for the owner; nothing files by itself.");
  return out.join("\n");
}

/** Labels are keyed by file name (as the owner knows the photographs), and mapped here to the run's own ids. Unknown names are reported, not guessed. */
export function readLabels(raw: Record<string, unknown>, files: string[], ids: string[]): { labels: Map<string, Label>; unknown: string[] } {
  const base = files.map((f) => f.split(/[\\/]/).pop()!);
  const labels = new Map<string, Label>();
  const unknown: string[] = [];
  for (const [name, v] of Object.entries(raw)) {
    const i = base.indexOf(name);
    if (i < 0) { unknown.push(name); continue; }
    labels.set(ids[i], v === null || v === "" ? null : Array.isArray(v) ? v.map(String) : String(v));
  }
  return { labels, unknown };
}

/** "possible=0.2,likely=0.3,shared=3" → levels, starting from the provisional ones. */
export function parseLevels(s: string): Levels {
  const L: Levels = structuredClone(PROVISIONAL_LEVELS);
  for (const part of s.split(",")) {
    const [k, v] = part.split("=").map((x) => x.trim());
    const n = Number(v);
    if (!Number.isFinite(n) || n < 0) throw new Error(`levels: "${part}" isn't a number`);
    if (k === "possible") L.possible.score = n;
    else if (k === "likely") L.likely.score = n;
    else if (k === "shared") L.likely.shared = n;
    else throw new Error(`levels: "${k}" isn't one of possible, likely, shared`);
  }
  return L;
}
