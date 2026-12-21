/**
 * Moving a museum's held files out of public/ (MW-OVS-018; Andrew, 2026-12-21: "uploads out, deploy").
 *
 * Before, intake wrote every document and photograph into public/images/uploads, and the host deploys public/ as it is, so a file of
 * a record kept off the visitor view was published. Now held files live in media/uploads (committed, outside public/), and the build
 * copies only the files a visitor may see into public/images/uploads, which git ignores. A museum made before the change keeps its old
 * folder until the owner moves it: this plan lists every file it will move and every record it will repoint, and nothing happens
 * until the owner confirms. Files already pushed stay in the repository's history; moving them can't reach that.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { LEGACY_UPLOADS, UPLOADS } from "../repo.ts";
import { body, type Plan, type Write } from "./actions.ts";
import { DeskError } from "./auth.ts";

const RECORDS = "src/model/records";
const IGNORE_LINE = "public/images/uploads/";

/** Files still in the old folder that would move. */
export function legacyFiles(dir: string): string[] {
  const at = join(dir, LEGACY_UPLOADS);
  if (!existsSync(at)) return [];
  return readdirSync(at).filter((f) => f !== ".gitkeep" && statSync(join(at, f)).isFile()).sort();
}

/** Does this museum still keep held files inside public/? */
export function uploadsNeedMoving(dir: string): { needed: boolean; files: number; records: number; toolsReady: boolean } {
  // Once media/uploads exists, public/images/uploads holds the build's copies: only files with no twin in media/uploads would move.
  const files = legacyFiles(dir).filter((f) => !existsSync(join(dir, UPLOADS, f)));
  const records = existsSync(join(dir, RECORDS)) ? readdirSync(join(dir, RECORDS)).filter((f) => f.endsWith(".json") && readFileSync(join(dir, RECORDS, f), "utf8").includes(`"${LEGACY_UPLOADS}/`)).length : 0;
  const ignored = existsSync(join(dir, ".gitignore")) && readFileSync(join(dir, ".gitignore"), "utf8").split(/\r?\n/).includes(IGNORE_LINE);
  return { needed: files.length > 0 || records > 0 || !existsSync(join(dir, UPLOADS)) || !ignored, files: files.length, records, toolsReady: toolsReady(dir) };
}

/** The museum's build must already copy media/uploads into public/, or moving the files would take them off the site altogether. */
const toolsReady = (dir: string) => existsSync(join(dir, "scripts/build-public.ts")) && readFileSync(join(dir, "scripts/build-public.ts"), "utf8").includes("media/uploads/");

const sameBytes = (a: string, b: string) => {
  try {
    return statSync(a).isFile() && statSync(b).isFile() && readFileSync(a).equals(readFileSync(b));
  } catch {
    return false;
  }
};

export function planUploadsMove(dir: string): Plan {
  const state = uploadsNeedMoving(dir);
  if (!state.needed) throw new DeskError(409, "This museum's held files are already outside public/.");
  if (!state.toolsReady) throw new DeskError(409, "Update the museum's tools first: its build doesn't yet copy held files from media/uploads, so moving them now would take them off the site.");
  // MW-OVS-031: a file in both folders is the build's copy only if the bytes match. Two different files under one name are the owner's to sort
  // out: moving would leave the record pointing at the other one, and the next build would overwrite the old one.
  const clash = legacyFiles(dir).filter((f) => existsSync(join(dir, UPLOADS, f)) && !sameBytes(join(dir, UPLOADS, f), join(dir, LEGACY_UPLOADS, f)));
  if (clash.length)
    throw new DeskError(409, `Nothing was moved: ${clash.length === 1 ? "a name is" : `${clash.length} names are`} used by two different files, one in ${LEGACY_UPLOADS} and one in ${UPLOADS}: ${clash.join(", ")}. Rename or remove one of each pair, then move again.`);
  const writes: Write[] = [];
  for (const f of legacyFiles(dir)) {
    if (existsSync(join(dir, UPLOADS, f))) continue; // already held in media/uploads, byte for byte: this one is the build's copy
    writes.push({ path: `${UPLOADS}/${f}`, from: `${LEGACY_UPLOADS}/${f}` });
  }
  if (!existsSync(join(dir, UPLOADS)) && !writes.length) writes.push({ path: `${UPLOADS}/.gitkeep`, after: "" });
  if (existsSync(join(dir, LEGACY_UPLOADS, ".gitkeep"))) writes.push({ path: `${LEGACY_UPLOADS}/.gitkeep`, delete: true });
  for (const f of existsSync(join(dir, RECORDS)) ? readdirSync(join(dir, RECORDS)).filter((x) => x.endsWith(".json")).sort() : []) {
    const text = readFileSync(join(dir, RECORDS, f), "utf8");
    if (!text.includes(`"${LEGACY_UPLOADS}/`)) continue;
    const r = JSON.parse(text) as { media?: unknown };
    if (!Array.isArray(r.media)) continue;
    r.media = r.media.map((m) => (typeof m === "string" && m.startsWith(`${LEGACY_UPLOADS}/`) ? `${UPLOADS}/${m.slice(LEGACY_UPLOADS.length + 1)}` : m));
    writes.push({ path: `${RECORDS}/${f}`, after: body(r) });
  }
  const gi = existsSync(join(dir, ".gitignore")) ? readFileSync(join(dir, ".gitignore"), "utf8") : "";
  if (!gi.split(/\r?\n/).includes(IGNORE_LINE)) writes.push({ path: ".gitignore", after: `${gi.replace(/\n*$/, "\n")}# Copied from media/uploads by every build, the files of records a visitor may see and no others (MW-OVS-018).\n${IGNORE_LINE}\n` });
  const cms = "src/cms/config.yml";
  if (existsSync(join(dir, cms))) {
    const text = readFileSync(join(dir, cms), "utf8");
    const next = text.replace(/^media_folder: public\/images\/uploads$/m, "media_folder: media/uploads");
    if (next !== text) writes.push({ path: cms, after: next });
  }
  const moved = writes.filter((w) => w.from !== undefined).length;
  return { summary: `Move held files out of public/ (${moved} file${moved === 1 ? "" : "s"} to ${UPLOADS}, ${state.records} record${state.records === 1 ? "" : "s"} repointed)`, writes };
}
