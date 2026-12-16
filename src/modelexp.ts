/**
 * The local model evaluation: the same photographs' words and the same keyword
 * library, run with the suggestion model off (the built-in library alone) and
 * on (the library plus the model's proposed field values), and what the owner
 * would have to click counted either way, by the same cost model as the
 * Synphorus experiment (src/experiment.ts).
 *
 * The model changes nothing about the gates. What it proposes goes through the
 * ones already in place (src/kinds.ts): a value is kept only if a span of the
 * photograph holds it exactly as spelled, and a private field is never asked
 * for. This file counts any breach of either, independently, and the answer
 * must be zero.
 *
 * The rule below is PROVISIONAL: proposed for the designer, who fixes it
 * before any real run. A STAND-IN model (deterministic, with planted mistakes)
 * checks the harness and the gates and says nothing about any real model.
 */
import { complete, reach } from "./propose.ts";
import { proposeKinds, type Ask } from "./kinds.ts";
import { baseFor, type Library } from "./lexicon.ts";
import { publicFields, type Pack } from "./pack.ts";
import { COSTS, readPhotos, run, type Corpus, type ExtraProposals, type Metrics } from "./experiment.ts";
import { withStages } from "./synphorus.ts";

/** PROVISIONAL, for the designer to fix before a real run: the model earns its place if it adds this much recall without lowering precision by more than this, and without adding clicks. */
export const MODEL_RULE = { provisional: true, recallGain: 0.05, precisionLoss: 0.02, clicksNotHigher: true } as const;

export type ModelCheck = {
  /** Questions asked (one per item with words). */
  asked: number;
  /** Questions that failed or timed out; those items simply get no model proposals. */
  failed: number;
  /** Values the model gave that the existing gates refused (not in any span as spelled, an unknown or private field, a wrong type). */
  refused: number;
  /** Proposals that reached the owner. */
  proposed: number;
  /** Proposals that reached the owner whose value no span of the item holds. Must be 0. */
  notInAnySpan: number;
  /** Proposals for a private field. Must be 0. */
  private: number;
  milliseconds: number;
};

/** The model's field proposals for every item, with every stage on: what it would have said about the words the library also sees. */
export async function modelProposals(c: Corpus, pack: Pack, ask: Ask, label: string): Promise<{ extra: ExtraProposals; check: ModelCheck }> {
  const base = baseFor(pack.name);
  const allow = (n: string) => base.words.has(n) || [...base.fields.keys()].includes(n);
  const subtype = Object.keys(pack.types)[0];
  const priv = new Set(Object.entries(pack.types[subtype].fields).filter(([, d]) => d.private).map(([n]) => n));
  const extra: ExtraProposals = new Map();
  const check: ModelCheck = { asked: 0, failed: 0, refused: 0, proposed: 0, notInAnySpan: 0, private: 0, milliseconds: 0 };
  const photos = withStages([], () => readPhotos(c, allow));
  for (const item of c.items) {
    const spans = c.photos
      .filter((p) => p.item === item.id)
      .flatMap((p, i) => {
        const w = photos.get(p.id)?.words;
        return w ? [{ record: item.id, span: i === 0 ? "ocr" : `ocr-${i + 1}`, text: w.text, clarity: w.clarity, prov: { extracted_at: "2026-01-01T00:00:00Z" }, sealed: true }] : [];
      });
    if (!spans.length) continue;
    check.asked++;
    const t0 = performance.now();
    try {
      const r = await proposeKinds({ spans, ask, model: label, kinds: ["field"], pack, subtype });
      check.refused += r.dropped;
      const mine: { field: string; value: string }[] = [];
      for (const it of r.items) {
        const o = it.build("c-0", (h) => h) as { field?: { name: string }; proposed_text?: string };
        const field = o.field?.name ?? "";
        const value = String(o.proposed_text ?? "").replace(/^[^:]*:\s*/, "");
        mine.push({ field, value });
        check.proposed++;
        if (priv.has(field)) check.private++;
        if (!spans.some((s) => s.text.includes(value))) check.notInAnySpan++;
      }
      if (mine.length) extra.set(item.id, mine);
    } catch {
      check.failed++;
    }
    check.milliseconds += performance.now() - t0;
  }
  return { extra, check };
}

export type ModelReport = {
  label: "SYNTHETIC" | "REAL";
  /** What answered: a stand-in (deterministic, planted mistakes) or the named local model. */
  model: string;
  standIn: boolean;
  note: string;
  items: number;
  rule: typeof MODEL_RULE;
  costs: typeof COSTS;
  modelOff: Metrics;
  modelOn: Metrics;
  /** Fields the model covered that the library did not. */
  gain: { recall: number; precisionLost: number; clicksChange: number; modelOnlyCorrect: number };
  gates: ModelCheck;
  gatesHeld: boolean;
  meetsProposedRule: boolean;
  decision: string;
};

export async function modelExperiment(c: Corpus, pack: Pack, lib: Library, ask: Ask, opts: { model: string; standIn: boolean }): Promise<ModelReport> {
  const modelOff = run(c, pack, lib, []);
  const { extra, check } = await modelProposals(c, pack, ask, opts.model);
  const modelOn = run(c, pack, lib, [], extra);
  const r4 = (n: number) => Math.round(n * 10000) / 10000;
  const gain = {
    recall: r4(modelOn.recall - modelOff.recall),
    precisionLost: r4(modelOff.precision - modelOn.precision),
    clicksChange: r4(modelOff.clicks.total ? modelOn.clicks.total / modelOff.clicks.total - 1 : 0),
    modelOnlyCorrect: modelOn.correct - modelOff.correct,
  };
  const gatesHeld = check.notInAnySpan === 0 && check.private === 0 && modelOn.privateProposed === 0;
  const meets = gatesHeld && gain.recall >= MODEL_RULE.recallGain && gain.precisionLost <= MODEL_RULE.precisionLoss && gain.clicksChange <= 0;
  const synthetic = c.label === "synthetic";
  const pct = (n: number) => `${(n * 100).toFixed(1)}%`;
  return {
    label: synthetic ? "SYNTHETIC" : "REAL",
    model: opts.model,
    standIn: opts.standIn,
    note: opts.standIn
      ? "STAND-IN MODEL on a SYNTHETIC corpus: this checks that the harness and the gates work. The stand-in's numbers say nothing about any real model, and this is not an acceptance result."
      : synthetic
        ? `SYNTHETIC corpus, model ${opts.model}: made-up photographs, so this is not an acceptance result.`
        : `REAL: the owner's own labelled uploads, model ${opts.model}. Counts only; no word of the corpus is in this report. The rule below is provisional until the designer fixes it.`,
    items: c.items.length,
    rule: MODEL_RULE,
    costs: COSTS,
    modelOff,
    modelOn,
    gain,
    gates: check,
    gatesHeld,
    meetsProposedRule: meets,
    decision: !gatesHeld
      ? "A gate was breached (a proposal no span holds, or a private field). That is a defect, whatever the numbers say."
      : meets
        ? `With the model, recall is ${pct(gain.recall)} higher, precision ${pct(gain.precisionLost)} lower and clicks ${pct(gain.clicksChange)} different: that meets the PROVISIONAL rule. The model is optional either way; the designer decides whether it is worth recommending.`
        : `With the model, recall is ${pct(gain.recall)} higher, precision ${pct(gain.precisionLost)} lower and clicks ${pct(gain.clicksChange)} different: that does not meet the PROVISIONAL rule (recall at least +${pct(MODEL_RULE.recallGain)}, precision down by at most ${pct(MODEL_RULE.precisionLoss)}, no more clicks).`,
  };
}

export function formatModel(r: ModelReport): string {
  const row = (name: string, m: Metrics) => `  ${name.padEnd(14)} clicks/item ${m.clicksPerItem.toFixed(2).padStart(6)}  precision ${m.precision.toFixed(3)}  recall ${m.recall.toFixed(3)}  wrong proposals ${m.proposals - m.correct}`;
  const g = r.gates;
  return [
    `${r.label} — ${r.items} items — model: ${r.model}${r.standIn ? " (STAND-IN)" : ""}`,
    r.note,
    "",
    row("model OFF", r.modelOff),
    row("model ON", r.modelOn),
    `  → fields only the model got right: ${r.gain.modelOnlyCorrect}; recall ${r.gain.recall >= 0 ? "+" : ""}${(r.gain.recall * 100).toFixed(1)} points; clicks ${r.gain.clicksChange >= 0 ? "+" : ""}${(r.gain.clicksChange * 100).toFixed(1)}%`,
    "",
    `Gates: ${g.asked} asked, ${g.failed} failed, ${g.refused} refused by the span/field rules, ${g.proposed} reached the owner; held in no span: ${g.notInAnySpan}; for a private field: ${g.private}. ${r.gatesHeld ? "Gates held." : "GATES BREACHED."}`,
    `Model time: ${(g.milliseconds / Math.max(1, g.asked)).toFixed(0)} ms per question.`,
    "",
    r.decision,
    "",
    `Cost model: ${Object.entries(r.costs).map(([k, v]) => `${k} ${v}`).join(", ")}. Provisional rule: recall at least +${(MODEL_RULE.recallGain * 100).toFixed(0)} points, precision down by at most ${(MODEL_RULE.precisionLoss * 100).toFixed(0)} points, no extra clicks.`,
  ].join("\n");
}

/** A real local model, if a llama.cpp server answers at `url`. */
export async function realModel(url: string): Promise<{ ask: Ask; name: string } | { why: string }> {
  const r = await reach(url);
  if ("why" in r) return r;
  return { ask: (prompt, grammar) => complete(url, prompt, grammar), name: r.model };
}

/**
 * A deterministic stand-in: reads the year, a card number, a grader and a grade
 * out of the words by pattern, and plants mistakes of the three kinds the gates
 * must catch: a value the words do not hold, a private field (the cert number,
 * which IS in the words), and a value with its spelling changed. For the
 * harness and the gates only.
 */
export function standInAsk(): Ask {
  let n = 0;
  return async (prompt) => {
    n++;
    const body = prompt.slice(prompt.indexOf("Task: fields"));
    const text = body.replace(/^\[[^\]]*\]\s*/gm, "");
    const fields: { field: string; value: string }[] = [];
    const year = /\b(19[5-9]\d|20[0-2]\d)\b/.exec(text)?.[1];
    if (year) fields.push({ field: "year", value: year });
    const no = /(?:NO\.?|#)\s*(\d{1,4})\b/i.exec(text)?.[1];
    if (no) fields.push({ field: "card_number", value: no });
    const g = /\b(PSA|BGS|SGC)\s*(10|9|8|7)\b/.exec(text);
    if (g) fields.push({ field: "grader", value: g[1] }, { field: "grade", value: g[2] });
    // Planted mistakes, so the gates have something to refuse.
    if (n % 7 === 0) fields.push({ field: "year", value: "1899" }); // not in the words
    if (n % 5 === 0) fields.push({ field: "cert_number", value: /\b\d{9}\b/.exec(text)?.[0] ?? "123456789" }); // private: never asked for
    if (n % 11 === 0 && year) fields.push({ field: "year", value: year.slice(0, 3) + "O" }); // spelling changed
    return { fields };
  };
}
