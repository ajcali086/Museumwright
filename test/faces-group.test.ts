/**
 * People took over thirty-five seconds to open (designer's review, 2026-12-19):
 * the grouping recomputed every pair's similarity on every round. The new one
 * must give the same groups as the old, and not take that long.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { cosine, group, type Located } from "../src/faces.ts";

type St = Parameters<typeof group>[1];
const state = (over: Partial<St> = {}): St => ({ people: [], assigned: {}, apart: [], dismissed: [], threshold: 0.93, log: [], ...over }) as St;

/** The earlier grouping, kept here as the reference to compare with. */
function reference(faces: Located[], s: St) {
  const apart = new Set(s.apart.map(([a, b]) => (a < b ? `${a}|${b}` : `${b}|${a}`)));
  const pairApart = (a: string, b: string) => apart.has(a < b ? `${a}|${b}` : `${b}|${a}`);
  const byPerson = new Map<string, Located[]>();
  const loose: Located[] = [];
  for (const f of faces) {
    const p = s.assigned[f.key];
    if (p && s.people.some((x) => x.id === p)) byPerson.set(p, [...(byPerson.get(p) ?? []), f]);
    else loose.push(f);
  }
  type G = { faces: Located[]; person?: string };
  let groups: G[] = [...byPerson].map(([person, fs]): G => ({ person, faces: fs })).concat(loose.map((f): G => ({ faces: [f] })));
  const link = (a: G, b: G) => { let sum = 0; for (const x of a.faces) for (const y of b.faces) sum += cosine(x.emb, y.emb); return sum / (a.faces.length * b.faces.length); };
  const blocked = (a: G, b: G) => (!!a.person && !!b.person) || a.faces.some((x) => b.faces.some((y) => pairApart(x.key, y.key)));
  for (;;) {
    let best = -1;
    let at: [number, number] | null = null;
    for (let i = 0; i < groups.length; i++) for (let j = i + 1; j < groups.length; j++) { if (blocked(groups[i], groups[j])) continue; const l = link(groups[i], groups[j]); if (l >= s.threshold && l > best) { best = l; at = [i, j]; } }
    if (!at) break;
    const [i, j] = at;
    groups[i] = { person: groups[i].person ?? groups[j].person, faces: [...groups[i].faces, ...groups[j].faces] };
    groups = groups.filter((_, n) => n !== j);
  }
  return groups.map((g) => ({ ...g, faces: g.faces.sort((a, b) => a.key.localeCompare(b.key)) })).sort((a, b) => b.faces.length - a.faces.length || a.faces[0].key.localeCompare(b.faces[0].key));
}

let seed = 7;
const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
const unit = (v: number[]) => { const n = Math.sqrt(v.reduce((a, b) => a + b * b, 0)); return v.map((x) => x / n); };
const centres = Array.from({ length: 12 }, () => Array.from({ length: 64 }, () => rnd() - 0.5));
const faces = (n: number, noise = 0.15): Located[] => Array.from({ length: n }, (_, i) => ({ key: `h${String(i).padStart(4, "0")}:0`, hash: `h${i}`, box: [0, 0, 1, 1], emb: unit(centres[i % 12].map((x) => x + (rnd() - 0.5) * noise)) }) as unknown as Located);
const shape = (gs: { person?: string; faces: Located[] }[]) => JSON.stringify(gs.map((g) => [g.person ?? null, g.faces.map((f) => f.key)]));

describe("grouping faces", () => {
  it("gives the same groups as before, with named people, pairs kept apart and a loose cutoff (a changed grouping)", () => {
    for (const th of [0.5, 0.8, 0.93]) {
      const f = faces(60, 0.3);
      const s = state({ threshold: th, people: [{ id: "p-001", name: "A" }, { id: "p-002", name: "B" }] as never, assigned: { [f[0].key]: "p-001", [f[1].key]: "p-002", [f[13].key]: "p-001" }, apart: [[f[2].key, f[14].key], [f[3].key, f[15].key]] as never });
      assert.equal(shape(group(f, s)), shape(reference(f, s) as never), `threshold ${th}`);
    }
  });
  it("400 similar faces group in seconds, not tens of seconds (the People screen that took 35 s)", () => {
    const f = faces(400);
    const t = Date.now();
    const g = group(f, state());
    assert.ok(Date.now() - t < 4000, `took ${Date.now() - t} ms`);
    assert.ok(g.length <= 20, "they did group");
  });
});
