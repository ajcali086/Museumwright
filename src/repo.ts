/**
 * A museum repository, as mw writes to it. Everything a run would write is
 * planned first, keyed by its input hash; IDs are claimed once, from
 * meta/sequences.json, at the end of the run, and then the files are
 * written. An input already claimed keeps its ID and its file is left as
 * the curator last saved it; a tombstoned one is not re-created. Same
 * input, same IDs.
 */
import { OLD_CHECK, randomId, randomIdsAccepted } from "./newid.ts";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cannotSeal, writeMedia } from "./vault.ts";
import { isStrippable, stripMetadata } from "./media.ts";
import type { RunLog } from "./util.ts";

export type Sequence = { prefix: string; width: number; next: number };
export type Sequences = { record: Sequence; correction: Sequence; claims: Record<string, string> };
export type Tombstone = { id: string; date: string; reason: string };

/** Looks up the ID an input hash claims, once IDs are claimed. */
export type Ref = (hash: string) => string | undefined;

export type Item = {
  hash: string;
  type: "record" | "correction";
  /** For the run log. */
  label: string;
  /** The JSON file, given its ID and the IDs of the inputs it refers to. */
  build: (id: string, ref: Ref) => Record<string, unknown>;
  /** Inputs it can't stand without (a proposal's record): if one is tombstoned, it isn't written. */
  requires?: string[];
  /** A file to hold: written to media/uploads/<id>.<ext> (public/images/uploads in a museum not yet moved). */
  media?: { bytes: Uint8Array; ext: string };
  /** Where the file goes instead of public/images/uploads: private/media for a draft item, which no build ever publishes. */
  dest?: string;
};

const FOLDERS = { record: "src/model/records", correction: "src/data/corrections" } as const;
/**
 * Where held files live: committed, but outside public/, so the host never deploys a file just because it is there. The build copies
 * only the files of records a visitor may see into public/images/uploads (MW-OVS-018; Andrew, 2026-12-21: "uploads out, deploy").
 */
export const UPLOADS = "media/uploads";
/** Where held files lived before: inside public/, deployed as they were. A museum keeps this until the owner moves it (planUploadsMove). */
export const LEGACY_UPLOADS = "public/images/uploads";
/** This museum's uploads folder: media/uploads, or public/images/uploads in a museum not yet moved. */
export const uploadsOf = (dir: string) => (existsSync(join(dir, UPLOADS)) || !existsSync(join(dir, LEGACY_UPLOADS)) ? UPLOADS : LEGACY_UPLOADS);
/** Where the files as received are kept when public images are stripped. Git ignores it. */
export const ORIGINALS = "private/originals";
/** Photographs of items, as received. Git ignores private/; a public copy is made, stripped, only when the owner shows the item. */
export const PRIVATE_MEDIA = "private/media";

export function assertMuseum(dir: string) {
  for (const path of ["meta/sequences.json", "meta/tombstones.json", FOLDERS.record, FOLDERS.correction])
    if (!existsSync(join(dir, path)))
      throw new Error(`${dir} is not a museum repository (no ${path}); run mw init first`);
}

const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, "utf8")) as T;
const writeJson = (path: string, data: unknown) =>
  writeFileSync(path, JSON.stringify(data, null, 2) + "\n");

export type Outcome = { new: string[]; unchanged: string[]; restored: string[]; tombstoned: string[] };

/** Claims IDs for the plan, in order, and writes what is new. */
export function commit(dir: string, plan: Item[], log: RunLog): Outcome {
  assertMuseum(dir);
  const seqPath = join(dir, "meta/sequences.json");
  const seq = readJson<Sequences>(seqPath);
  const dead = new Set(readJson<Tombstone[]>(join(dir, "meta/tombstones.json")).map((t) => t.id));
  const inUse = new Set(
    Object.values(FOLDERS).flatMap((f) =>
      readdirSync(join(dir, f))
        .filter((x) => x.endsWith(".json"))
        .map((x) => x.replace(/\.json$/, "")),
    ),
  );
  const taken = new Set([...inUse, ...dead, ...Object.values(seq.claims)]);
  // A random ID, never the next in a sequence: a sequence number tells how many came before (see newid.ts).
  const claim = (s: Sequence) => {
    if (!randomIdsAccepted(dir)) throw new Error(OLD_CHECK);
    return randomId(s.prefix, taken);
  };

  const ref: Ref = (hash) => {
    const id = seq.claims[hash];
    return id && !dead.has(id) ? id : undefined;
  };
  const out: Outcome = { new: [], unchanged: [], restored: [], tombstoned: [] };
  const toWrite: { item: Item; id: string }[] = [];
  const seen = new Set<string>();
  for (const item of plan) {
    if (seen.has(item.hash)) continue;
    seen.add(item.hash);
    const had = seq.claims[item.hash];
    const orphan = item.requires?.find((h) => !ref(h));
    if (orphan) {
      log.say(`  not written: ${item.label} rests on a tombstoned record`);
    } else if (had && dead.has(had)) {
      out.tombstoned.push(had);
      log.say(`  tombstoned, not re-created: ${had} (${item.label})`);
    } else if (had && inUse.has(had)) {
      out.unchanged.push(had);
    } else if (had) {
      out.restored.push(had);
      toWrite.push({ item, id: had });
      log.say(`  restored under its claimed ID: ${had} (${item.label})`);
    } else {
      const id = claim(item.type === "record" ? seq.record : seq.correction);
      seq.claims[item.hash] = id;
      out.new.push(id);
      toWrite.push({ item, id });
    }
  }

  const unsealable = toWrite.some(({ item }) => item.media && item.dest) ? cannotSeal(dir) : undefined;
  if (unsealable) throw new Error(unsealable); // before anything is written
  // The claims first: an ID, once handed out, is never handed out again.
  if (out.new.length) writeJson(seqPath, seq);
  const uploads = uploadsOf(dir);
  mkdirSync(join(dir, uploads), { recursive: true });
  // A museum may ask that public images carry no metadata: the original is kept in private/, the public file is stripped.
  const museumFile = join(dir, "src/model/museum.json");
  const strip = existsSync(museumFile) && readJson<{ media_policy?: string }>(museumFile).media_policy === "strip";
  for (const { item, id } of toWrite) {
    if (item.media && item.dest) {
      // Sealed to the vault's public key as it is written: no plaintext copy is ever kept under private/.
      writeMedia(dir, `${item.dest}/${id}.${item.media.ext}`, item.media.bytes);
    } else if (item.media && strip && isStrippable(item.media.ext)) {
      mkdirSync(join(dir, ORIGINALS), { recursive: true });
      writeFileSync(join(dir, ORIGINALS, `${id}.${item.media.ext}`), item.media.bytes);
      writeFileSync(join(dir, uploads, `${id}.${item.media.ext}`), stripMetadata(item.media.bytes, item.media.ext));
    } else if (item.media) writeFileSync(join(dir, uploads, `${id}.${item.media.ext}`), item.media.bytes);
    const built = item.build(id, ref);
    // A museum not yet moved keeps its files where they were, and its records point there.
    if (uploads !== UPLOADS && Array.isArray(built.media)) built.media = (built.media as unknown[]).map((m) => (typeof m === "string" && m.startsWith(`${UPLOADS}/`) ? `${uploads}/${m.slice(UPLOADS.length + 1)}` : m));
    writeJson(join(dir, FOLDERS[item.type], `${id}.json`), built);
  }
  return out;
}

/** The repository path of a record's held file. */
export const mediaPath = (id: string, ext: string) => `${UPLOADS}/${id}.${ext}`;
