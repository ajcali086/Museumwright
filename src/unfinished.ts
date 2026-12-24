/**
 * The shareable copy and the check before a push each unpack the museum, private records and all, and delete it when done. If Museumwright
 * is killed in between, the folder stays (both S1, 2026-12-23). So they are unpacked in its own folder, not the computer's temporary one,
 * and what a kill left is cleared when the box starts and before each copy or check. Older versions used the temporary folder: theirs go
 * too, once an hour old. Each is renamed before it is deleted: a second box still working in one then fails, rather than judging a folder
 * with records missing.
 */
import { lstatSync, readdirSync, renameSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export function clearUnfinished(work: string, temp = tmpdir(), kind: "mw-share-" | "mw-push-" = "mw-share-") {
  const mine = (st: { uid: number }) => !process.getuid || st.uid === process.getuid();
  for (const [folder, wanted] of [[work, () => true], [temp, (st: { mtimeMs: number }) => Date.now() - st.mtimeMs > 3600_000]] as const) {
    let names: string[] = [];
    try { names = readdirSync(folder).filter((f) => f.startsWith(kind) || f.startsWith(`gone-${kind}`)); } catch { continue; } // no such folder yet
    for (const f of names) {
      try {
        const st = lstatSync(join(folder, f));
        if (!st.isDirectory() || !mine(st) || !wanted(st)) continue;
        const gone = f.startsWith("gone-") ? f : `gone-${f}`;
        if (gone !== f) renameSync(join(folder, f), join(folder, gone));
        rmSync(join(folder, gone), { recursive: true, force: true, maxRetries: 3 });
      } catch {
        // in use, or already going: the next start or use tries again
      }
    }
  }
}
