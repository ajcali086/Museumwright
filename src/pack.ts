/** The museum's pack, as the tool reads it: record types and typed fields (structure/scripts/lib/pack.ts holds the check's reading of the same file). */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type FieldDef = { type: "string" | "number" | "boolean"; private?: boolean };
export type Pack = {
  name: string;
  /** "item": a photograph that arrives at the desk becomes one item record, and further photographs attach to it. */
  intake?: "item";
  types: Record<string, { label?: string; /** "private": records of this type live in the private store, never in the repository. */ store?: "private"; fields: Record<string, FieldDef> }>;
};

const readJson = <T>(p: string): T | null => (existsSync(p) ? (JSON.parse(readFileSync(p, "utf8")) as T) : null);

export function packFor(dir: string): Pack | null {
  const name = readJson<{ pack?: string }>(join(dir, "src/model/museum.json"))?.pack;
  return name && /^[a-z0-9-]+$/.test(name) ? readJson<Pack>(join(dir, "packs", `${name}.json`)) : null;
}

/** The fields a machine may propose for a type: the public ones. A private field is never proposed. */
export const publicFields = (pack: Pack, subtype: string): [string, FieldDef][] =>
  Object.entries(pack.types[subtype]?.fields ?? {}).filter(([, d]) => !d.private);

export const museumWantsOcr = (dir: string) => readJson<{ media_ocr?: boolean }>(join(dir, "src/model/museum.json"))?.media_ocr === true;

/** What the museum's pack says an arriving photograph becomes: "item" (one record per physical object) or nothing (one image record each). */
export const museumIntake = (dir: string) => packFor(dir)?.intake;
