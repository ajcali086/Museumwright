/**
 * The counting sheet: how well the grouping of one person's photographs
 * matches what the owner sees, counted in minutes at the laptop. It records
 * counts only: a tap never moves a photograph into or out of a group, never
 * changes the cutoff, and never feeds the grouping. Everything it holds is
 * sealed with the other face state (which photographs, by hash); only the
 * numbers, labelled with the build and the date, ever leave the laptop, and
 * only when the owner copies them.
 *
 * Counted per photograph. A photograph with several faces shows the group's
 * pick boxed.
 */
import type { FaceState, Group, Located } from "./faces.ts";

export type Counting = {
  /** The person being counted and when the sheet was started. */
  person: string;
  started: string;
  /** The photographs the group held when counting began, so tapping cannot change what is being counted. */
  grouped: string[];
  /** Grouped photographs the owner says do not show them (false merges). */
  notThem: string[];
  /** Other photographs the owner says do show them (missed). */
  missed: string[];
  /** Unnamed clusters of two or more photographs: key (first face key) → "same person" yes/no. */
  clusters: Record<string, boolean>;
};

export type Sheet = {
  person: { id: string; name: string };
  grouped: { hash: string; face: Located; notThem: boolean }[];
  others: { hash: string; faces: Located[]; missed: boolean }[];
  clusters: { key: string; photographs: string[]; faces: Located[]; same: boolean | null }[];
};

const uniq = (xs: string[]) => [...new Set(xs)];
const photos = (g: Group | undefined) => uniq((g?.faces ?? []).map((f) => f.hash));

export function begin(s: FaceState & { counting?: Counting }, groups: Group[], person: string, at = new Date().toISOString()): Counting {
  if (!s.people.some((p) => p.id === person)) throw new Error("No such person.");
  const g = groups.find((x) => x.person === person);
  return { person, started: at, grouped: photos(g).sort(), notThem: [], missed: [], clusters: {} };
}

/** What the sheet shows: only photographs and boxes, in a stable order. */
export function sheet(s: FaceState, c: Counting, live: Located[], groups: Group[]): Sheet {
  const p = s.people.find((x) => x.id === c.person)!;
  const g = groups.find((x) => x.person === c.person);
  const inGroup = new Set(c.grouped);
  const pick = (h: string) => (g?.faces ?? []).find((f) => f.hash === h) ?? live.find((f) => f.hash === h)!;
  const rest = uniq(live.map((f) => f.hash)).filter((h) => !inGroup.has(h)).sort();
  const loose = groups.filter((x) => !x.person && photos(x).length >= 2);
  return {
    person: { id: p.id, name: p.name },
    grouped: c.grouped.map((hash) => ({ hash, face: pick(hash), notThem: c.notThem.includes(hash) })),
    others: rest.map((hash) => ({ hash, faces: live.filter((f) => f.hash === hash), missed: c.missed.includes(hash) })),
    clusters: loose.map((x) => ({ key: x.faces[0].key, photographs: photos(x), faces: x.faces, same: x.faces[0].key in c.clusters ? c.clusters[x.faces[0].key] : null })),
  };
}

/** One tap: set or clear a mark. A grouped photograph can only be "not them"; any other can only be "missed". */
export function mark(c: Counting, hash: string, kind: "notThem" | "missed", on: boolean): Counting {
  const grouped = c.grouped.includes(hash);
  if (kind === "notThem" && !grouped) throw new Error("That photograph is not in the group being counted.");
  if (kind === "missed" && grouped) throw new Error("That photograph is already in the group.");
  const list = (kind === "notThem" ? c.notThem : c.missed).filter((h) => h !== hash);
  return { ...c, [kind]: on ? [...list, hash].sort() : list };
}

export function markCluster(c: Counting, key: string, same: boolean | null): Counting {
  const { [key]: _gone, ...rest } = c.clusters;
  return { ...c, clusters: same === null ? rest : { ...rest, [key]: same } };
}

const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 100) : null);

/** The counts that may leave the laptop. No hashes, no names unless the owner asks, no pictures. */
export function footer(c: Counting, o: { build: string; cutoff: number; looked: number; date: string; name?: string }) {
  const grouped = c.grouped.length;
  const wrong = c.notThem.length;
  const missed = c.missed.length;
  const right = grouped - wrong;
  return {
    label: "REAL",
    ...(o.name ? { person: o.name } : {}),
    grouped, wrong, missed, right,
    shareRight: pct(right, grouped),
    shareFound: pct(right, right + missed),
    clusters: Object.values(c.clusters).length ? { same: Object.values(c.clusters).filter(Boolean).length, different: Object.values(c.clusters).filter((x) => !x).length } : null,
    build: o.build, cutoff: o.cutoff, corpus: `owner laptop, ${o.looked} looked at`, date: o.date,
  };
}

export function text(f: ReturnType<typeof footer>): string {
  return [
    `Museumwright counting sheet (${f.label}, counted by the owner by eye)`,
    ...(f.person ? [`Person: ${f.person}`] : []),
    `Grouped: ${f.grouped}`,
    `Wrong (not them): ${f.wrong}`,
    `Missed: ${f.missed}`,
    `Right: ${f.right}`,
    `Share right: ${f.shareRight === null ? "n/a" : `${f.shareRight}%`}`,
    `Share found: ${f.shareFound === null ? "n/a" : `${f.shareFound}%`}`,
    ...(f.clusters ? [`Unnamed clusters: ${f.clusters.same} same person, ${f.clusters.different} different`] : []),
    `Build ${f.build}, cutoff ${f.cutoff}, corpus ${f.corpus}, ${f.date}`,
  ].join("\n");
}
