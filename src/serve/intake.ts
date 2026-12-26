/**
 * Uploads, from the wire to the intake folder. A file is written beside the intakes, under a name of its own, and takes its real name
 * in its intake only when every byte has come and is on the disk. So a cut-off upload is never in an intake, and can't be taken in as
 * a finished item, published or shared (S1, 2026-12-23). What was cut off is deleted at once, or when the box next starts.
 */
import { createHash, randomBytes } from "node:crypto";
import { createReadStream, createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import type { IncomingMessage } from "node:http";
import { basename, extname, join } from "node:path";
import { pipeline } from "node:stream/promises";
import { DeskError } from "./auth.ts";

const MOST = 512 * 1024 * 1024;
/** How much of a cut-off file must have come for its first bytes to tell it from another (photographs of one camera or program can start alike). */
const TELLING = 64 * 1024;

/** A file that is coming in, or (`got` says how much came, and its hash) stopped part-way. */
type Waiting = { sent: string; nth?: string; /** How long the page said it is. */ length?: number; got?: { size: number; hash: string } };
/** The hash of a file's first bytes. */
async function startOf(file: string, size: number): Promise<string> {
  const h = createHash("sha256");
  if (size) for await (const c of createReadStream(file, { end: size - 1 })) h.update(c as Buffer);
  return h.digest("hex");
}

/** The name a file is kept under while it is taken in: plain characters, 120 at most, and its ending never cut off. */
export function tidy(sent: string): string {
  const name = basename(sent).replace(/[^\w.\- ]+/g, "_");
  const ext = extname(name).slice(0, 12);
  return name.length <= 120 ? name : name.slice(0, 120 - ext.length) + ext;
}
/** A name as it was sent, said back: no control or direction characters, and not a page of it. */
const said = (sent: string) => basename(sent).replace(/[\p{C}]+/gu, "").slice(0, 80) || "A file";

export class Uploads {
  readonly root: string;
  /** Files that are coming in, or stopped part-way, by intake. In memory: after a restart no page still knows its intake. */
  private unfinished = new Map<string, Set<Waiting>>();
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

  /**
   * Takes one file in and answers the name it was saved under. Two files of one intake can come under one name (IMG_0001.jpg from two
   * folders; é.jpg and ü.jpg, which both tidy to _.jpg): the later one gets a number, and neither replaces the other (S1, Chief,
   * 2026-12-23). `nth` is the file's place in what the page sends.
   *
   * A file that was cut off counts as sent again only when one of its name, its `nth` and its length starts with the very bytes that had
   * come, 64 KB of them or more: what the page says is never enough, since another file can say the same (MW-OVS-042). In doubt it still
   * counts as cut off, and the upload is started over; the Desk starts a new one after any failure.
   */
  async receive(req: IncomingMessage, intake: string, sent: string, nth?: string): Promise<{ name: string; size: number; sameName: boolean }> {
    const wanted = tidy(sent);
    if (!wanted || wanted.startsWith(".")) throw new DeskError(400, "Name the file and its intake.");
    let name = wanted;
    const waiting = this.unfinished.get(intake) ?? new Set<Waiting>(), length = req.headers["content-length"], me: Waiting = { sent, nth, length: length === undefined ? undefined : Number(length) }, came = createHash("sha256");
    this.unfinished.set(intake, waiting.add(me));
    mkdirSync(this.coming, { recursive: true, mode: 0o700 });
    const part = join(this.coming, randomBytes(12).toString("hex"));
    const out = createWriteStream(part, { mode: 0o600, flush: true });
    const closed = new Promise<void>((ok) => out.once("close", ok));
    let size = 0;
    let again: Waiting[] = [];
    try {
      await pipeline(req, async function* (bytes: AsyncIterable<Buffer>) {
        for await (const c of bytes) {
          size += c.length;
          came.update(c);
          if (size > MOST) throw new DeskError(413, "A file over 512 MB is too large for the desk.");
          yield c;
        }
      }, out);
      await closed;
      if (!req.complete || (me.length !== undefined && me.length !== size)) throw new Error("cut off");
      again = await this.sentAgain(waiting, me, part, size);
      mkdirSync(this.folder(intake), { recursive: true });
      // Looked for and taken in one step, with nothing awaited between. The disk is asked, not a list: on Windows and a Mac, A.jpg and a.jpg are one name.
      for (let n = 2; existsSync(join(this.folder(intake), name)); n++) name = `${basename(wanted, extname(wanted))}-${n}${extname(wanted)}`;
      renameSync(part, join(this.folder(intake), name));
    } catch (e) {
      me.got = { size, hash: came.digest("hex") };
      out.destroy();
      await closed; // Windows won't delete a file that is still open
      try { rmSync(part, { force: true, maxRetries: 3 }); } catch { /* the next start clears it */ }
      if (e instanceof DeskError) throw e;
      const code = (e as NodeJS.ErrnoException).code;
      if (code && !["ERR_STREAM_PREMATURE_CLOSE", "ECONNRESET", "EPIPE", "ERR_HTTP_REQUEST_TIMEOUT"].includes(code)) throw new DeskError(500, `${said(sent)} couldn't be saved on this computer (${code === "ENOSPC" ? "its disk is full" : code}), so nothing of it was kept.`);
      throw new DeskError(400, `${said(sent)} didn't finish uploading, so nothing of it was kept. Send it again.`);
    }
    waiting.delete(me);
    const cut = again.find((w) => waiting.has(w)); // one finished file stands for one cut-off file, never for two
    if (cut) waiting.delete(cut);
    if (!waiting.size) this.unfinished.delete(intake);
    return { name, size, sameName: name !== wanted };
  }

  /** The cut-off files this finished one may be, sent again. */
  private async sentAgain(waiting: Set<Waiting>, me: Waiting, file: string, size: number): Promise<Waiting[]> {
    const found: Waiting[] = [];
    for (const w of [...waiting]) {
      if (!w.got || w.sent !== me.sent || w.nth !== me.nth || w.got.size < TELLING || w.got.size > size || (w.length !== undefined && w.length !== size)) continue;
      if ((await startOf(file, w.got.size)) === w.got.hash) found.push(w);
    }
    return found;
  }

  /** The folder to take in from. Refused while a file of it is still coming, or was cut off and not sent again: the rest would go in without it. */
  ready(intake: string): string {
    if (!/^[\w-]{6,40}$/.test(intake)) throw new DeskError(404, "No such intake.");
    const cut = [...(this.unfinished.get(intake)?.values() ?? [])].map((w) => said(w.sent));
    if (cut.length) throw new DeskError(409, `${cut.slice(0, 5).join(", ")} didn't finish uploading, so nothing was taken in. Start this upload again, with all of its files.`);
    if (!existsSync(this.folder(intake))) throw new DeskError(404, "No such intake.");
    return this.folder(intake);
  }
}
