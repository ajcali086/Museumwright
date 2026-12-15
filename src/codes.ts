import { randomBytes } from "node:crypto";

/** No look-alikes (no 0/O, 1/I/L): read off a console, typed on a phone. 31 characters. */
export const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

/**
 * n characters of the alphabet, each equally likely. A byte is 0..255, which 31
 * does not divide, so `byte % 31` would make the first 8 characters likelier
 * than the rest; bytes at or above 248 (the largest multiple of 31 that fits)
 * are thrown away and another is drawn. `source` is for tests only.
 */
export function randomCode(n: number, alphabet: string = CODE_ALPHABET, source: (k: number) => Uint8Array = randomBytes): string {
  const limit = 256 - (256 % alphabet.length);
  let out = "";
  while (out.length < n) {
    for (const b of source(Math.max(8, n - out.length))) {
      if (b >= limit) continue;
      out += alphabet[b % alphabet.length];
      if (out.length === n) break;
    }
  }
  return out;
}
