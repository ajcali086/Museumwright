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
import { hiddenFiles, withheld } from "./withheld.ts";
import { noteIndex, notesCleared, overlaps, recordTexts } from "../notescan.ts";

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

/** Each record's own words (title, caption, credit, alt text, passages), by id, as the check reads them. */
function shownWords(root: string): Map<string, string> {
  const folder = join(root, "src/model/records");
  const out = new Map<string, string>();
  let names: string[] = [];
  try {
    names = readdirSync(folder).filter((f) => f.endsWith(".json"));
  } catch {
    return out;
  }
  for (const f of names) {
    try {
      const r = JSON.parse(readFileSync(join(folder, f), "utf8")) as Record<string, unknown>;
      const passages = Array.isArray(r.passages) ? (r.passages as { text?: unknown }[]).map((p) => String(p?.text ?? "")) : [];
      out.set(String(r.id), [r.title, r.caption, r.credit, r.alt].map((x) => (typeof x === "string" ? x : "")).concat(passages).join("\n"));
    } catch {
      // unreadable: spells nothing
    }
  }
  return out;
}

/** The entity, labelled with a name its shown anchors spell: its own label, or else the first alias they spell. Undefined if they spell none. */
const spelledBy = (anchors: unknown[], shown: Map<string, string>) => (n: unknown) => typeof n === "string" && !!n && anchors.some((a) => typeof a === "string" && (shown.get(a.split("#")[0]) ?? "").includes(n));

/** MW-OVS-020, MW-OVS-024: an alias typed with no source rests on no record, so it stays only if a shown anchor spells it. */
const unspelledOut = (aliases: { name?: unknown; sources?: unknown }[], anchors: unknown[], shown: Map<string, string>) => {
  const spelled = spelledBy(anchors, shown);
  return aliases.filter((a) => (Array.isArray(a?.sources) && a.sources.length > 0) || spelled(a?.name));
};

export function nameByShown(e: Record<string, J>, anchors: unknown[], shown: Map<string, string>): Record<string, J> | undefined {
  const spelled = spelledBy(anchors, shown);
  const aliases = unspelledOut(Array.isArray(e.aliases) ? (e.aliases as { name?: unknown; sources?: unknown }[]) : [], anchors, shown);
  const named = Array.isArray(e.aliases) ? { ...e, aliases } : e;
  if (spelled(e.label)) return named;
  const next = aliases.find((a) => spelled(a?.name));
  return next ? { ...named, label: next.name, aliases: aliases.filter((a) => a !== next) } : undefined;
}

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
    // The notes S1 gate (Shuck, 2026-12-21): phones and family get cleared notes only, as visitors do. Judged against the hidden records'
    // words (read here, before their files go) and any private value a record carries.
    const rows = (rel: string) => { try { return readdirSync(join(at, rel)).filter((f) => f.endsWith(".json")).map((f) => ({ f: `${rel}/${f}`, r: JSON.parse(readFileSync(join(at, rel, f), "utf8")) as Record<string, unknown> })); } catch { return []; } };
    const recs = rows("src/model/records");
    const hiddenRecs = recs.filter((x) => hidden.has(String(x.r.id)));
    const notes = noteIndex({ titles: hiddenRecs.map((x) => String(x.r.title ?? "")), texts: [...hiddenRecs.flatMap((x) => recordTexts(x.r)), ...recs.flatMap((x) => recordTexts({ x: x.r.private }))] });
    for (const { f, r } of recs) {
      if (hidden.has(String(r.id))) continue;
      if (!notesCleared(r, notes)) { const { notes: _n, note_override: _o, ...rest } = r; writeFileSync(join(at, f), JSON.stringify(rest, null, 2) + "\n"); }
      else if (r.note_override) { const { note_override: _o, ...rest } = r; writeFileSync(join(at, f), JSON.stringify(rest, null, 2) + "\n"); }
    }
    for (const { f, r } of rows("src/model/entities")) {
      if (!Array.isArray(r.notes)) continue;
      const kept = (r.notes as { note?: unknown }[]).filter((n) => !(typeof n?.note === "string" && overlaps(n.note, notes)));
      if (kept.length !== r.notes.length) writeFileSync(join(at, f), JSON.stringify({ ...r, notes: kept }, null, 2) + "\n");
    }
    // The finding itself: Markdown and other plain text the owner keeps in the museum isn't JSON, so the scrub below can't read it. A text
    // file that mentions a hidden record, or a private value, is left out of the copy whole.
    for (const f of walk(at).filter((p) => !p.endsWith(".json"))) {
      try {
        const st = statSync(join(at, f));
        if (st.size > 8 << 20) continue;
        const b = readFileSync(join(at, f));
        if (b.subarray(0, 8192).includes(0)) continue; // not text: a photograph, a font
        if (overlaps(b.toString("utf8"), notes)) rmSync(join(at, f), { force: true });
      } catch {
        // unreadable: left as committed
      }
    }
    // A hidden record's own file goes with it (MW-OVS-018): only its JSON was left out before.
    for (const f of [...hiddenFiles(at, w), ...w.pairs, ...w.records, ...w.heldBack]) if (!f.split("/").includes("..")) rmSync(join(at, f), { force: true });
    if (hidden.size) {
      const shown = shownWords(at);
      for (const f of walk(at).filter((p) => p.endsWith(".json"))) {
        let data: J;
        try {
          data = JSON.parse(readFileSync(join(at, f), "utf8"));
        } catch {
          continue; // not JSON we can read: left as committed
        }
        if (!namesHidden(data, hidden)) {
          // MW-OVS-024: an entity of shown records keeps a sourceless alias only if one of its records spells it, as in the public slice.
          const e = data as { anchors?: unknown; aliases?: unknown };
          if (f.startsWith("src/model/entities/") && e && typeof e === "object" && !Array.isArray(e) && Array.isArray(e.anchors) && e.anchors.length && Array.isArray(e.aliases)) {
            const aliases = unspelledOut(e.aliases as { name?: unknown; sources?: unknown }[], e.anchors, shown);
            if (aliases.length !== (e.aliases as unknown[]).length) writeFileSync(join(at, f), JSON.stringify({ ...e, aliases }, null, 2) + "\n");
          }
          continue;
        }
        // The copy is still a museum (MW-OVS-019): meta/sequences.json stays, less the claims that name a hidden record.
        if (f === "meta/sequences.json" && data && typeof data === "object" && !Array.isArray(data)) {
          const seq = data as { claims?: Record<string, unknown> };
          if (seq.claims && typeof seq.claims === "object") seq.claims = Object.fromEntries(Object.entries(seq.claims).filter(([, id]) => !namesHidden(id, hidden)));
          if (!namesHidden(seq, hidden)) {
            writeFileSync(join(at, f), JSON.stringify(seq, null, 2) + "\n");
            continue;
          }
        }
        const anchored = !!data && typeof data === "object" && !Array.isArray(data) && Array.isArray((data as { anchors?: unknown }).anchors) && ((data as { anchors: unknown[] }).anchors.length > 0);
        const clean = scrub(data, hidden);
        const kept = ((clean as { anchors?: unknown[] }).anchors ?? []) as unknown[];
        const lostAnchors = anchored && !kept.length;
        // An entity that lost an anchor is named only as its shown records spell it (MW-OVS-017); none of its names shown, it goes.
        const named = anchored && !lostAnchors ? nameByShown(clean as Record<string, J>, kept, shown) : clean;
        if (Array.isArray(clean) ? false : namesHidden(clean, hidden) || lostAnchors || !named) unlinkSync(join(at, f));
        else writeFileSync(join(at, f), JSON.stringify(named, null, 2) + "\n");
      }
    }
    return execFileSync("tar", ["-czf", "-", "-C", at, "."], { maxBuffer: 1 << 30 });
  } finally {
    rmSync(at, { recursive: true, force: true });
  }
}
