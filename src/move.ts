/**
 * Moving the collection out of a folder a cloud service watches.
 *
 * The whole data folder (the collection, its backups, the sealed files) is
 * copied beside its destination, checked against the original byte for byte,
 * and only then put in place. The original is never touched: it is left where
 * it was until the owner, running from the new place, says to delete it. Every
 * failure is a plain sentence, and leaves nothing behind but the original.
 *
 * What is checked: every file's size and SHA-256; the same number of records;
 * the museum's own check (check:model) passes on the copy; and, with the key,
 * every register entry opens in the copy and reads the same as in the original.
 */
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, readlinkSync, lstatSync, renameSync, rmSync, rmdirSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir, platform } from "node:os";
import { basename, dirname, join, relative, resolve, sep } from "node:path";
import { check } from "./serve/actions.ts";
import { readRegister, registerIds, vaultExists } from "./vault.ts";

export type Verdict = { ok: true } | { ok: false; why: string };
export const FOLDER = "Museumwright Collection";

const inside = (child: string, parent: string) => {
  const r = relative(resolve(parent), resolve(child));
  return r === "" || (!r.startsWith("..") && !r.includes(":") && !r.startsWith(sep));
};

/** Where to offer: outside every synced folder, on this computer's own disk. */
export function suggestDestination(isSynced: (p: string) => string | undefined, env = process.env, os = platform()): string {
  const candidates =
    os === "win32"
      ? [`${env.SystemDrive ?? "C:"}\\${FOLDER}`, `${env.USERPROFILE ?? homedir()}\\${FOLDER}`]
      : [join(homedir(), FOLDER), join("/Users/Shared", FOLDER)];
  return candidates.find((c) => !isSynced(c)) ?? candidates[candidates.length - 1];
}

/** Is this a place the collection can go? Empty or not there yet, writable, not synced, not tangled with the current one. */
export function checkDestination(dest: string, current: string, isSynced: (p: string) => string | undefined): Verdict {
  const d = dest.trim();
  if (!d) return { ok: false, why: "Choose a folder to move your collection to." };
  if (!/^([a-zA-Z]:[\\/]|\/|\\\\)/.test(d)) return { ok: false, why: "Give the full folder path, starting with a drive letter such as C:\\ (or a / on Mac and Linux)." };
  const to = resolve(d);
  if (to === resolve(current)) return { ok: false, why: "That is where your collection already is." };
  if (inside(to, current)) return { ok: false, why: "That folder is inside your current collection folder. Choose a different place." };
  if (inside(current, to)) return { ok: false, why: "Your current collection folder is inside that folder. Choose a different place." };
  const sync = isSynced(to);
  if (sync) return { ok: false, why: `That folder is inside ${sync}, which would keep copies of everything in it. Choose a folder ${sync} doesn't watch, such as one directly on C:\\.` };
  if (existsSync(to)) {
    let st;
    try {
      st = statSync(to);
    } catch {
      return { ok: false, why: "Museumwright can't look at that folder. Choose another." };
    }
    if (!st.isDirectory()) return { ok: false, why: "A file with that name is in the way. Choose another folder name." };
    if (readdirSync(to).length) return { ok: false, why: "That folder isn't empty. Choose an empty folder, or one that doesn't exist yet (Museumwright will make it)." };
  } else {
    const parent = dirname(to);
    if (!existsSync(parent)) return { ok: false, why: "The folder above that one doesn't exist, or its drive isn't connected. Choose another place." };
  }
  // Writable, proven by writing: a made-up permission check says yes to folders it can't use.
  const probeDir = existsSync(to) ? to : dirname(to);
  const probe = join(probeDir, `.museumwright-write-test-${process.pid}`);
  try {
    writeFileSync(probe, "x");
    unlinkSync(probe);
  } catch {
    return { ok: false, why: "Museumwright isn't allowed to write there. Choose a folder you can save files in, such as one you make directly on C:\\." };
  }
  return { ok: true };
}

const walk = (root: string): string[] => {
  const out: string[] = [];
  const go = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory() && !e.isSymbolicLink()) go(p);
      else out.push(relative(root, p).split(sep).join("/"));
    }
  };
  go(root);
  return out.sort();
};
const sha = (p: string) => createHash("sha256").update(readFileSync(p)).digest("hex");
const records = (dir: string) => {
  const f = join(dir, "Collection/src/model/records");
  return existsSync(f) ? readdirSync(f).filter((x) => x.endsWith(".json")).length : 0;
};

/** Copy `src` (the data folder) to `dest`, verify the copy, and put it in place. Nothing at `src` changes. */
export function copyVerified(src: string, dest: string, o: { key?: Buffer; step?: (what: string) => void } = {}): { ok: true; files: number; bytes: number } | { ok: false; why: string } {
  const stage = `${dest}.moving`;
  const say = o.step ?? (() => undefined);
  const undo = () => rmSync(stage, { recursive: true, force: true });
  try {
    undo(); // a leftover of an earlier try: ours, by its name
    say("Copying");
    mkdirSync(dirname(stage), { recursive: true });
    cpSync(src, stage, { recursive: true, errorOnExist: true, force: false, verbatimSymlinks: true });

    say("Checking every file");
    const a = walk(src);
    const b = walk(stage);
    if (a.length !== b.length || a.some((f, i) => f !== b[i])) throw new Error("the copy has different files from the original");
    let bytes = 0;
    for (const f of a) {
      const x = join(src, f);
      const y = join(stage, f);
      if (lstatSync(x).isSymbolicLink()) {
        if (!lstatSync(y).isSymbolicLink() || readlinkSync(x) !== readlinkSync(y)) throw new Error("a link did not copy as it was");
        continue;
      }
      const sx = statSync(x).size;
      if (sx !== statSync(y).size || sha(x) !== sha(y)) throw new Error("a file did not copy exactly");
      bytes += sx;
    }
    if (records(src) !== records(stage)) throw new Error("the record counts differ");

    say("Running the museum's own check");
    const original = existsSync(join(src, "Collection/meta/sequences.json")) ? check(join(src, "Collection")) : { ok: true };
    const copy = existsSync(join(stage, "Collection/meta/sequences.json")) ? check(join(stage, "Collection")) : { ok: true };
    if (original.ok && !copy.ok) throw new Error("the museum's check does not pass on the copy");

    const museumSrc = join(src, "Collection");
    const museumCopy = join(stage, "Collection");
    if (existsSync(museumSrc) && vaultExists(museumSrc)) {
      say("Opening the private register");
      if (!o.key) throw new Error("the private register could not be opened to check it (sign in with your passcode and try again)");
      const ids = registerIds(museumSrc);
      if (JSON.stringify(ids) !== JSON.stringify(registerIds(museumCopy))) throw new Error("the register has different entries in the copy");
      // (the locations list has its own opener, and its bytes were compared with every other file above)
      for (const id of ids) {
        if (id.startsWith("_")) continue;
        if (JSON.stringify(readRegister(museumSrc, o.key, id)) !== JSON.stringify(readRegister(museumCopy, o.key, id))) throw new Error("a register entry reads differently in the copy");
      }
    }

    say("Putting it in place");
    if (existsSync(dest)) rmdirSync(dest); // empty, checked before
    renameSync(stage, dest);
    return { ok: true, files: a.length, bytes };
  } catch (e) {
    undo();
    return { ok: false, why: `${(e as Error).message}. Your collection was not changed.` };
  }
}

/** Remove the old data folder, but only the parts Museumwright made, and only when it is really an old collection. */
export function deleteOld(old: string, current: string): Verdict {
  const o = resolve(old);
  if (!old || o === resolve(current) || inside(current, o) || inside(o, current)) return { ok: false, why: "That folder is where your collection runs now; it is not deleted." };
  if (!existsSync(join(o, "Collection/meta/sequences.json"))) return { ok: false, why: "That folder doesn't look like an old Museumwright collection, so it is left alone." };
  for (const part of ["Collection", "Backups", "READ ME FIRST.txt"]) rmSync(join(o, part), { recursive: true, force: true });
  try {
    if (!readdirSync(o).length) rmdirSync(o);
  } catch {
    /* something of the owner's is in there: left alone */
  }
  return { ok: true };
}
export const folderName = (p: string) => basename(p);

export type MoveStatus = { state: "idle" | "working" | "done" | "failed"; step?: string; message?: string; from?: string; to?: string; oldFolder?: string; startedOnNew?: boolean };

/**
 * The guided move, as one job: pause the server, copy and verify, point the
 * app at the new place, start there and look at it; if anything fails, point
 * back and start where it was. `pause`/`resume` are the app's own: stop and
 * start the listener on a given data folder.
 */
type Io = {
      current: () => string;
      isSynced: (p: string) => string | undefined;
      /** Stop serving (the museum folder is quiet while it is copied). */
      pause: () => Promise<void>;
      /** Serve this data folder. Throws if it can't, or if what it serves isn't healthy. */
      resume: (root: string) => Promise<void>;
      /** Remember where the collection is (and, with `old`, the folder to offer to delete). */
      remember: (root: string, old?: string) => void;
    };

export class Mover {
  private s: MoveStatus = { state: "idle" };
  private io: Io;
  constructor(io: Io) {
    this.io = io;
  }
  status = (): MoveStatus => ({ ...this.s });
  /** Restore a pending "delete the old folder?" offer after a restart. */
  resumeOffer(old: string | undefined) {
    if (old && existsSync(old) && resolve(old) !== resolve(this.io.current())) this.s = { state: "done", from: old, to: this.io.current(), oldFolder: old, startedOnNew: true, message: "Your collection runs from its new place." };
  }
  check = (dest: string) => checkDestination(dest, this.io.current(), this.io.isSynced);
  start(dest: string, key: Buffer | undefined, defer = 300): Verdict {
    if (this.s.state === "working") return { ok: false, why: "A move is already in progress." };
    const v = this.check(dest);
    if (!v.ok) return v;
    const from = this.io.current();
    const to = resolve(dest);
    this.s = { state: "working", step: "Starting", from, to };
    // Let the desk's answer reach the browser before the server pauses.
    setTimeout(() => void this.run(from, to, key), defer);
    return { ok: true };
  }
  async run(from: string, to: string, key: Buffer | undefined): Promise<MoveStatus> {
    const fail = async (why: string) => {
      this.io.remember(from);
      try {
        await this.io.resume(from);
      } catch {
        /* the original is untouched; the next start finds it */
      }
      this.s = { state: "failed", from, to: undefined, message: why };
      return this.status();
    };
    let placed = false;
    try {
      await this.io.pause();
      const done = copyVerified(from, to, { key, step: (w) => (this.s = { ...this.s, step: w }) });
      if (!done.ok) return fail(done.why);
      placed = true;
      this.s = { ...this.s, step: "Starting from the new place" };
      this.io.remember(to, from);
      await this.io.resume(to);
    } catch (e) {
      // Stop whatever started on the new place first: it holds the port, and the original could not listen again.
      if (placed) await this.io.pause().catch(() => undefined);
      if (placed) rmSync(to, { recursive: true, force: true }); // our own copy, made a moment ago
      return fail(`${(e as Error).message}. Your collection was not changed.`);
    }
    this.s = { state: "done", from, to, oldFolder: from, startedOnNew: true, message: "Your collection now runs from its new place." };
    return this.status();
  }
  deleteOld(): Verdict {
    const s = this.s;
    if (s.state !== "done" || !s.startedOnNew || !s.oldFolder) return { ok: false, why: "There is no old copy waiting to be deleted." };
    const r = deleteOld(s.oldFolder, this.io.current());
    if (r.ok) {
      this.io.remember(this.io.current());
      this.s = { state: "idle" };
    }
    return r;
  }
}
