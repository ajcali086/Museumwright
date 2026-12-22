/**
 * Opaque handles (Shuck, 2026-12-21, 17:36): what a phone, the family, or any session away from the owner's laptop is sent carries no
 * record or proposal ID, since a sequential one (r-0007) says how many came before it, and so, beside the ones that session sees, how
 * many it doesn't: how many records are private. Each ID is sent as a handle instead, "h-" and ten characters of a keyed hash of the ID,
 * and every handle that comes back is read as its ID again. Every handle is the same length, whatever the ID.
 *
 * The key is the box's own, kept beside its sessions in the box's state folder (never in the museum, so never in git or a shareable
 * copy), and never sent or logged. It doesn't change, so a phone's links keep working from one visit to the next.
 */
import { createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const ALPHABET = "0123456789abcdefghjkmnpqrstvwxyz";
const HANDLE = /(?<![0-9A-Za-z])h-[0-9a-z]{10}(?![0-9a-z])/g;

export type Table = { out: (s: string) => string; in: (s: string) => string; handleOf: (id: string) => string };

/** The box's handle key, made once. */
export function handleKey(stateDir: string): Buffer {
  const file = join(stateDir, "handles.key");
  if (existsSync(file)) return Buffer.from(readFileSync(file, "utf8").trim(), "hex");
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const key = randomBytes(32);
  writeFileSync(file, key.toString("hex") + "\n", { mode: 0o600, flag: "wx" });
  return key;
}

export const handleOf = (key: Buffer, id: string) =>
  "h-" + [...createHmac("sha256", key).update(`id:${id}`).digest().subarray(0, 10)].map((b) => ALPHABET[b & 31]).join("");

const names = (dir: string, rel: string) => {
  try {
    return readdirSync(join(dir, rel)).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5));
  } catch {
    return [];
  }
};
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&");

/**
 * Every record, proposal and retired ID the museum knows, both ways. `keepPrefix` (the shareable copy) names each by its own prefix
 * and the handle's ten characters (r-xxxxxxxxxx), so the copy is still a museum whose IDs read as IDs, and none of them in sequence.
 */
export function table(dir: string, key: Buffer, { keepPrefix = false } = {}): Table {
  let prefixes = ["r-", "c-", "ev-", "ln-"];
  let retired: string[] = [];
  let claimed: string[] = [];
  try {
    const seq = JSON.parse(readFileSync(join(dir, "meta/sequences.json"), "utf8")) as { record?: { prefix?: string }; correction?: { prefix?: string }; claims?: Record<string, string> };
    prefixes = [seq.record?.prefix ?? "r-", seq.correction?.prefix ?? "c-", "ev-", "ln-"];
    claimed = Object.values(seq.claims ?? {});
  } catch {
    // no museum yet: the default prefixes
  }
  try {
    retired = (JSON.parse(readFileSync(join(dir, "meta/tombstones.json"), "utf8")) as { id: string }[]).map((t) => t.id);
  } catch {
    // none
  }
  // Evidence and link IDs too (Andrew, 2026-12-21): the ones resting on a private record are held back, so their numbers would show gaps.
  const listed = (rel: string) => {
    try {
      const rows = JSON.parse(readFileSync(join(dir, rel), "utf8")) as { id?: unknown }[];
      return Array.isArray(rows) ? rows.map((r) => String(r?.id ?? "")).filter(Boolean) : [];
    } catch {
      return [];
    }
  };
  const ids = new Set([...names(dir, "src/model/records"), ...names(dir, "src/data/corrections"), ...retired, ...claimed, ...listed("src/model/evidence.json"), ...listed("src/model/links.json")]);
  const toHandle = new Map<string, string>();
  const toId = new Map<string, string>();
  const pre = (id: string) => prefixes.find((x) => id.startsWith(x)) ?? "h-";
  for (const id of ids) {
    const h = keepPrefix ? pre(id) + handleOf(key, id).slice(2) : handleOf(key, id);
    toHandle.set(id, h);
    toId.set(h, id);
  }
  const ID = new RegExp(`(?<![0-9A-Za-z])(?:${prefixes.map(escape).join("|")})[0-9a-z]+(?![0-9a-z])`, "g");
  // MW-OVS-038 (S1, Andrew, 2026-12-21; the designers' outbound probe): every ID-shaped token goes out as a handle, whether or not the
  // museum has that ID. Swapping only the known ones let a session away from the laptop make the box echo a guessed ID (a question
  // titled "ZZ probe ev 002" is slugged "zz-probe-ev-002") and see a handle come back where the ID exists behind a private record, and
  // the plain text where it doesn't. A handle is a keyed hash of the token, so known and unknown read alike. Only ID shapes (a sequence
  // number, or eight characters of the random alphabet) are swapped, so ordinary words ("c-section") are left as they are.
  const shaped = (m: string) => /^[a-z]+-(?:\d{3,}|[0-9a-hjkmnp-tv-z]{8})$/.test(m);
  const anyHandle = (m: string) => (keepPrefix ? pre(m) + handleOf(key, m).slice(2) : handleOf(key, m));
  return {
    out: (s) => s.replace(ID, (m) => toHandle.get(m) ?? (shaped(m) ? anyHandle(m) : m)),
    in: (s) => s.replace(HANDLE, (m) => toId.get(m) ?? m),
    handleOf: (id) => toHandle.get(id) ?? handleOf(key, id),
  };
}

/** A JSON value with every string and key passed through `swap`. */
export function swapDeep(v: unknown, swap: (s: string) => string): unknown {
  if (typeof v === "string") return swap(v);
  if (Array.isArray(v)) return v.map((x) => swapDeep(x, swap));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [swap(k), swapDeep(x, swap)]));
  return v;
}
