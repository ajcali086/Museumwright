/**
 * Uploads, from the wire to the intake folder. A file is written beside the intakes, under a name of its own, and takes its real name
 * in its intake only when every byte has come and is on the disk. So a cut-off upload is never in an intake, and can't be taken in as
 * a finished item, published or shared (S1, 2026-12-23). What was cut off is deleted at once, or when the box next starts.
 */
import { randomBytes } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { join } from "node:path";
import { pipeline } from "node:stream/promises";
import { DeskError } from "./auth.ts";

const MOST = 512 * 1024 * 1024;

export class Uploads {
  readonly root: string;
  /** Files that are coming in, or stopped part-way, by intake. In memory: after a restart no page still knows its intake. */
  private unfinished = new Map<string, Set<string>>();
  constructor(root: string) {
    this.root = root;
    this.clearCut();
  }
  /** Outside every intake: an intake's name can't start with a dot. */
  private get coming() { return join(this.root, ".coming-in"); }
  folder(intake: string) { return join(this.root, intake); }

  /** What a killed box left half-written. Finished files that were never taken in are not touched: one may be the only copy. */
  clearCut() {
    let names: string[] = [];
    try { names = readdirSync(this.coming); } catch { return; }
    for (const f of names) try { rmSync(join(this.coming, f), { force: true, maxRetries: 3 }); } catch { /* in use: the next start tries again */ }
  }

  async receive(req: IncomingMessage, intake: string, name: string): Promise<number> {
    const waiting = this.unfinished.get(intake) ?? new Set<string>();
    this.unfinished.set(intake, waiting.add(name));
    mkdirSync(this.coming, { recursive: true, mode: 0o700 });
    const part = join(this.coming, randomBytes(12).toString("hex"));
    const out = createWriteStream(part, { mode: 0o600, flush: true });
    const closed = new Promise<void>((ok) => out.once("close", ok));
    let size = 0;
    try {
      await pipeline(req, async function* (bytes: AsyncIterable<Buffer>) {
        for await (const c of bytes) {
          size += c.length;
          if (size > MOST) throw new DeskError(413, "A file over 512 MB is too large for the desk.");
          yield c;
        }
      }, out);
      await closed;
      const said = req.headers["content-length"];
      if (!req.complete || (said !== undefined && Number(said) !== size)) throw new Error("cut off");
      mkdirSync(this.folder(intake), { recursive: true });
      renameSync(part, join(this.folder(intake), name));
    } catch (e) {
      out.destroy();
      await closed; // Windows won't delete a file that is still open
      try { rmSync(part, { force: true, maxRetries: 3 }); } catch { /* the next start clears it */ }
      if (e instanceof DeskError) throw e;
      const code = (e as NodeJS.ErrnoException).code;
      if (code && !["ERR_STREAM_PREMATURE_CLOSE", "ECONNRESET", "EPIPE", "ERR_HTTP_REQUEST_TIMEOUT"].includes(code)) throw new DeskError(500, `${name} couldn't be saved on this computer (${code === "ENOSPC" ? "its disk is full" : code}), so nothing of it was kept.`);
      throw new DeskError(400, `${name} didn't finish uploading, so nothing of it was kept. Send it again.`);
    }
    waiting.delete(name);
    if (!waiting.size) this.unfinished.delete(intake);
    return size;
  }

  /** The folder to take in from. Refused while a file of it is still coming, or was cut off and not sent again: the rest would go in without it. */
  ready(intake: string): string {
    if (!/^[\w-]{6,40}$/.test(intake)) throw new DeskError(404, "No such intake.");
    const cut = [...(this.unfinished.get(intake) ?? [])];
    if (cut.length) throw new DeskError(409, `${cut.slice(0, 5).join(", ")} didn't finish uploading, so nothing was taken in. Send ${cut.length === 1 ? "it" : "them"} again, then add these.`);
    if (!existsSync(this.folder(intake))) throw new DeskError(404, "No such intake.");
    return this.folder(intake);
  }
}
