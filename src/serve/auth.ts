/**
 * Who may use the desk. Visitors on the LAN read the museum; the curator
 * edits it. One passcode, set on first run with a one-time setup code the
 * server prints to its own console (so the first person to reach the box
 * over the network can't claim it), kept as a scrypt hash in the state
 * directory, outside the museum's repository. A signed-in desk is a random
 * session token in an HttpOnly, SameSite=Strict cookie, held in memory: a
 * restart signs everyone out.
 */
import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { randomCode } from "../codes.ts";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { promoteOwner, resetOwner, stageOwner, unlockOwner, unlockRecovery, unlockTier, vaultExists, VaultError, type Tier } from "../vault.ts";

/** The appraiser's way in gave the whole private register (S1, Shuck, 2026-12-22). Off until one is built that opens only what the owner picks. */
export const APPRAISER_OFF = "The appraiser's way in is off. The owner can pick items on the Register page and send a report of those.";

export type DeskState = {
  /** Paired phones: see devices.ts. */
  devices?: import("./devices.ts").Device[];
  passcode?: { salt: string; hash: string };
  /** The other ways in, one passcode each: family or executor, appraiser, operator. The owner's is `passcode`. */
  tiers?: Partial<Record<"family" | "appraiser" | "operator", { salt: string; hash: string }>>;
  /** Which other ways in may see the records the owner marked private. Default: none. */
  privateFor?: { family?: boolean; operator?: boolean };
  /** The GitHub side, when the web is there: owner/name (or any git URL) and a token. */
  remote?: { repo: string; token?: string };
};

/** The state directory for a museum: outside its repository, one per museum path. */
export function stateDirFor(museum: string, override?: string): string {
  if (override) return resolve(override);
  const base = process.env.XDG_STATE_HOME ?? join(homedir(), ".local", "state");
  const id = createHash("sha256").update(resolve(museum)).digest("hex").slice(0, 12);
  return join(base, "museumwright", id);
}

export const hashOf = (passcode: string, salt: string) => scryptSync(passcode, salt, 32).toString("hex");

export class Desk {
  readonly dir: string;
  readonly setupCode: string;
  private sessions = new Map<string, { name: string; tier: Tier; key?: Buffer; until: number; last: number; device?: string }>();
  /**
   * Wrong guesses, kept for each client and for the box as a whole. One shared count would let anyone who can reach the box
   * slow the owner's own sign-in by guessing wrong; each client waits for its own misses, and only wrong guesses feel the box-wide backstop.
   */
  private misses = new Map<string, { n: number; last: number }>();
  private recent: number[] = [];
  /** Tests replace this to read the waits without sitting through them. */
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms));
  private missesOf(client: string) {
    const m = this.misses.get(client);
    if (!m) return 0;
    if (Date.now() - m.last > 15 * 60_000) { this.misses.delete(client); return 0; } // forgiven after a quiet quarter hour
    return m.n;
  }
  private miss(client: string) {
    const now = Date.now();
    this.misses.set(client, { n: this.missesOf(client) + 1, last: now });
    this.recent = this.recent.filter((t) => t > now - 60_000);
    this.recent.push(now);
    if (this.misses.size > 1000) for (const [k, v] of this.misses) if (now - v.last > 15 * 60_000) this.misses.delete(k);
  }
  private heat() {
    this.recent = this.recent.filter((t) => t > Date.now() - 60_000);
    return this.recent.length;
  }
  /** A desk left alone this long locks: the session, and the vault key it held, are forgotten. */
  readonly idleMs: number;

  constructor(dir: string, opts: { idleMs?: number } = {}) {
    this.dir = dir;
    this.idleMs = opts.idleMs ?? 15 * 60_000;
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    // Four groups of four, no look-alikes: read off a console, typed on a phone.
    const chars = randomCode(16);
    this.setupCode = [0, 1, 2, 3].map((g) => chars.slice(g * 4, g * 4 + 4)).join("-");
  }

  private get file() {
    return join(this.dir, "desk.json");
  }

  read(): DeskState {
    return existsSync(this.file) ? (JSON.parse(readFileSync(this.file, "utf8")) as DeskState) : {};
  }

  write(state: DeskState) {
    // Whole or not at all: a crash can't leave a half-written passcode file.
    const tmp = `${this.file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 });
    renameSync(tmp, this.file);
  }

  get configured() {
    return !!this.read().passcode;
  }

  /** First run: the setup code from the console, and the passcode to keep. */
  setUp(code: string, passcode: string, name: string, museum?: string): string {
    if (this.configured) throw new DeskError(409, "The desk already has a passcode. Sign in.");
    const typed = code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (typed !== this.setupCode.replace(/-/g, "")) throw new DeskError(403, "That isn't the setup code this server printed when it started.");
    if (passcode.length < 8) throw new DeskError(400, "A passcode needs at least eight characters.");
    const salt = randomBytes(16).toString("hex");
    this.write({ ...this.read(), passcode: { salt, hash: hashOf(passcode, salt) } });
    return this.open(name, "owner", museum && vaultExists(museum) ? this.keyFor(museum, "owner", passcode) : undefined);
  }

  private keyFor(museum: string, tier: Tier, passcode: string): Buffer | undefined {
    try {
      return tier === "owner" ? unlockOwner(museum, passcode) : tier === "family" || tier === "appraiser" ? unlockTier(museum, tier, passcode) : undefined;
    } catch (e) {
      if (e instanceof VaultError) return undefined;
      throw e;
    }
  }

  isOwnerPasscode(passcode: string): boolean {
    const p = this.read().passcode;
    return !!p && timingSafeEqual(Buffer.from(hashOf(passcode, p.salt), "hex"), Buffer.from(p.hash, "hex"));
  }

  /** The tier a passcode opens: the owner's, or one of the other ways in. An appraiser's, set by an earlier version, is a wrong guess like any other. */
  private tierOf(passcode: string): Tier | undefined {
    const st = this.read();
    const match = (h?: { salt: string; hash: string }) => !!h && timingSafeEqual(Buffer.from(hashOf(passcode, h.salt), "hex"), Buffer.from(h.hash, "hex"));
    if (match(st.passcode)) return "owner";
    for (const t of ["family", "operator"] as const) if (match(st.tiers?.[t])) return t;
    return undefined;
  }

  /** Guesses from one client are taken one at a time, in order (overseer gate recheck M3: sixty at once all read "no misses yet"), and no more than five wait. */
  private lanes = new Map<string, { tail: Promise<unknown>; waiting: number }>();
  /** Wrong guesses made while the whole box is under attack answer one at a time, five seconds apart, with a short queue. */
  private hot: { tail: Promise<unknown>; waiting: number } = { tail: Promise.resolve(), waiting: 0 };

  async signIn(passcode: string, name: string, museum?: string, client = ""): Promise<string> {
    if (!this.read().passcode) throw new DeskError(409, "The desk has no passcode yet. Use the setup code.");
    const lane = this.lanes.get(client) ?? { tail: Promise.resolve(), waiting: 0 };
    if (lane.waiting >= 5) throw new DeskError(429, "Too many sign-in attempts at once. Wait a minute.");
    this.lanes.set(client, lane);
    lane.waiting++;
    const run = lane.tail.then(() => this.attempt(passcode, name, museum, client));
    lane.tail = run.catch(() => undefined).finally(() => {
      lane.waiting--;
      if (!lane.waiting && this.lanes.get(client) === lane) this.lanes.delete(client);
    });
    return run;
  }

  private async attempt(passcode: string, name: string, museum: string | undefined, client: string): Promise<string> {
    // Slower after each of this client's own misses, so a passcode can't be guessed at speed from one place.
    const mine = this.missesOf(client);
    if (mine) await this.sleep(Math.min(5000, 250 * 2 ** Math.min(mine, 5)));
    // The backstop (retest finding 3): when the whole box is being guessed at (over 60 wrong guesses a minute), EVERY attempt from another computer takes its turn BEFORE it is checked, one at a time, five seconds apart, and a queue of more than twenty is refused. Checking first and delaying only the answer let 200 addresses each get a guess checked. The owner at this computer is not made to wait; anyone else may, for as long as the guessing lasts.
    if (!/^(127\.|::1$|::ffff:127\.)/.test(client) && this.heat() >= 60) {
      if (this.hot.waiting >= 20) throw new DeskError(429, "Too many sign-in attempts. Wait a minute.");
      this.hot.waiting++;
      const turn = this.hot.tail.then(() => this.sleep(5000));
      this.hot.tail = turn.catch(() => undefined);
      try { await turn; } finally { this.hot.waiting--; }
    }
    const tier = this.tierOf(passcode);
    if (!tier) {
      this.miss(client);
      throw new DeskError(403, "Wrong passcode.");
    }
    this.misses.delete(client);
    return this.open(name, tier, museum && vaultExists(museum) ? this.keyFor(museum, tier, passcode) : undefined);
  }

  /** The key has been changed, so an appraiser's passcode from an earlier version has nothing left to warn about but old copies. */
  forgetAppraiser() {
    const { appraiser, ...tiers } = this.read().tiers ?? {};
    if (appraiser) this.write({ ...this.read(), tiers });
  }

  /** Another tier's passcode, set by the owner; it must differ from every other, or it would open the wrong door. */
  setTierPasscode(tier: "family" | "appraiser" | "operator", passcode: string) {
    if (tier === "appraiser") throw new DeskError(403, APPRAISER_OFF);
    if (passcode.length < 8) throw new DeskError(400, "A passcode needs at least eight characters.");
    if (this.tierOf(passcode)) throw new DeskError(409, "That passcode is already in use. Each way in needs its own.");
    const salt = randomBytes(16).toString("hex");
    const st = this.read();
    this.write({ ...st, tiers: { ...st.tiers, [tier]: { salt, hash: hashOf(passcode, salt) } } });
  }

  /**
   * A new owner passcode, from inside the desk. In three steps, so that a
   * failure at any point leaves one passcode that works and the data intact:
   * the new wrap of the vault key goes in beside the old; the desk takes the
   * new passcode; the old wrap is dropped. The data key itself is unchanged,
   * and the recovery code is untouched. `stopAfter` is for the tests.
   */
  changePasscode(museum: string, current: string, next: string, stopAfter?: 1 | 2): void {
    if (!this.isOwnerPasscode(current)) throw new DeskError(403, "That isn't the current passcode.");
    if (next.length < 8) throw new DeskError(400, "A passcode needs at least eight characters.");
    if (this.tierOf(next)) throw new DeskError(409, "That passcode is already in use. Each way in needs its own.");
    const hasVault = vaultExists(museum);
    let key: Buffer | undefined;
    if (hasVault) {
      try {
        key = unlockOwner(museum, current);
      } catch {
        throw new DeskError(403, "That isn't the current passcode.");
      }
      stageOwner(museum, key, next);
    }
    if (stopAfter === 1) throw new Error("interrupted (test)");
    const salt = randomBytes(16).toString("hex");
    this.write({ ...this.read(), passcode: { salt, hash: hashOf(next, salt) } });
    if (stopAfter === 2) throw new Error("interrupted (test)");
    if (hasVault) promoteOwner(museum);
  }

  /** The recovery code stands in for a lost passcode: a new one is set, and the desk opens as the owner. */
  recover(museum: string, code: string, passcode: string, name: string, setupCode: string, client = ""): string {
    if (passcode.length < 8) throw new DeskError(400, "A passcode needs at least eight characters.");
    if (!this.configured && setupCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, "") !== this.setupCode.replace(/-/g, "")) throw new DeskError(403, "That isn't the setup code this server printed when it started.");
    let key: Buffer;
    try {
      key = unlockRecovery(museum, code);
    } catch {
      this.miss(client);
      throw new DeskError(403, "That recovery code doesn't open this vault.");
    }
    resetOwner(museum, key, passcode);
    const salt = randomBytes(16).toString("hex");
    this.write({ ...this.read(), passcode: { salt, hash: hashOf(passcode, salt) } });
    return this.open(name, "owner", key);
  }

  private open(name: string, tier: Tier = "owner", key?: Buffer): string {
    const who = name.trim();
    if (!who) throw new DeskError(400, "Say who is at the desk: decisions are recorded under that name.");
    const token = randomBytes(32).toString("base64url");
    this.sessions.set(token, { name: who.slice(0, 80), tier, key, until: Date.now() + 12 * 3600_000, last: Date.now() });
    return token;
  }

  /** A paired phone, after its passkey checked out: the owner's tier, but with no vault key until the phone hands it over, and never able to pair, revoke or rotate. */
  openDevice(name: string, deviceId: string): string {
    const token = this.open(name, "owner");
    this.sessions.get(token)!.device = deviceId;
    return token;
  }
  deviceOf(token: string | undefined): string | undefined {
    return this.live(token)?.device;
  }

  private live(token: string | undefined) {
    const s = token ? this.sessions.get(token) : undefined;
    if (!s) return undefined;
    if (s.until < Date.now() || Date.now() - s.last > this.idleMs) {
      this.sessions.delete(token!);
      return undefined;
    }
    s.last = Date.now();
    return s;
  }

  who(token: string | undefined): string | undefined {
    return this.live(token)?.name;
  }
  tier(token: string | undefined): Tier | undefined {
    return this.live(token)?.tier;
  }
  /** The vault key this session holds, if it signed in with a passcode that opens one. Memory only. */
  key(token: string | undefined): Buffer | undefined {
    return this.live(token)?.key;
  }
  /** Is this session still signed in and unlocked? Asked about someone else's session, so it does not count as that session being used. */
  peekKey(token: string | undefined): Buffer | undefined {
    const s = token ? this.sessions.get(token) : undefined;
    if (!s || s.until < Date.now() || Date.now() - s.last > this.idleMs) return undefined;
    return s.key;
  }
  /**
   * The vault key while the box is unlocked: held by a live owner sign-in. For the box's own checks only (the page check judges a hand-written
   * page against the sealed words with it); never sent, and asking doesn't count as that session being used.
   */
  unlockedKey(): Buffer | undefined {
    const now = Date.now();
    for (const s of this.sessions.values()) if (s.tier === "owner" && s.key && s.until >= now && now - s.last <= this.idleMs) return s.key;
    return undefined;
  }
  /** After the vault key changes: every other sign-in held the old key, so each ends and signs in again. */
  dropOthers(token: string | undefined) {
    for (const t of [...this.sessions.keys()]) if (t !== token) this.sessions.delete(t);
  }
  setKey(token: string | undefined, key: Buffer) {
    const s = this.live(token);
    if (s) s.key = key;
  }

  signOut(token: string | undefined) {
    if (token) this.sessions.delete(token);
  }
}

/** A refusal the desk shows as it is: a status and a sentence. */
export class DeskError extends Error {
  status: number;
  /** More for the desk's page to act on (never private words): the notes gate's `noteGate`, say. */
  extra?: Record<string, unknown>;
  constructor(status: number, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}
