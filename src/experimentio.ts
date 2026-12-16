/**
 * Reading an owner's own labelled uploads into a corpus for the experiment.
 * What it reads is private (the sealed words of their photographs); what it
 * writes is for the owner's own disk only. The experiment's report holds
 * counts, never a word of this.
 */
import { itemsIn } from "./items.ts";
import { readOcr } from "./ocrstore.ts";
import { packFor, publicFields } from "./pack.ts";
import type { Corpus } from "./experiment.ts";
import { unlockOwner } from "./vault.ts";

export function exportCorpus(dir: string, passcode: string): Corpus {
  const pack = packFor(dir);
  if (!pack) throw new Error("This museum has no pack, so there are no fields to label.");
  const key = unlockOwner(dir, passcode);
  const subtype = Object.keys(pack.types)[0];
  const wanted = new Set(publicFields(pack, subtype).map(([n]) => n));
  const items: Corpus["items"] = [];
  const photos: Corpus["photos"] = [];
  for (const r of itemsIn(dir)) {
    const truth: Record<string, string> = {};
    for (const [f, v] of Object.entries((r.fields ?? {}) as Record<string, unknown>)) if (wanted.has(f) && v !== undefined && v !== null && String(v).trim()) truth[f] = String(v);
    const spans = readOcr(dir, key, String(r.source?.input_hash));
    // Only an item the owner has labelled, and whose words were read, can say whether a proposal was right.
    if (!Object.keys(truth).length || !spans.length) continue;
    items.push({ id: r.id, truth });
    spans.forEach((s, i) => photos.push({ id: `${r.id}-${i + 1}`, item: r.id, lines: [s.text] }));
  }
  return { schema: 1, label: "real", pack: pack.name, year: new Date().getFullYear(), items, photos };
}
