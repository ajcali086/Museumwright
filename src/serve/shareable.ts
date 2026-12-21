/**
 * The shareable copy of a museum: what a paired phone, a family or operator session, or the owner's "copy to share" gets.
 *
 * Leaving out the files of private and held-back records is not enough (MW-OVS-016): evidence, links, entities, questions and the
 * corrections queue quote a record's words and name it by id. So the copy is built from the committed tree, the withheld files are
 * removed, and then every JSON file is scrubbed: a row (an array item) that still names a hidden record goes, a file that still
 * names one goes, a name whose only sources are hidden goes with them, and an entity left with no shown anchor goes. Settled Both
 * Stand evidence that quoted a hidden record reads as the owner's decision. What it is judged against is the committed tree itself.
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { withheld } from "./withheld.ts";

type J = unknown;

/** Does this value name a hidden record: its id, a span inside it ("id#p1"), or its plate ("plate:id")? */
export function namesHidden(v: J, hidden: Set<string>): boolean {
  if (typeof v === "string") {
    const id = v.startsWith("plate:") ? v.slice(6) : v.split("#")[0];
    return hidden.has(id);
  }
  if (Array.isArray(v)) return v.some((x) => namesHidden(x, hidden));
  if (v && typeof v === "object") return Object.values(v).some((x) => namesHidden(x, hidden));
  return false;
}

/** Scrub children first, so a link keeps its shown ends when only an extra citation was hidden; then drop rows that still name a hidden record. */
export function scrub(v: J, hidden: Set<string>): J {
  if (Array.isArray(v)) return v.map((x) => scrub(x, hidden)).filter((x) => !namesHidden(x, hidden));
  if (v && typeof v === "object") {
    const o = Object.fromEntries(Object.entries(v).map(([k, x]) => [k, scrub(x, hidden)])) as Record<string, J>;
    // A list emptied only by hidden records (an alias's sources) means the row rested on them alone: keep it naming them, so its parent drops it.
    // Anchors are judged at the file (an entity with none shown goes) and closing evidence just below.
    const emptied = Object.entries(v).some(([k, x]) => k !== "anchors" && k !== "resolution_cites" && Array.isArray(x) && x.length > 0 && Array.isArray(o[k]) && !(o[k] as J[]).length && namesHidden(x, hidden));
    if (emptied) return v;
    // A settled pair whose closing evidence was all hidden now rests on the owner's decision, not on a citation nobody may see.
    if (o.resolution === "evidence" && Array.isArray(o.resolution_cites) && !o.resolution_cites.length) {
      delete o.resolution_cites;
      o.resolution = "decision";
    }
    return o;
  }
  return v;
}

const walk = (root: string, rel = ""): string[] =>
  readdirSync(join(root, rel)).flatMap((f) => {
    const p = rel ? `${rel}/${f}` : f;
    return statSync(join(root, p)).isDirectory() ? walk(root, p) : [p];
  });

/** The shareable copy as a gzipped tarball. `committed` writes HEAD's tree into a folder (the git archive, in production). */
export function shareableArchive(dir: string, committed: (into: string) => void): Buffer {
  const at = mkdtempSync(join(tmpdir(), "mw-share-"));
  try {
    committed(at);
    const w = withheld(at);
    const hidden = new Set([...w.records, ...w.heldBack].map((f) => {
      try {
        return String(JSON.parse(readFileSync(join(at, f), "utf8")).id ?? "");
      } catch {
        return "";
      }
    }).filter(Boolean));
    for (const f of [...w.pairs, ...w.records, ...w.heldBack]) rmSync(join(at, f), { force: true });
    if (hidden.size) {
      for (const f of walk(at).filter((p) => p.endsWith(".json"))) {
        let data: J;
        try {
          data = JSON.parse(readFileSync(join(at, f), "utf8"));
        } catch {
          continue; // not JSON we can read: left as committed
        }
        if (!namesHidden(data, hidden)) continue;
        const anchored = !!data && typeof data === "object" && !Array.isArray(data) && Array.isArray((data as { anchors?: unknown }).anchors) && ((data as { anchors: unknown[] }).anchors.length > 0);
        const clean = scrub(data, hidden);
        const lostAnchors = anchored && !((clean as { anchors?: unknown[] }).anchors ?? []).length;
        if (Array.isArray(clean) ? false : namesHidden(clean, hidden) || lostAnchors) unlinkSync(join(at, f));
        else writeFileSync(join(at, f), JSON.stringify(clean, null, 2) + "\n");
      }
    }
    return execFileSync("tar", ["-czf", "-", "-C", at, "."], { maxBuffer: 1 << 30 });
  } finally {
    rmSync(at, { recursive: true, force: true });
  }
}
