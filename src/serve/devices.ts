/**
 * Paired phones. The owner opens a short pairing window (one code, five
 * minutes, one use) on the desk; the phone claims it by typing or following
 * the address. A paired device is a named record in the desk's state, not in
 * the museum; revoking it removes the record and changes the vault key, so
 * nothing the phone held opens anything.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";
import { randomCode } from "../codes.ts";

/** Six digits, typed from a screen when the picture cannot be scanned. Three wrong tries close the window, and it works once, for five minutes. */
const DIGITS = "0123456789";

export type Device = { id: string; name: string; created: string; last?: string; cred?: { id: string; pub: string; counter: number } };

export const WINDOW_MS = 5 * 60_000;

export class Pairing {
  private open?: { code: string; until: number; opener: string; token: string; tries: number };
  private now: () => number;
  /** Codes that are over, so the refusal can say why: "used" or "expired". Bounded, in memory only, and a restart closes the window anyway. */
  private past = new Map<string, "used" | "expired">();
  private counts = { tried: 0, claimed: 0, refused: 0, closedByTries: 0 };
  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** One window at a time: opening another closes the first. The code is shown to the owner and never stored. */
  start(opener: string, token: string, ms = WINDOW_MS) {
    this.retire();
    const code = randomCode(6, DIGITS);
    this.open = { code, until: this.now() + ms, opener, token, tries: 0 };
    return { code: `${code.slice(0, 3)}-${code.slice(3)}`, expires: new Date(this.open.until).toISOString() };
  }
  stop() {
    this.open = undefined;
  }
  private norm = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  private remember(code: string, why: "used" | "expired") {
    this.past.set(code, why);
    if (this.past.size > 20) this.past.delete(this.past.keys().next().value as string);
  }
  /** An open window that ran out of time is remembered as expired. */
  private retire() {
    if (this.open && this.open.until <= this.now()) {
      this.remember(this.open.code, "expired");
      this.open = undefined;
    }
  }
  /** Why a code was refused, in the designer's plain words. A code this box never gave out cannot be told from a typo. */
  refusal(code: string): string {
    this.retire();
    const why = this.past.get(this.norm(code));
    const base = why === "expired" ? "This code has expired." : why === "used" ? "This code has already been used." : "This code belongs to another box, or was typed wrong.";
    return `${base} Ask for a new code on the laptop.`;
  }
  /** Attempts since the program started: numbers only, no codes. */
  stats() {
    return { ...this.counts };
  }
  /** The window belongs to the session that opened it: when that session ends, so does the window. */
  stopFor(token: string | undefined) {
    if (this.open && this.open.token === token) this.open = undefined;
  }
  get isOpen() {
    return !!this.open && this.open.until > this.now();
  }
  /** Spend the window: right code, in time, once. Three wrong tries close it. */
  claim(code: string): { opener: string; token: string } | undefined {
    this.retire();
    const w = this.open;
    this.counts.tried++;
    if (!w) {
      this.counts.refused++;
      return undefined;
    }
    const want = Buffer.from(w.code);
    const got = Buffer.from(code.toUpperCase().replace(/[^A-Z0-9]/g, "")); // exactly as long as the code: a longer entry is not "close enough"
    if (got.length === want.length && timingSafeEqual(got, want)) {
      this.open = undefined;
      this.remember(w.code, "used");
      this.counts.claimed++;
      return { opener: w.opener, token: w.token };
    }
    this.counts.refused++;
    if (++w.tries >= 3) {
      this.open = undefined;
      this.counts.closedByTries++;
    }
    return undefined;
  }
}

export const newDeviceId = () => `d-${randomBytes(4).toString("hex")}`;

/**
 * A sliding-window ration: each client gets `perClient` in the window, and the
 * whole box `ceiling`, so one chatty client can't use up everyone's share and
 * many clients together still can't flood the box. A refused request counts
 * against neither.
 */
export class Ration {
  private each = new Map<string, number[]>();
  private all: number[] = [];
  private perClient: number;
  private ceiling: number;
  private windowMs: number;
  private now: () => number;
  constructor(perClient: number, ceiling: number, windowMs = 60_000, now: () => number = Date.now) {
    this.perClient = perClient;
    this.ceiling = ceiling;
    this.windowMs = windowMs;
    this.now = now;
  }
  take(client: string): boolean {
    const t = this.now();
    while (this.all.length && this.all[0] <= t - this.windowMs) this.all.shift();
    for (const [k, v] of this.each) {
      while (v.length && v[0] <= t - this.windowMs) v.shift();
      if (!v.length) this.each.delete(k); // bounded: only clients active in the window are kept
    }
    const mine = this.each.get(client) ?? [];
    if (mine.length >= this.perClient || this.all.length >= this.ceiling) return false;
    mine.push(t);
    this.each.set(client, mine);
    this.all.push(t);
    return true;
  }
}
