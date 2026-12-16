/**
 * The Synphorus A/B experiment: the same photographs' words, the same keyword
 * library, run through the pipeline with the deterministic stages on and off,
 * and what the owner would have to click counted either way.
 *
 * What is fixed, so that a result means something:
 *   - both runs read identical OCR lines and the identical library;
 *   - "clicks" follow one stated cost model (COSTS below), the same for every run;
 *   - the decision rule is fixed: the stages as a whole must save at least 20%
 *     of the clicks with no loss of recall (RULE below). Nothing here removes a
 *     stage; the report says whether the rule was met, and the designer decides.
 *
 * What a number is called: a SYNTHETIC corpus (made up by this file, with
 * invented names) checks the harness and nothing else. Only a corpus the owner
 * labelled from their own uploads is REAL, and only that can inform a decision.
 * A real corpus holds private words; it never goes in the repository, and the
 * report holds counts only, never a word of it.
 */
import { createHash } from "node:crypto";
import { baseFor, emptyLibrary, learn, readLibrary, type Library } from "./lexicon.ts";
import { libraryProposals, type LexSpan } from "./lexpropose.ts";
import { filterOcrSpans } from "./nullState.ts";
import { publicFields, type Pack } from "./pack.ts";
import { signalsOf, suggestPairs, type Signals } from "./pairing.ts";
import { enabled, STAGES, withStages, type Stage } from "./synphorus.ts";
import { DEFAULTS, MIN_DECISIONS, percentileGates, labelOf, type Cutoffs, type Decision } from "./triage.ts";

/* ── the corpus ──────────────────────────────────────────────────── */

export type Outcome = "ok" | "noise" | "collapse";
export type CorpusPhoto = {
  id: string;
  /** The item (physical object) this photograph belongs to: two photographs of one item are its front and back. */
  item: string;
  /** What the OCR engine printed, line by line, before the structural filter. */
  lines: string[];
  /** How earlier attempts at reading it ended, oldest first (the last is the one `lines` came from). Default: it read once, fine. */
  attempts?: Outcome[];
};
export type Corpus = {
  schema: 1;
  /** "synthetic" is made up and checks the harness; "real" is the owner's own labelled uploads. */
  label: "synthetic" | "real";
  pack: string;
  year: number;
  /** What the owner kept for each item: the public field values only. */
  items: { id: string; truth: Record<string, string> }[];
  photos: CorpusPhoto[];
};

/* ── how clicks are counted ──────────────────────────────────────── */

/** One owner action each. A bulk keep of an item's sure proposals is one click for all of them. */
export const COSTS = { keep: 1, dismiss: 1, bulkKeep: 1, manualField: 3, manualPair: 3, retry: 1, pairKeep: 1 } as const;
/** The rule, fixed before any real number is seen. Recall may not fall (within `recallTolerance`, default none). */
export const RULE = { clicksSaved: 0.2, recallTolerance: 0 } as const;

/* ── one replay ──────────────────────────────────────────────────── */

const norm = (s: unknown) => String(s ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "");
type Proposal = { item: string; field: string; value: string; rank: number };

export type Counts = {
  items: number;
  truthFields: number;
  proposals: number;
  correct: number;
  covered: number;
  clicks: { total: number; keep: number; dismiss: number; bulk: number; manualFields: number; retries: number; pairs: number };
  pairs: { truth: number; suggested: number; correct: number; clicks: number };
  held: number;
  privateProposed: number;
  milliseconds: number;
};
export type Metrics = Counts & { precision: number; recall: number; pairPrecision: number; pairRecall: number; clicksPerItem: number };

/** What each photograph says (after the null-state filter, if on) and whether the breaker holds it; the one reading both the replay and the model evaluation use. */
type Reading = { item: string; tripped: boolean; failures: number; words: { text: string; clarity: number } | null };
export function readPhotos(c: Corpus, allow: (n: string) => boolean): Map<string, Reading> {
  const out = new Map<string, Reading>();
  for (const p of c.photos) {
    const lines = p.lines.map((l) => l.replace(/\s+/g, " ").trim()).filter((l) => (l.match(/[A-Za-z0-9]/g) ?? []).length >= 2);
    const f = enabled("nullstate") ? filterOcrSpans(lines, { allow }) : { kept: lines.map((text) => ({ text })), dropped: [] };
    const total = lines.reduce((n, l) => n + l.split(/\s+/).filter(Boolean).length, 0);
    const keptTokens = f.kept.reduce((n, k) => n + k.text.split(/\s+/).filter(Boolean).length, 0);
    const text = f.kept.map((k) => k.text).filter((t) => (t.match(/[A-Za-z0-9]/g) ?? []).length >= 2).join(" ");
    const attempts = p.attempts ?? ["ok"];
    const failures = attempts.filter((a) => a !== "ok").length;
    // The breaker: the same failure three times and the photograph is held (manual entry, no proposals). Without it the owner retries each one.
    const tripped = enabled("breaker") && attempts.length >= 3 && attempts.slice(-3).every((a) => a !== "ok" && a === attempts.at(-1));
    out.set(p.id, { item: p.item, tripped, failures, words: tripped || text.length < 4 ? null : { text, clarity: total ? Math.round((keptTokens / total) * 100) / 100 : 1 } });
  }
  return out;
}

/** Extra proposals by item (the model's, when it is being measured): each costs the owner a keep or a dismiss, never a bulk keep. */
export type ExtraProposals = Map<string, { field: string; value: string }[]>;

function replay(c: Corpus, pack: Pack, lib: Library, extra?: ExtraProposals): Counts {
  const t0 = performance.now();
  const base = baseFor(pack.name);
  const subtype = Object.keys(pack.types)[0];
  const priv = new Set(Object.entries(pack.types[subtype].fields).filter(([, d]) => d.private).map(([n]) => n));
  const wanted = new Set(publicFields(pack, subtype).map(([n]) => n));
  const allow = (n: string) => base.words.has(n) || [...base.fields.keys()].includes(n);
  const counts: Counts = { items: c.items.length, truthFields: 0, proposals: 0, correct: 0, covered: 0, clicks: { total: 0, keep: 0, dismiss: 0, bulk: 0, manualFields: 0, retries: 0, pairs: 0 }, pairs: { truth: 0, suggested: 0, correct: 0, clicks: 0 }, held: 0, privateProposed: 0, milliseconds: 0 };

  // 1. What each photograph says, after the null-state filter (or not), and whether the breaker holds it.
  const words = new Map<string, { text: string; clarity: number } | null>();
  const heldItems = new Set<string>();
  for (const [id, r] of readPhotos(c, allow)) {
    if (r.tripped) {
      heldItems.add(r.item);
      counts.held++;
      counts.clicks.retries += Math.max(0, r.failures - 3) * COSTS.retry;
      words.set(id, null);
      continue;
    }
    counts.clicks.retries += r.failures * COSTS.retry;
    words.set(id, r.words);
  }

  // 2. Proposals, item by item in the order uploaded, with the cutoffs the owner would have had at that moment.
  let cutoffs: Cutoffs = { ...DEFAULTS };
  const history: Decision[] = [];
  const truthOf = new Map(c.items.map((i) => [i.id, i.truth]));
  for (const item of c.items) {
    const own = c.photos.filter((p) => p.item === item.id);
    const spans: LexSpan[] = own.flatMap((p, i) => {
      const w = words.get(p.id);
      return w ? [{ record: item.id, span: i === 0 ? "ocr" : `ocr-${i + 1}`, text: w.text, clarity: w.clarity, prov: { extracted_at: "2026-01-01T00:00:00Z" } }] : [];
    });
    const proposals: Proposal[] = [];
    if (spans.length) {
      const r = libraryProposals(spans, pack, lib, { subtype, year: c.year });
      for (const it of r.items) {
        const o = it.build("c-0", (h) => h) as { field?: { name: string }; proposed_text?: string; rank?: number; canonical?: string };
        const field = o.field?.name ?? "";
        const surface = String(o.proposed_text ?? "").replace(/^[^:]*:\s*/, "");
        proposals.push({ item: item.id, field, value: o.canonical ?? surface, rank: o.rank ?? 0 });
        if (priv.has(field)) counts.privateProposed++;
      }
    }
    // The model's, if any: beside the library's, never bulk-kept, and not counted again when the library already proposed the same value.
    const modelOnes: Proposal[] = [];
    for (const m of extra?.get(item.id) ?? []) {
      if (proposals.some((p) => p.field === m.field && norm(p.value) === norm(m.value)) || modelOnes.some((p) => p.field === m.field && norm(p.value) === norm(m.value))) continue;
      if (priv.has(m.field)) counts.privateProposed++;
      modelOnes.push({ item: item.id, field: m.field, value: m.value, rank: -1 });
    }
    const truth = Object.entries(item.truth).filter(([f]) => wanted.has(f));
    counts.truthFields += truth.length;
    counts.proposals += proposals.length + modelOnes.length;
    const right = (p: Proposal) => norm(item.truth[p.field]) !== "" && norm(item.truth[p.field]) === norm(p.value);
    const coveredFields = new Set<string>();
    const label = (p: Proposal) => (enabled("triage") ? labelOf(p.rank, cutoffs) : labelOf(p.rank, DEFAULTS));
    const staged = proposals.filter((p) => label(p) === "stage");
    const rest = [...proposals.filter((p) => label(p) !== "stage"), ...modelOnes];
    // Sure proposals are kept in one click for the item; any that is wrong costs an undo and its field is typed in.
    if (staged.length) counts.clicks.bulk += COSTS.bulkKeep;
    for (const p of staged) {
      if (right(p)) (counts.correct++, coveredFields.add(p.field));
      else counts.clicks.dismiss += COSTS.dismiss;
    }
    for (const p of rest) {
      if (right(p)) (counts.correct++, coveredFields.add(p.field), (counts.clicks.keep += COSTS.keep));
      else counts.clicks.dismiss += COSTS.dismiss;
    }
    counts.covered += coveredFields.size;
    counts.clicks.manualFields += (truth.length - coveredFields.size) * COSTS.manualField;
    for (const p of proposals) history.push({ rank: p.rank, accepted: right(p) });
    // The cutoffs move after the owner's answers, as they do in the desk: only once there is enough history, and within the bounds.
    if (enabled("triage") && history.length >= MIN_DECISIONS) cutoffs = percentileGates(history, cutoffs);
  }

  // 3. Front/back: photographs arrive one by one; the pairs the owner has to make are the items with two.
  const photoItems = c.photos.map((p) => ({ id: p.id, item: p.item }));
  const truthPairs = new Set<string>();
  for (const it of c.items) {
    const ids = photoItems.filter((p) => p.item === it.id).map((p) => p.id);
    if (ids.length === 2) truthPairs.add([...ids].sort().join("|"));
  }
  counts.pairs.truth = truthPairs.size;
  let suggested: { id: string; into: string }[] = [];
  if (enabled("pairing")) {
    const sig = new Map<string, Signals>();
    for (const p of c.photos) {
      const w = words.get(p.id);
      sig.set(p.id, signalsOf(w ? [w.text] : [], lib, base, {}, c.year));
    }
    suggested = suggestPairs(c.photos.map((p) => ({ id: p.id, signals: sig.get(p.id)! })));
  }
  counts.pairs.suggested = suggested.length;
  const good = suggested.filter((s) => truthPairs.has([s.id, s.into].sort().join("|")));
  counts.pairs.correct = good.length;
  counts.pairs.clicks = good.length * COSTS.pairKeep + (suggested.length - good.length) * COSTS.dismiss + (truthPairs.size - good.length) * COSTS.manualPair;
  counts.clicks.pairs = counts.pairs.clicks;

  const k = counts.clicks;
  k.total = k.keep + k.dismiss + k.bulk + k.manualFields + k.retries + k.pairs;
  counts.milliseconds = performance.now() - t0;
  return counts;
}

const ratio = (a: number, b: number) => (b ? a / b : 1);
const fin = (c: Counts): Metrics => ({
  ...c,
  precision: ratio(c.correct, c.proposals),
  recall: ratio(c.covered, c.truthFields),
  pairPrecision: ratio(c.pairs.correct, c.pairs.suggested),
  pairRecall: ratio(c.pairs.correct, c.pairs.truth),
  clicksPerItem: ratio(c.clicks.total, c.items),
});

/** One configuration: these stages off, the rest on. */
export function run(c: Corpus, pack: Pack, lib: Library, off: Stage[], extra?: ExtraProposals): Metrics {
  return fin(withStages(off, () => replay(c, pack, lib, extra)));
}

/* ── the experiment ──────────────────────────────────────────────── */

export type Verdict = { clicksSaved: number; recallLost: number; pairRecallLost: number; met: boolean };
export type Report = {
  label: "SYNTHETIC" | "REAL";
  note: string;
  items: number;
  photos: number;
  rule: typeof RULE;
  costs: typeof COSTS;
  allOn: Metrics;
  allOff: Metrics;
  overall: Verdict;
  /** Each stage removed from the full set: what the owner would lose by it. */
  leaveOneOut: { stage: Stage; metrics: Metrics; verdict: Verdict; measurable: boolean }[];
  /** Each stage alone, the rest off: what it does by itself. */
  alone: { stage: Stage; metrics: Metrics; verdict: Verdict }[];
  decision: string;
};

export const verdict = (on: Metrics, off: Metrics): Verdict => {
  const clicksSaved = off.clicks.total ? 1 - on.clicks.total / off.clicks.total : 0;
  const recallLost = off.recall - on.recall;
  const pairRecallLost = off.pairRecall - on.pairRecall;
  return { clicksSaved: round(clicksSaved), recallLost: round(recallLost), pairRecallLost: round(pairRecallLost), met: round(clicksSaved) >= RULE.clicksSaved && round(recallLost) <= RULE.recallTolerance && round(pairRecallLost) <= RULE.recallTolerance };
};
const round = (n: number) => Math.round(n * 10000) / 10000;

export function experiment(c: Corpus, pack: Pack, lib: Library, opts: { /** Stages the corpus can't show (a real corpus holds the filtered words, not the raw lines). */ unmeasurable?: Stage[] } = {}): Report {
  const allOn = run(c, pack, lib, []);
  const allOff = run(c, pack, lib, [...STAGES]);
  const overall = verdict(allOn, allOff);
  const synthetic = c.label === "synthetic";
  return {
    label: synthetic ? "SYNTHETIC" : "REAL",
    note: synthetic
      ? "SYNTHETIC: made-up photographs and names. This checks that the harness works. It is not an acceptance result and must not be used to keep or remove a stage."
      : "REAL: the owner's own labelled uploads. Counts only; no word of the corpus is in this report. Removing any stage still needs the designer's sign-off.",
    items: c.items.length,
    photos: c.photos.length,
    rule: RULE,
    costs: COSTS,
    allOn,
    allOff,
    overall,
    leaveOneOut: STAGES.map((stage) => {
      const m = run(c, pack, lib, [stage]);
      return { stage, metrics: m, verdict: verdict(allOn, m), measurable: !(opts.unmeasurable ?? []).includes(stage) };
    }),
    alone: STAGES.map((stage) => {
      const m = run(c, pack, lib, STAGES.filter((s) => s !== stage));
      return { stage, metrics: m, verdict: verdict(m, allOff) };
    }),
    decision: overall.met
      ? `The stages as a whole meet the rule: ${pct(overall.clicksSaved)} fewer clicks with no loss of recall. Keep them.`
      : `The stages as a whole do not meet the rule (${pct(overall.clicksSaved)} fewer clicks, recall ${overall.recallLost > 0 ? "down" : "not down"} ${pct(Math.abs(overall.recallLost))}; the rule is ${pct(RULE.clicksSaved)} with no loss). This is the designer's call; nothing has been removed.`,
  };
}

const pct = (n: number) => `${(n * 100).toFixed(1)}%`;

export function format(r: Report): string {
  const row = (name: string, m: Metrics) => `  ${name.padEnd(26)} clicks/item ${m.clicksPerItem.toFixed(2).padStart(6)}  precision ${m.precision.toFixed(3)}  recall ${m.recall.toFixed(3)}  pairs ${m.pairs.correct}/${m.pairs.truth} (${m.pairs.suggested} suggested)  held ${m.held}  ${(m.milliseconds / Math.max(1, m.items)).toFixed(2)} ms/item`;
  const signed = (n: number) => `${n >= 0 ? "+" : "-"}${pct(Math.abs(n))}`;
  const out = [`${r.label} — ${r.items} items, ${r.photos} photographs`, r.note, "", row("all stages ON", r.allOn), row("all stages OFF", r.allOff), `  → ${pct(r.overall.clicksSaved)} fewer clicks; recall ${signed(-r.overall.recallLost)}; pair recall ${signed(-r.overall.pairRecallLost)}`, "", "Each stage removed from the full set:"];
  for (const s of r.leaveOneOut) out.push(row(`without ${s.stage}`, s.metrics) + (s.measurable ? `  (${signed(r.allOn.clicks.total ? s.metrics.clicks.total / r.allOn.clicks.total - 1 : 0)} clicks)` : "  (not measurable on this corpus)"));
  out.push("", "Each stage alone:");
  for (const s of r.alone) out.push(row(`only ${s.stage}`, s.metrics) + `  (${pct(s.verdict.clicksSaved)} fewer clicks than none)`);
  out.push("", r.decision, "", `Cost model: ${Object.entries(r.costs).map(([k, v]) => `${k} ${v}`).join(", ")}. Rule: at least ${pct(r.rule.clicksSaved)} fewer clicks at no loss of recall.`);
  return out.join("\n");
}

/* ── a synthetic corpus ──────────────────────────────────────────── */

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 2 ** 32);
}

/** Invented names only: no one real, nothing from anyone's collection. */
const FIRST = ["Aldous", "Bram", "Cosmo", "Dario", "Emeric", "Fenwick", "Gideon", "Hollis", "Ignatz", "Jarvis", "Kellan", "Lorcan", "Merrick", "Nestor", "Osric", "Percival"];
const LAST = ["Brannigan", "Corliss", "Dunmore", "Eastwick", "Fairbank", "Galloway", "Hartigan", "Ingersoll", "Jessup", "Kilbride", "Larkspur", "Mortlake", "Northcott", "Ormerod", "Pennywhistle", "Quillfeather"];
const SETS = ["Topps", "Bowman", "Fleer", "Donruss", "Upper Deck", "Score", "Leaf", "Pinnacle"];
const GRADERS = ["PSA", "BGS", "SGC"];

export function syntheticCorpus(pack: Pack, seed = 1, items = 60): { corpus: Corpus; library: Library } {
  const r = rng(seed);
  const pick = <T>(a: T[]) => a[Math.floor(r() * a.length)];
  let lib = emptyLibrary();
  const names = new Map<string, string>();
  const corpus: Corpus = { schema: 1, label: "synthetic", pack: "collector", year: 2026, items: [], photos: [] };
  const slip = (w: string) => (r() < 0.5 ? w.replace(/o/i, "0") : w.replace(/[il]/i, "1"));
  const garbage = () => pick(["XQZKJ", "~~~ ||| ///", "BCDFGH", "AEIOU", "111 000 111", "-- -- --", "Zxcvb Qwrtp"]);
  for (let i = 0; i < items; i++) {
    const player = `${pick(FIRST)} ${pick(LAST)}`;
    const year = 1952 + Math.floor(r() * 70);
    const set = pick(SETS);
    const number = String(1 + Math.floor(r() * 700));
    const graded = r() < 0.4;
    const grader = pick(GRADERS);
    const grade = pick(["10", "9", "8", "7"]);
    const id = `i${String(i + 1).padStart(3, "0")}`;
    const truth: Record<string, string> = { player, year: String(year), set, card_number: number, ...(graded ? { grader, grade } : {}) };
    corpus.items.push({ id, truth });
    names.set(player, player);
    // The owner's library knows most (not all) of the players: it was grown by their own keeps.
    if (r() < 0.75) lib = learn(lib, { type: "kept", field: "player", value: player }, pack);
    const upper = player.toUpperCase();
    const glued = r() < 0.3;
    const typo = r() < 0.2;
    const frontLines = [glued ? `${year}${set.toUpperCase().replace(/ /g, "")}` : `${year} ${set.toUpperCase()}`, typo ? slip(upper) : upper, `NO. ${number}`, ...(r() < 0.5 ? [garbage()] : []), ...(graded ? [glued ? `${grader}${grade}` : `${grader} ${grade}`, `CERT ${100000000 + Math.floor(r() * 899999999)}`] : [])];
    const backLines = [upper, `${set.toUpperCase()} ${year}`, `#${number}`, "STATS CAREER HIGHS", ...(r() < 0.4 ? [garbage()] : [])];
    const collapsed = r() < 0.07;
    corpus.photos.push({ id: `${id}-f`, item: id, lines: collapsed ? [garbage(), garbage(), garbage()] : frontLines, attempts: collapsed ? ["collapse", "collapse", "collapse", "collapse"] : ["ok"] });
    if (r() < 0.6) corpus.photos.push({ id: `${id}-b`, item: id, lines: backLines });
  }
  return { corpus, library: lib };
}

/** A corpus of the owner's, read from a file; refuses anything that isn't the shape above. */
export function checkCorpus(v: unknown): Corpus {
  const c = v as Partial<Corpus>;
  if (!c || c.schema !== 1 || (c.label !== "real" && c.label !== "synthetic") || !Array.isArray(c.items) || !Array.isArray(c.photos) || typeof c.pack !== "string") throw new Error("That is not a corpus file (schema 1, label, pack, items, photos).");
  if (c.items.length < 1) throw new Error("The corpus has no items.");
  return c as Corpus;
}

export const corpusId = (c: Corpus) => createHash("sha256").update(JSON.stringify(c)).digest("hex").slice(0, 12);
export { readLibrary };
