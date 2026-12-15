/**
 * A pack: record types and typed fields a museum declares in packs/<name>.json
 * (named by museum.json's `pack`), so a kind of collection is data, not a
 * fork. A record of a declared type keeps its fields in `fields`. A field
 * declared `private` never lives in the museum's folders: it is kept in
 * private/fields/<id>.json, which git ignores and the public slice never
 * reads. The check refuses a private field found in a record, and a field
 * that is declared nowhere.
 */
import { existsSync, readFileSync } from "node:fs";

export type FieldDef = { type: "string" | "number" | "boolean"; private?: boolean };
export type Pack = {
  name: string;
  /** "item": a photograph that arrives at the desk becomes one item record, and further photographs attach to it. */
  intake?: "item";
  types: Record<string, { label?: string; /** "private": records of this type live in the private store, never in the repository. */ store?: "private"; fields: Record<string, FieldDef> }>;
};

export function loadPack(base: URL, name: string | undefined): Pack | null {
  if (!name || !/^[a-z0-9-]+$/.test(name)) return null;
  const file = new URL(`packs/${name}.json`, base);
  return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Pack) : null;
}

/** Problems with one record's declared type and fields, against its pack. */
export function packProblems(record: { id: string; subtype?: string; fields?: Record<string, unknown> }, pack: Pack | null): string[] {
  if (record.subtype === undefined && record.fields === undefined) return [];
  if (!pack) return [`${record.id}: has a subtype or fields, but the museum names no pack that declares them`];
  const type = record.subtype === undefined ? undefined : pack.types[record.subtype];
  if (!type) return [`${record.id}: subtype ${JSON.stringify(record.subtype)} isn't declared in the ${pack.name} pack`];
  if (type.store === "private") return [`${record.id}: ${record.subtype} records live in the private store, never in the repository`];
  return Object.entries(record.fields ?? {}).flatMap(([k, v]) => {
    const def = type.fields[k];
    if (!def) return [`${record.id}: field ${k} isn't declared for ${record.subtype}`];
    if (def.private) return [`${record.id}: field ${k} is private: it belongs in private/fields, never in the repository`];
    return typeof v === def.type ? [] : [`${record.id}: field ${k} should be a ${def.type}`];
  });
}

/** The names of every private field the pack declares, for the slice's backstop. */
export const privateFieldNames = (pack: Pack | null): Set<string> =>
  new Set(Object.values(pack?.types ?? {}).flatMap((t) => Object.entries(t.fields).filter(([, d]) => d.private).map(([k]) => k)));
