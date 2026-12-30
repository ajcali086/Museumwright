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
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, lstatSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Table } from "./handles.ts";
import { hiddenFiles, withheld } from "./withheld.ts";
import { clearUnfinished } from "../unfinished.ts";
import { onlyPicture } from "../media.ts";
import { outPath, render, STRUCTURE } from "../init.ts";
import { RANDOM_ID } from "./sealedpairs.ts";
import { clearedFor, heldBack, isMedia, joinHidden, lessMerges, lessNamed, lessSources, lessWorth, NEVER, noteIndex, overlaps, pointsTo, wordsCleared, wordsInside, worthOf, type Gated, type NoteIndex } from "../notescan.ts";
import { vaultExists } from "../vault.ts";
import { committedHiddenIn, firstBytes, fromTemplate, scanMuseumFile, sealedHidden } from "../notegate.ts";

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

/** Every file under a folder, and every link. No link is followed: this folder's files are deleted and rewritten, and a link leads to someone's own. */
const walkAll = (root: string, rel = ""): { p: string; link: boolean }[] =>
  readdirSync(join(root, rel)).flatMap((f) => {
    const p = rel ? `${rel}/${f}` : f;
    const st = lstatSync(join(root, p));
    return st.isDirectory() ? walkAll(root, p) : [{ p, link: st.isSymbolicLink() }];
  });
const walk = (root: string): string[] => walkAll(root).filter((x) => !x.link).map((x) => x.p);

/**
 * Where the museum keeps what decides who sees what: its records and their files. A link in, or above, one of these can't just be left out:
 * the records it holds would no longer be known as private, and what it leads to could go into the copy under its own name.
 */
const KEPT_IN = ["src", "meta", "packs", "private", "media", "public/images"];
const standsInFor = (link: string) => { const l = `${link.toLowerCase()}/`; return KEPT_IN.some((k) => l.startsWith(`${k}/`) || `${k}/`.startsWith(l)); };

/** The IDs retired in this museum. */
const retiredIn = (root: string): string[] => {
  try { return (JSON.parse(readFileSync(join(root, "meta/tombstones.json"), "utf8")) as { id?: unknown }[]).map((t) => String(t?.id ?? "")).filter(Boolean); } catch { return []; }
};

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

/** The vault's own folders: what is in them is sealed, so there is nothing to read. A file there with no zero byte near its start isn't sealed, and is read. */
const SEALED_STORE = /^private\/(?:media|originals|ocr|faces|both-stand|register)\//;
/**
 * The .json files the program itself keeps: each is cleared by its own rules (rows above, private IDs below). In a folder of rows, only a
 * file named for the ID it holds is one. Any other .json file is the owner's own writing, and is checked like any text file.
 */
const PROGRAM_FILE = /^(?:src\/model\/(?:evidence|links|museum|sealed-kept)|src\/data\/triage|meta\/(?:sequences|tombstones)|private\/(?:vault|breaker)|public\/data\/(?:museum|cite))\.json$/;
const PROGRAM_ROW = /^src\/(?:model\/(?:records|entities|questions|both-stand)|data\/corrections)\/([^/]+)\.json$/;
function programJson(root: string, f: string): boolean {
  if (!f.endsWith(".json")) return false;
  try {
    const x = JSON.parse(readFileSync(join(root, f), "utf8")) as { id?: unknown } | null;
    return PROGRAM_FILE.test(f) || (!!x && typeof x === "object" && typeof x.id === "string" && x.id === PROGRAM_ROW.exec(f)?.[1]);
  } catch {
    return false; // not JSON we can read: a text file like any other
  }
}
/** What every build makes again from the rest. */
const GENERATED = /^public\/(?:data\/|admin\/config\.yml$)/;
/** Every string in it, IDs and fingerprints aside: chance spells anything. */
const says = (v: unknown): string[] =>
  typeof v === "string" ? (/^(?:(?:plate:)?[a-z]{1,2}-[0-9a-z]+(?:#[\w-]+)?|(?:sha256:)?[0-9a-f]{32,})$/.test(v) ? [] : [v]) : typeof v === "number" ? [String(v)] : Array.isArray(v) ? v.flatMap(says) : v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => [k, ...says(x)]) : [];
/** The program's own books, with only what it keeps in them: numbers, IDs and fingerprints. Undefined for a file of rows, which has rules of its own. */
function ownShape(f: string, x: unknown): unknown {
  const o = (x && typeof x === "object" && !Array.isArray(x) ? x : {}) as Record<string, unknown>;
  const only = (v: unknown, keys: string[]) => Object.fromEntries(Object.entries((v && typeof v === "object" ? v : {}) as Record<string, unknown>).filter(([k, n]) => keys.includes(k) && typeof n === "number"));
  if (f === "meta/sequences.json") {
    const row = (v: unknown) => { const p = (v as { prefix?: unknown } | null)?.prefix; return { ...(typeof p === "string" && /^[a-z]{1,2}-$/.test(p) ? { prefix: p } : {}), ...only(v, ["width", "next"]) }; };
    const claims = Object.entries((o.claims && typeof o.claims === "object" ? o.claims : {}) as Record<string, unknown>).filter(([k, id]) => /^(?:sha256:)?[0-9a-f]{64}$/.test(k) && typeof id === "string" && /^r-[0-9a-z]+$/.test(id));
    return { ...Object.fromEntries(["record", "correction"].filter((k) => k in o).map((k) => [k, row(o[k])])), claims: Object.fromEntries(claims) };
  }
  if (f === "src/data/triage.json") {
    const cut = (v: unknown) => only(v, ["stage", "review", "reshoot"]);
    return { schema: 1, cutoffs: cut(o.cutoffs), ...only(o, ["tunedAt"]), log: (Array.isArray(o.log) ? o.log : []).map((c: Record<string, unknown> | null) => ({ ...only(c, ["at", "n"]), from: cut(c?.from), to: cut(c?.to) })) };
  }
  if (f === "src/model/sealed-kept.json") return Array.isArray(x) ? x.filter((id) => typeof id === "string" && RANDOM_ID.test(id)) : [];
  return undefined;
}
/** The museum's tools, settings and plain pages, all of which this program ships. */
const TOOLS = /^(?:scripts\/|packs\/|\.github\/|\.gitignore$|(?:package|vercel)\.json$|public\/|src\/cms\/)/;
/** In a copy that can't be checked, those are this program's own: one the owner changed or added can't be told from an older one. */
function toolsOnly(at: string) {
  for (const f of walk(at)) if ((TOOLS.test(f) || /^(?:package-lock|tsconfig)\.json$|(?:^|\/)\./.test(f)) && !f.startsWith("private/") && !f.endsWith("/.gitkeep")) rmSync(join(at, f), { force: true });
  for (const f of walk(STRUCTURE)) if (TOOLS.test(outPath(f))) shipped(at, outPath(f));
}
/** This program's own copy of one of those, put in its place. False if it ships none. */
function shipped(at: string, to: string): boolean {
  const from = join(STRUCTURE, to === ".gitignore" ? "gitignore" : to);
  if (!TOOLS.test(to) || !existsSync(from)) return false;
  let slug = "museum", title = "";
  try { const m = JSON.parse(readFileSync(join(at, "src/model/museum.json"), "utf8")) as { slug?: unknown; title?: unknown }; title = typeof m.title === "string" ? m.title : ""; if (typeof m.slug === "string" && /^[a-z][a-z-]{0,60}$/.test(m.slug)) slug = m.slug; } catch { /* its plain name will do */ }
  const b = readFileSync(from);
  mkdirSync(dirname(join(at, to)), { recursive: true });
  writeFileSync(join(at, to), b.includes("@@MW_") ? render(to, b.toString("utf8"), { slug, title, repo: "" }) : b);
  return true;
}
/** Files the notes gate can't read (text over 8 MB), or links where the museum keeps its records and their files: no copy is made until the owner has seen to them. */
export class Unchecked extends Error {
  files: string[];
  links: boolean;
  constructor(files: string[], links = false) { super(links ? "links where the museum keeps its own files" : "too big to check"); this.files = files; this.links = links; }
}

/**
 * The keyword library: values typed on every item, private ones too, and counts of every decision. It never says which item a word came
 * from, so it can't be scrubbed: it is left out whole, always (S1, 2026-12-23). A museum without one starts an empty one.
 */
const LIBRARY = /^src\/data\/lexicon\.json$/i;

/** The shareable copy as a gzipped tarball. `committed` writes HEAD's tree into a folder (the git archive, in production), and may return the links it left out. `work` is where it is unpacked. */
export function shareableArchive(dir: string, committed: (into: string) => unknown, key?: Buffer, rename?: Table, work?: string): Buffer {
  if (work) mkdirSync(work, { recursive: true, mode: 0o700 }), clearUnfinished(work);
  const at = mkdtempSync(join(work ?? tmpdir(), "mw-share-"));
  try {
    // Before anything is read, deleted or rewritten: no link is in the copy (S1, 2026-12-22).
    const links = new Set<string>();
    const leftOut = committed(at);
    if (Array.isArray(leftOut)) for (const p of leftOut) links.add(String(p));
    for (const { p, link } of walkAll(at)) if (link) { unlinkSync(join(at, p)); links.add(p); }
    const inPlace = [...links].filter(standsInFor).sort();
    if (inPlace.length) throw new Unchecked(inPlace, true);
    for (const f of walk(at)) if (LIBRARY.test(f)) unlinkSync(join(at, f));
    const w = withheld(at);
    const hidden = new Set([...w.records, ...w.heldBack].map((f) => {
      try {
        return String(JSON.parse(readFileSync(join(at, f), "utf8")).id ?? "");
      } catch {
        return "";
      }
    }).filter(Boolean));
    // MW-OVS-039: a retired record may have been private, and nothing says so once it is gone. So whatever still names one (the decided
    // proposal, which quotes it; the list of retired IDs, with its reasons) stays out of the copy as a private record's would.
    const live = new Set(walk(at).filter((f) => f.startsWith("src/model/records/")).map((f) => f.slice("src/model/records/".length, -".json".length)));
    for (const id of retiredIn(at)) if (!live.has(id)) hidden.add(id);
    // The notes gate (Shuck, 2026-12-21; scope, Andrew, 17:23 PT): phones and family get cleared free text only, as visitors do: a record's
    // notes, an entity's notes, a question, an evidence note, a Both Stand entry's history. Judged against what the copy was made from
    // (read here, before the hidden files go) and, when the one asking holds the key, what is sealed.
    const committedIdx = noteIndex(joinHidden(committedHiddenIn(at), sealedHidden(dir, key)));
    // With a vault and no key, the sealed words are out of reach, so no free text goes at all (Andrew, 2026-12-21: fail closed).
    const keyless = vaultExists(dir) && !key;
    const rowCleared = (kind: Parameters<typeof clearedFor>[0], r: Record<string, unknown>, idx: NoteIndex) => clearedFor(kind, r, () => idx, keyless);
    const rows = (rel: string) => { try { return readdirSync(join(at, rel)).filter((f) => f.endsWith(".json")).map((f) => ({ f: `${rel}/${f}`, r: JSON.parse(readFileSync(join(at, rel, f), "utf8")) as Record<string, unknown> })); } catch { return []; } };
    const put = (f: string, r: unknown) => writeFileSync(join(at, f), JSON.stringify(r, null, 2) + "\n");
    const without = (r: Record<string, unknown>, ...keys: string[]) => Object.fromEntries(Object.entries(r).filter(([k]) => !keys.includes(k)));
    const held = (r: Record<string, unknown>) => NEVER.some((k) => k in r);
    // A shown record whose title, text or public details name one that isn't shown stays out whole, with all that rests on it, as on the site.
    const all = rows("src/model/records"), { idx: notes } = heldBack(all.map((x) => x.r), committedIdx);
    for (const { f, r } of all) if (!hidden.has(String(r.id)) && !wordsCleared("record", r, notes)) hidden.add(String(r.id)), w.heldBack.push(f);
    // What points at a record that was never given goes as what points at a retired one does (Duet's V2 of #134).
    const listed = (rel: string) => { try { const x = JSON.parse(readFileSync(join(at, rel), "utf8")) as unknown; return Array.isArray(x) ? (x as Record<string, unknown>[]) : []; } catch { return []; } };
    const pointed: [Gated, Record<string, unknown>[]][] = [["record", all.map((x) => x.r)], ["entity", rows("src/model/entities").map((x) => x.r)], ["question", rows("src/model/questions").map((x) => x.r)], ["bothstand", rows("src/model/both-stand").map((x) => x.r)], ["evidence", listed("src/model/evidence.json")], ["link", listed("src/model/links.json")]];
    for (const [kind, those] of pointed) for (const r of those) for (const id of pointsTo(kind, r ?? {})) if (!live.has(id)) hidden.add(id);
    // One shown with no values is in the copy as it is on the site, and so is what rests on it: the queue's own proposals too.
    const worth = worthOf(all.map((x) => x.r).filter((r) => !hidden.has(String(r.id))));
    for (const rel of ["src/model/questions", "src/model/both-stand", "src/data/corrections"]) for (const { f, r } of rows(rel)) if (worth.tells(r)) rmSync(join(at, f), { force: true });
    for (const rel of ["src/model/evidence.json", "src/model/links.json"]) { const those = listed(rel); if (those.some(worth.tells)) put(rel, those.filter((r) => !worth.tells(r))); }
    for (const { f, r } of rows("src/model/entities")) { const e = worth.named(r); if (!e) rmSync(join(at, f), { force: true }); else if (e !== r) put(f, e); }
    for (const f of hiddenFiles(at, { pairs: [], records: [], heldBack: [] })) if (!f.split("/").includes("..") && lstatSync(join(at, f), { throwIfNoEntry: false })?.isFile()) rmSync(join(at, f), { force: true });
    for (const { f, r: r0 } of all) {
      if (hidden.has(String(r0.id))) continue;
      const r = lessWorth(lessSources(r0, notes)).row;
      if (r !== r0) put(f, r);
      if (!rowCleared("record", r, notes)) put(f, without(r, "notes", ...NEVER));
      else if (held(r) || lessMerges(r) !== r) put(f, without(lessMerges(r), ...NEVER));
    }
    for (const { f, r } of rows("src/model/questions")) {
      if (!rowCleared("question", r, notes) || !wordsCleared("question", r, notes)) rmSync(join(at, f), { force: true });
      else if (held(r)) put(f, without(r, ...NEVER));
    }
    for (const { f, r } of rows("src/model/both-stand")) {
      if (!wordsCleared("bothstand", r, notes)) rmSync(join(at, f), { force: true });
      else if (!rowCleared("bothstand", r, notes)) put(f, without(r, "history", "settled_note", ...NEVER));
      else if (held(r)) put(f, without(r, ...NEVER));
    }
    try {
      const ev = JSON.parse(readFileSync(join(at, "src/model/evidence.json"), "utf8")) as Record<string, unknown>[];
      if (Array.isArray(ev)) put("src/model/evidence.json", ev.filter((e) => rowCleared("evidence", e, notes) && wordsCleared("evidence", e, notes)).map((e) => without(e, ...NEVER)));
    } catch {
      // no evidence file
    }
    try {
      const links = JSON.parse(readFileSync(join(at, "src/model/links.json"), "utf8")) as Record<string, unknown>[];
      if (Array.isArray(links)) put("src/model/links.json", links.filter((l) => wordsCleared("link", l, notes)).map((l) => without(l, ...NEVER)));
    } catch {
      // no links file
    }
    try {
      const own = JSON.parse(readFileSync(join(at, "src/model/museum.json"), "utf8")) as Record<string, unknown>;
      if (!wordsCleared("museum", own, notes)) put("src/model/museum.json", lessNamed(without(own, ...NEVER), notes));
      else if (held(own)) put("src/model/museum.json", without(own, ...NEVER));
    } catch {
      // no museum file
    }
    for (const { f, r: r0 } of rows("src/model/entities")) {
      if (!wordsCleared("entity", r0, notes)) { rmSync(join(at, f), { force: true }); continue; }
      const r = without(r0, ...NEVER);
      if (held(r0)) put(f, r);
      if (!Array.isArray(r.notes)) continue;
      const kept = (r.notes as { note?: unknown }[]).filter((n) => !(typeof n?.note === "string" && (keyless || overlaps(n.note, notes))));
      if (kept.length !== r.notes.length) put(f, { ...r, notes: kept });
    }
    // The finding itself: Markdown and other plain text the owner keeps in the museum isn't JSON, so the scrub below can't read it. A text
    // file that mentions a hidden record, or a private value, is left out of the copy whole. A .json file the program doesn't keep itself
    // is such a text file too (Andrew, 2026-12-22), and so is one that can't be read as JSON. One too big to read stops the copy, by name (Andrew, 2026-12-22).
    // A hidden record's own file goes first (MW-OVS-018): only its JSON was left out before.
    for (const f of [...hiddenFiles(at, w), ...w.pairs, ...w.records, ...w.heldBack]) if (!f.split("/").includes("..") && lstatSync(join(at, f), { throwIfNoEntry: false })?.isFile()) rmSync(join(at, f), { force: true });
    // The photographs a shown record names: visitors see them, whatever they are called.
    const named = new Set(rows("src/model/records").flatMap(({ r }) => (Array.isArray(r.media) ? r.media.map((m) => String(m).split("/").pop()!) : [])));
    if (keyless) toolsOnly(at);
    const big: string[] = [];
    for (const f of walk(at)) {
      const file = join(at, f), drop = () => rmSync(file, { force: true });
      if (GENERATED.test(f)) { drop(); continue; } // every build makes it again
      if (programJson(at, f)) {
        const data = JSON.parse(readFileSync(file, "utf8")) as unknown;
        const own = ownShape(f, data);
        if (own !== undefined) { if (JSON.stringify(own) !== JSON.stringify(data)) put(f, own); continue; }
        // A proposal quotes and proposes words, and nothing else has judged them (Duet's V2 of #137).
        if (f.startsWith("src/data/corrections/") && (keyless || says(data).some((t) => overlaps(t, notes)))) drop();
        continue;
      }
      if (SEALED_STORE.test(f) && firstBytes(file, 8192).includes(0)) continue;
      const bytes = readFileSync(file);
      // The program's own file, unchanged, is clean: nothing in it is the owner's (Andrew, 2026-12-21). Without the key, all the tools are ours by now.
      if (fromTemplate(f, bytes) || (keyless && (TOOLS.test(f) || /(?:^|\/)\.gitkeep$/.test(f) && !bytes.length))) continue;
      const name = f.split("/").pop()!, media = isMedia(f, bytes.subarray(0, 8192)) && bytes.subarray(0, 8192).includes(0);
      // Without the key nobody can tell whether the owner's own words give away something sealed, so none of them go, as with every note: only
      // the museum's own tools, and the photographs a shown record names, less anything that can be read in them.
      if (keyless) {
        const photo = media && named.has(name) ? onlyPicture(bytes, name.split(".").pop()!) : undefined;
        if (!photo) drop();
        else if (photo.length !== bytes.length) writeFileSync(file, photo);
        continue;
      }
      // With it, what mentions something goes: by its words, by its name, or by what can be read inside a photograph.
      if (overlaps(name.replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[_%]+/g, " "), notes)) { drop(); continue; }
      if (media) {
        if (!overlaps(wordsInside(bytes), notes)) continue;
        const photo = onlyPicture(bytes, name.split(".").pop()!);
        if (photo && !overlaps(wordsInside(photo), notes)) writeFileSync(file, photo);
        else drop();
        continue;
      }
      const is = scanMuseumFile(at, f, notes);
      if (is === "mentions") { drop(); shipped(at, f); } // a setting or a tool the site needs goes back as this program ships it
      else if (is === "unchecked") big.push(f);
    }
    if (big.length) throw new Unchecked(big);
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
    // No record or proposal keeps a sequential ID in the copy (Shuck, 2026-12-21, 17:36): each is renamed, in every text file and every
    // file name, to its prefix and a keyed handle (handles.ts). The key that makes them never goes into the copy.
    if (rename) {
      for (const f of walk(at)) {
        const bytes = readFileSync(join(at, f));
        if (!bytes.subarray(0, 8192).includes(0)) {
          const text = bytes.toString("utf8");
          const out = rename.out(text);
          if (out !== text) writeFileSync(join(at, f), out);
        }
        const moved = rename.out(f);
        if (moved !== f) {
          mkdirSync(dirname(join(at, moved)), { recursive: true });
          renameSync(join(at, f), join(at, moved));
        }
      }
    }
    // The next ID, less the records in the copy, would be the private count (the phone count finding, 2026-12-21). The copy's counters
    // start after what it holds instead (its records, proposals and retired IDs), so it is still a museum that never reissues an ID it has.
    // Always, not only when something is withheld: otherwise the counter alone says whether anything is.
    {
      const seqFile = join(at, "meta/sequences.json");
      try {
        const seq = JSON.parse(readFileSync(seqFile, "utf8")) as Record<string, { prefix?: string; next?: number } | unknown>;
        const ids = (rel: string) => { try { return readdirSync(join(at, rel)).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)); } catch { return []; } };
        const retired = retiredIn(at);
        const after = (prefix: string, have: string[]) => 1 + Math.max(0, ...have.filter((i) => i.startsWith(prefix)).map((i) => Number(i.slice(prefix.length))).filter(Number.isFinite));
        for (const [k, rel] of [["record", "src/model/records"], ["correction", "src/data/corrections"]] as const) {
          const c = seq[k] as { prefix?: string; next?: number } | undefined;
          if (c && typeof c.prefix === "string" && typeof c.next === "number") c.next = after(c.prefix, [...ids(rel), ...retired]);
        }
        writeFileSync(seqFile, JSON.stringify(seq, null, 2) + "\n");
      } catch {
        // no counters to adjust
      }
    }
    return execFileSync("tar", ["-czf", "-", "-C", at, "."], { maxBuffer: 1 << 30 });
  } finally {
    rmSync(at, { recursive: true, force: true });
  }
}
