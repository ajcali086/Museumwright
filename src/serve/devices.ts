/**
 * Paired phones. The owner opens a short pairing window (one code, five
 * minutes, one use) on the desk; the phone claims it by typing or following
 * the address. A paired device is a named record in the desk's state, not in
 * the museum; revoking it removes the record and changes the vault key, so
 * nothing the phone held opens anything.
 */
import { randomBytes, timingSafeEqual } from "node:crypto";

export type Device = { id: string; name: string; created: string; last?: string; cred?: { id: string; pub: string; counter: number } };

const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const WINDOW_MS = 5 * 60_000;

export class Pairing {
  private open?: { code: string; until: number; opener: string; token: string; tries: number };
  private now: () => number;
  constructor(now: () => number = Date.now) {
    this.now = now;
  }

  /** One window at a time: opening another closes the first. The code is shown to the owner and never stored. */
  start(opener: string, token: string, ms = WINDOW_MS) {
    const bytes = randomBytes(8);
    const code = Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join("");
    this.open = { code, until: this.now() + ms, opener, token, tries: 0 };
    return { code: `${code.slice(0, 4)}-${code.slice(4)}`, expires: new Date(this.open.until).toISOString() };
  }
  stop() {
    this.open = undefined;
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
    const w = this.open;
    if (!w || w.until <= this.now()) return undefined;
    const want = Buffer.from(w.code);
    const got = Buffer.from(code.toUpperCase().replace(/[^A-Z0-9]/g, "").padEnd(w.code.length, "-").slice(0, w.code.length));
    if (got.length === want.length && timingSafeEqual(got, want)) {
      this.open = undefined;
      return { opener: w.opener, token: w.token };
    }
    if (++w.tries >= 3) this.open = undefined;
    return undefined;
  }
}

export const newDeviceId = () => `d-${randomBytes(4).toString("hex")}`;
