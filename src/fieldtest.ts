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
export type Match = { record: string; kind: string; score: number; shared: number; level: Level; /** The shared words, kept out of the report: only for the owner's own terminal. */ words?: string[] };
export type PhotoResult = {
  id: string;
  hash: string;
  outcome: "ok" | "noise" | "collapse" | "unreadable";
  clarity: number | null;
  tokens: number;
  facets: string[];
  names: { known: number; fresh: number };
  documents: Match[];
  objects: { record: string; verdict: string; agree: string[]; conflict: string[]; score: number }[];
  pairs: { with: string; score: number; agree: string[] }[];
  would: { queue: number; matches: number };
  text?: string;
};
export type Report = { label: "REAL" | "SYNTHETIC"; corpus: string; date: string; build: string; museum: string; photos: PhotoResult[]; totals: Record<string, number> };

/** Weighted overlap of a photograph's words with each record's own: a rare shared word counts for more than a common one. */
export function matchDocuments(photo: Set<string>, records: { id: string; kind: string; text: string }[], opts: { shown?: boolean } = {}): Match[] {
  const docs = records.map((r) => ({ r, t: tokensOf(r.text) }));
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
    const level: Level | null = shared.length >= 3 && score >= 0.3 ? "likely" : score >= 0.15 ? "possible" : null;
    if (level) out.push({ record: d.r.id, kind: d.r.kind, score, shared: shared.length, level, ...(opts.shown ? { words: shared.sort() } : {}) });
  }
  return out.sort((a, b) => b.score - a.score).slice(0, 3);
}

export async function fieldTest(dir: string, files: string[], opts: { label: "REAL" | "SYNTHETIC"; corpus: string; build: string; shown?: boolean }): Promise<Report> {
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
    const found = text ? localNames(text, have) : [];
    const lower = (text ?? "").toLowerCase();
    const knownSeen = [...have].filter((n) => n.length >= 4 && new RegExp(`\\b${n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(lower)).length;
    const documents = text ? matchDocuments(toks, corpus, { shown: opts.shown }) : [];
    const objs = text ? objects.map((o) => ({ o, v: scorePair(sig, o.signals) })).filter((x) => x.v.agree.length > 0) /* a conflict with a thing it shares nothing with is just a different thing */.sort((a, b) => b.v.score - a.v.score).slice(0, 3).map(({ o, v }) => ({ record: o.id, verdict: v.verdict, agree: v.agree as string[], conflict: v.conflict as string[], score: v.score })) : [];
    photos.push({ id, hash, outcome: outcome as PhotoResult["outcome"], clarity: rep.clarity ?? null, tokens: toks.size, facets, names: { known: knownSeen, fresh: found.length }, documents, objects: objs, pairs: [], would: { queue: found.length + facets.length, matches: documents.filter((d) => d.level === "likely").length + objs.filter((o) => o.verdict === "pair").length }, ...(opts.shown ? { text } : {}) });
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
    knownNamesSeen: photos.reduce((n, p) => n + p.names.known, 0),
    freshNames: photos.reduce((n, p) => n + p.names.fresh, 0),
  };
  return { label: opts.label, corpus: opts.corpus, date: new Date().toISOString().slice(0, 10), build: opts.build, museum: `${records.length} records, ${m.entities.length} entities`, photos, totals };
}

export function describe(r: Report, shown = false): string {
  const t = r.totals;
  const lines = [
    `Field test: ${r.label} · corpus "${r.corpus}" · ${r.date} · build ${r.build}`,
    r.label === "SYNTHETIC" ? "SYNTHETIC: stand-in photographs. This checks the harness and proves nothing about your collection." : "REAL: your own photographs. Counts only below; no word read is in this report.",
    `Compared with: ${r.museum}. Nothing was written to it.`,
    "",
    `${t.photographs} photographs: ${t.read} read, ${t.noise} only noise, ${t.unread} not read at all.`,
    `Would queue ${t.wouldQueue} proposals (${t.freshNames} new names, ${t.knownNamesSeen} sightings of names you already keep, plus field signals).`,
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
