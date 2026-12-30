/**
 * Faces: grouping, never identifying.
 *
 * The box finds faces in the photographs, computes one embedding per face
 * (a list of numbers that is close for the same face), groups faces that match
 * each other, and asks the owner who it is. It never names anyone, never
 * matches against anything outside this collection, never labels on its own.
 * Machine proposes, the owner decides.
 *
 * Everything here is biometric and therefore private:
 *
 *   private/faces/<photo hash>.sealed   boxes and embeddings for one photograph
 *   private/faces/_state.sealed         the owner's decisions: people, who is in which cluster,
 *                                       what was split apart, what was dismissed, the threshold log
 *
 * Both are sealed to the vault's media key exactly as photographs and their
 * OCR words are (so a scan or an upload needs no passcode to seal), travel in
 * the encrypted backup, are re-sealed by key rotation, and never reach the
 * public slice, cite.json, the git history or an export. A photograph's file
 * is named by the SHA-256 of its bytes, which does not change when the
 * photograph is paired onto another item; retiring the item deletes the file.
 *
 * Clusters are computed, not stored: the same embeddings and the same owner
 * decisions always give the same groups. What the owner has decided is kept.
 */
import { existsSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { OTHER_KEY, VaultError, canSealMedia, keyInPlace, readMedia, writeMedia } from "./vault.ts";

export const FACES = "private/faces";
const SAFE = /^[\w-]+$/;
const STATE = "_state";
const bare = (hash: string) => hash.replace(/^sha256:/, "");
const fileOf = (hash: string) => {
  const h = bare(hash);
  if (!SAFE.test(h) || h === STATE) throw new VaultError("Not a photograph's faces.");
  return `${FACES}/${h}.sealed`;
};

/* ── what an engine returns, and what is kept ────────────────────── */

export type Detected = { /** x, y, width, height as fractions of the photograph (0 to 1). */ box: [number, number, number, number]; score: number; embedding: number[] };
/** Finds the faces in one photograph. The bundled one runs offline on this computer; a test one can be a stub. */
export type FaceEngine = { name: string; detect(bytes: Uint8Array): Promise<Detected[]> };

export type Face = { i: number; box: [number, number, number, number]; score: number; emb: number[] };
export type FaceFile = { v: 1; hash: string; engine: string; faces: Face[] };

export const unitOf = (v: number[]) => {
  const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
  return v.map((x) => Math.round((x / n) * 1e6) / 1e6);
};

/** Keep one photograph's faces, sealed. Needs no passcode. */
export function saveFaces(dir: string, hash: string, engine: string, found: Detected[]): FaceFile {
  const f: FaceFile = { v: 1, hash: bare(hash), engine, faces: found.map((d, i) => ({ i, box: d.box.map((x) => Math.round(x * 1e4) / 1e4) as Face["box"], score: Math.round(d.score * 1e3) / 1e3, emb: unitOf(d.embedding) })) };
  writeMedia(dir, fileOf(hash), Buffer.from(JSON.stringify(f), "utf8"));
  return f;
}
export const hasScanned = (dir: string, hash: string) => existsSync(join(dir, fileOf(hash)));
export const readFaces = (dir: string, key: Buffer, hash: string): FaceFile => JSON.parse(readMedia(dir, key, fileOf(hash)).toString("utf8")) as FaceFile;
export const scannedHashes = (dir: string): string[] => {
  const d = join(dir, FACES);
  return existsSync(d) ? readdirSync(d).filter((f) => f.endsWith(".sealed") && f !== `${STATE}.sealed`).map((f) => f.slice(0, -".sealed".length)) : [];
};
/** A photograph goes: its faces go with it. */
export function dropFaces(dir: string, hash: string) {
  rmSync(join(dir, fileOf(hash)), { force: true });
}
/** The sealed files to delete when these photographs are retired (as a plan's `delete` writes). */
export const faceFilesOf = (dir: string, hashes: string[]) => hashes.flatMap((h) => (SAFE.test(bare(h)) && existsSync(join(dir, fileOf(h))) ? [fileOf(h)] : []));

/* ── the owner's decisions ───────────────────────────────────────── */

/** The cutoff: two faces count as a match at or above this similarity (cosine, 0 to 1). Designer-bounded. */
/**
 * For the bundled model (dlib's 128-number faces, unit length), 0.90 is the maker's usual "same person" line
 * (distance 0.6) and 0.93 a stricter one (distance 0.5). The default is stricter than usual on purpose: a missed
 * match costs one more answer from the owner, a false merge puts a wrong name on a photograph.
 */
export const BOUNDS = { threshold: [0.88, 0.97] } as const;
export const DEFAULT_THRESHOLD = 0.93;
export const MIN_DECISIONS = 20;
export const STEP = 0.01;

export type Person = { id: string; name: string; /** An entity the owner says this is, if any. Naming never creates one. */ entity?: string };
export type Decision = { at: string; kind: "confirm" | "dismiss"; person: string };
export type Change = { at: string; from: number; to: number; n: number };
export type FaceState = {
  v: 1;
  threshold: number;
  people: Person[];
  /** face key ("<hash>:<i>") → person id: faces the owner has put with a person. */
  assigned: Record<string, string>;
  /** Pairs of face keys the owner has pulled apart: never grouped again. */
  apart: [string, string][];
  /** "<face key>|<person id>": offered as this person and dismissed. */
  dismissed: string[];
  /** What the owner said to "is this X?" proposals; the threshold is tuned from these only. */
  decisions: Decision[];
  tunedAt: number;
  log: Change[];
  /** The counting sheet (src/faces-count.ts): counts only, never fed to the grouping. */
  counting?: import("./faces-count.ts").Counting;
  /** Face-to-caption: dismissals and kept readings. Sealed with the rest; names live only here. */
  captions?: import("./face-caption.ts").CaptionState;
};
export const emptyState = (): FaceState => ({ v: 1, threshold: DEFAULT_THRESHOLD, people: [], assigned: {}, apart: [], dismissed: [], decisions: [], tunedAt: 0, log: [] });

export function readState(dir: string, key: Buffer): FaceState {
  if (!existsSync(join(dir, `${FACES}/${STATE}.sealed`))) return emptyState();
  return { ...emptyState(), ...(JSON.parse(readMedia(dir, key, `${FACES}/${STATE}.sealed`).toString("utf8")) as FaceState) };
}
export function writeState(dir: string, s: FaceState) {
  if (!canSealMedia(dir)) throw new VaultError(keyInPlace(dir) === "other" ? OTHER_KEY : "Turn the private register on first: faces are kept sealed in it.");
  writeMedia(dir, `${FACES}/${STATE}.sealed`, Buffer.from(JSON.stringify(s), "utf8"));
}

/* ── grouping ────────────────────────────────────────────────────── */

export const keyOf = (hash: string, i: number) => `${bare(hash)}:${i}`;
export const hashOfKey = (k: string) => k.slice(0, k.lastIndexOf(":"));
export type Located = { key: string; hash: string; i: number; box: Face["box"]; emb: number[] };

export const cosine = (a: number[], b: number[]) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

/** Every face the box holds, as keys, with the sealed files read once. A face whose photograph is gone is not here. */
export function allFaces(dir: string, key: Buffer): Located[] {
  const out: Located[] = [];
  for (const h of scannedHashes(dir)) {
    try {
      for (const f of readFaces(dir, key, h).faces) out.push({ key: keyOf(h, f.i), hash: h, i: f.i, box: f.box, emb: f.emb });
    } catch {
      /* a file that does not open is left out, never half read */
    }
  }
  return out.sort((a, b) => a.key.localeCompare(b.key));
}

export type Group = { faces: Located[]; person?: string };

/**
 * Average-linkage grouping, the conservative kind: two groups join only when
 * the mean similarity between their faces is at or above the cutoff, never
 * when the owner has pulled any pair of them apart, and never when they
 * already belong to two different people. Faces the owner put with a person
 * start in that person's group.
 */
export function group(faces: Located[], s: FaceState): Group[] {
  // The same faces and the same choices give the same groups, and the grouping is the slow part (about 5 s at 1,500 faces): it is worked out once, not on every open (overseer gate recheck M9).
  const fingerprint = `${faces.length}|${faces.map((f) => `${f.key}~${f.emb.length}~${f.emb[0]}~${f.emb[f.emb.length - 1]}`).join(",")}|${JSON.stringify([s.threshold, s.assigned, s.apart, s.people])}`;
  if (cached?.fingerprint !== fingerprint) cached = { fingerprint, groups: groupFresh(faces, s) };
  return cached.groups.map((g) => ({ ...g, faces: [...g.faces] }));
}
let cached: { fingerprint: string; groups: Group[] } | undefined;

function groupFresh(faces: Located[], s: FaceState): Group[] {
  const apart = new Set(s.apart.map(([a, b]) => (a < b ? `${a}|${b}` : `${b}|${a}`)));
  const pairApart = (a: string, b: string) => apart.has(a < b ? `${a}|${b}` : `${b}|${a}`);
  const byPerson = new Map<string, Located[]>();
  const loose: Located[] = [];
  for (const f of faces) {
    const p = s.assigned[f.key];
    if (p && s.people.some((x) => x.id === p)) byPerson.set(p, [...(byPerson.get(p) ?? []), f]);
    else loose.push(f);
  }
  const start: Group[] = [...byPerson].map(([person, fs]): Group => ({ person, faces: fs })).concat(loose.map((f): Group => ({ faces: [f] })));
  // Average linkage, as before, but keeping the sum of similarities between every two groups instead of recomputing it for every pair on every round
  // (400 similar faces took twenty seconds; this takes a fraction of one). Ties and order are unchanged: the first best pair in the groups' order wins.
  const n = start.length;
  const sum = Array.from({ length: n }, () => new Float64Array(n));
  const apartM = Array.from({ length: n }, () => new Uint8Array(n));
  const faceAt = start.map((g) => g.faces);
  for (let a = 0; a < n; a++)
    for (let b = a + 1; b < n; b++) {
      let t = 0;
      let ap = 0;
      for (const x of faceAt[a]) for (const y of faceAt[b]) { t += cosine(x.emb, y.emb); if (pairApart(x.key, y.key)) ap = 1; }
      sum[a][b] = sum[b][a] = t;
      apartM[a][b] = apartM[b][a] = ap;
    }
  const size = start.map((g) => g.faces.length);
  const person = start.map((g) => g.person);
  const members = start.map((g) => g.faces.slice());
  let live = start.map((_, k) => k);
  for (;;) {
    let best = -1;
    let at: [number, number] | null = null;
    for (let x = 0; x < live.length; x++) {
      const a = live[x];
      for (let y = x + 1; y < live.length; y++) {
        const b = live[y];
        if ((person[a] && person[b]) || apartM[a][b]) continue;
        const l = sum[a][b] / (size[a] * size[b]);
        if (l >= s.threshold && l > best) { best = l; at = [x, y]; }
      }
    }
    if (!at) break;
    const a = live[at[0]];
    const b = live[at[1]];
    for (const k of live) {
      if (k === a || k === b) continue;
      sum[a][k] = sum[k][a] = sum[a][k] + sum[b][k];
      apartM[a][k] = apartM[k][a] = apartM[a][k] | apartM[b][k];
    }
    members[a] = [...members[a], ...members[b]];
    size[a] += size[b];
    person[a] = person[a] ?? person[b];
    live = live.filter((k) => k !== b);
  }
  const groups: Group[] = live.map((k) => ({ ...(person[k] ? { person: person[k] } : {}), faces: members[k] }));
  return groups.map((g) => ({ ...g, faces: g.faces.sort((a, b) => a.key.localeCompare(b.key)) })).sort((a, b) => b.faces.length - a.faces.length || a.faces[0].key.localeCompare(b.faces[0].key));
}

export type Proposal =
  /** "These N photographs show the same person. Who is it?" */
  | { kind: "cluster"; id: string; faces: Located[]; photographs: number }
  /** "Is this Samuel?": a face that matches a person the owner has named. Never applied on its own. */
  | { kind: "match"; id: string; person: string; name: string; faces: Located[]; similarity: number };

const photographsOf = (fs: Located[]) => new Set(fs.map((f) => f.hash)).size;
const pid = (prefix: string, fs: Located[]) => `${prefix}-${fs[0].key.replace(/[^\w]/g, "")}`;

export function proposals(faces: Located[], s: FaceState): Proposal[] {
  const out: Proposal[] = [];
  for (const g of group(faces, s)) {
    if (!g.person) {
      if (photographsOf(g.faces) >= 2) out.push({ kind: "cluster", id: pid("c", g.faces), faces: g.faces, photographs: photographsOf(g.faces) });
      continue;
    }
    // Faces grouped in with a person's confirmed ones, not yet confirmed themselves: offered, never applied.
    const person = s.people.find((p) => p.id === g.person)!;
    for (const f of g.faces) {
      if (s.assigned[f.key] === g.person || s.dismissed.includes(`${f.key}|${g.person}`)) continue;
      const known = g.faces.filter((x) => s.assigned[x.key] === g.person).map((x) => cosine(f.emb, x.emb)).sort((a, b) => b - a);
      out.push({ kind: "match", id: pid(`m${g.person}`, [f]), person: g.person, name: person.name, faces: [f], similarity: Math.round((known.slice(0, 3).reduce((a, b) => a + b, 0) / Math.min(3, known.length)) * 1000) / 1000 });
    }
  }
  return out;
}

/* ── the owner's actions ─────────────────────────────────────────── */

const newId = (s: FaceState) => {
  let n = s.people.length + 1;
  while (s.people.some((p) => p.id === `p-${String(n).padStart(3, "0")}`)) n++;
  return `p-${String(n).padStart(3, "0")}`;
};
const clean = (name: string) => {
  const n = name.replace(/\s+/g, " ").trim();
  if (!n) throw new VaultError("Say who it is.");
  if (n.length > 120) throw new VaultError("That name is too long.");
  return n;
};
const known = (all: Located[], keys: string[]) => {
  const have = new Set(all.map((f) => f.key));
  const missing = keys.filter((k) => !have.has(k));
  if (!keys.length || missing.length) throw new VaultError("Those faces aren't here any more. Refresh the page.");
};

/** Name a group of faces: an existing person, or a new one. Every face in it is then that person, by the owner's decision. */
export function name(s: FaceState, all: Located[], keys: string[], who: { person?: string; name?: string; entity?: string }): { state: FaceState; person: Person } {
  known(all, keys);
  const next = structuredClone(s);
  let person = who.person ? next.people.find((p) => p.id === who.person) : undefined;
  if (who.person && !person) throw new VaultError("No such person.");
  if (!person) {
    person = { id: newId(next), name: clean(who.name ?? ""), ...(who.entity ? { entity: who.entity } : {}) };
    next.people.push(person);
  }
  for (const k of keys) {
    if (next.assigned[k] && next.assigned[k] !== person.id) throw new VaultError("A face is already someone else's. Pull it out first.");
    next.assigned[k] = person.id;
  }
  return { state: next, person };
}

/** "Yes, this is Samuel", or "No, it isn't": the answer is kept, and the cutoff is tuned from the answers. */
export function answer(s: FaceState, all: Located[], keys: string[], person: string, yes: boolean, at = new Date().toISOString()): FaceState {
  known(all, keys);
  if (!s.people.some((p) => p.id === person)) throw new VaultError("No such person.");
  const next = structuredClone(s);
  for (const k of keys) {
    if (yes) next.assigned[k] = person;
    else if (!next.dismissed.includes(`${k}|${person}`)) next.dismissed.push(`${k}|${person}`);
    next.decisions.push({ at, kind: yes ? "confirm" : "dismiss", person });
  }
  return tune(next, at);
}

/** Pull faces out of whatever they were grouped with: they are never grouped with those again, and the split is remembered. */
export function separate(s: FaceState, all: Located[], keys: string[]): FaceState {
  known(all, keys);
  const next = structuredClone(s);
  const g = group(all, s).find((x) => x.faces.some((f) => keys.includes(f.key)));
  const rest = (g?.faces ?? []).filter((f) => !keys.includes(f.key));
  const pairs = new Set(next.apart.map((p) => p.join("|")));
  for (const k of keys) {
    delete next.assigned[k];
    for (const o of rest) {
      const p: [string, string] = k < o.key ? [k, o.key] : [o.key, k];
      if (!pairs.has(p.join("|"))) next.apart.push(p);
    }
  }
  return next;
}

/** Two people are one: every face of the second goes to the first. */
export function merge(s: FaceState, keep: string, gone: string): FaceState {
  const next = structuredClone(s);
  if (keep === gone || !next.people.some((p) => p.id === keep) || !next.people.some((p) => p.id === gone)) throw new VaultError("Pick two different people.");
  for (const [k, p] of Object.entries(next.assigned)) if (p === gone) next.assigned[k] = keep;
  next.dismissed = next.dismissed.map((d) => d.replace(`|${gone}`, `|${keep}`));
  next.people = next.people.filter((p) => p.id !== gone);
  return next;
}

export function rename(s: FaceState, id: string, newName: string, entity?: string | null): FaceState {
  const next = structuredClone(s);
  const p = next.people.find((x) => x.id === id);
  if (!p) throw new VaultError("No such person.");
  p.name = clean(newName);
  if (entity === null) delete p.entity;
  else if (entity) p.entity = entity;
  return next;
}

/** Forget a person: their name goes. With `embeddings`, the faces of the photographs go too (they are rescanned only if the owner asks). */
export function forget(dir: string, s: FaceState, id: string, embeddings: boolean): FaceState {
  const next = structuredClone(s);
  if (!next.people.some((p) => p.id === id)) throw new VaultError("No such person.");
  const theirs = Object.entries(next.assigned).filter(([, p]) => p === id).map(([k]) => k);
  if (embeddings) for (const h of new Set(theirs.map(hashOfKey))) dropFaces(dir, h);
  for (const k of theirs) delete next.assigned[k];
  next.people = next.people.filter((p) => p.id !== id);
  if (next.counting?.person === id) delete next.counting; // counts about a forgotten person go with them
  if (next.captions) next.captions = { salt: next.captions.salt, dismissals: next.captions.dismissals.filter((d) => d.person !== id), readings: next.captions.readings.filter((r) => r.person !== id), restored: next.captions.restored.filter((k) => !k.endsWith(`|${id}`)) }; // so do their caption readings and dismissals
  next.dismissed = next.dismissed.filter((d) => !d.endsWith(`|${id}`));
  if (embeddings) {
    const gone = new Set(theirs.map(hashOfKey));
    next.apart = next.apart.filter(([a, b]) => !gone.has(hashOfKey(a)) && !gone.has(hashOfKey(b)));
  }
  return next;
}

/* ── the cutoff: tuned only within the bounds, logged, reversible ── */

const clampT = (t: number) => Math.round(Math.min(BOUNDS.threshold[1], Math.max(BOUNDS.threshold[0], t)) * 1000) / 1000;

/**
 * After every MIN_DECISIONS answers to "is this X?": if more than a fifth were
 * dismissed, the cutoff goes up a step (stricter); if every one was confirmed,
 * it goes down a step (looser). Never outside the bounds; every change is logged.
 */
export function tune(s: FaceState, at = new Date().toISOString()): FaceState {
  const fresh = s.decisions.slice(s.tunedAt);
  if (fresh.length < MIN_DECISIONS) return s;
  const dismissed = fresh.filter((d) => d.kind === "dismiss").length;
  const to = clampT(dismissed / fresh.length > 0.2 ? s.threshold + STEP : dismissed === 0 ? s.threshold - STEP : s.threshold);
  return { ...s, threshold: to, tunedAt: s.decisions.length, log: to === s.threshold ? s.log : [...s.log, { at, from: s.threshold, to, n: fresh.length }] };
}
/** Undo the last change to the cutoff. */
export function revertThreshold(s: FaceState): FaceState {
  const last = s.log.at(-1);
  if (!last) throw new VaultError("The cutoff has not been changed.");
  return { ...s, threshold: last.from, log: s.log.slice(0, -1) };
}
