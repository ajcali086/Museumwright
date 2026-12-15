/**
 * Token seam splitting: OCR often glues what the printed card keeps apart
 * (1986FLEER, PSA10, GEMMT10, NO.311). This finds the seams, with no AI, and
 * returns the same text with spaces put in, so locked-signal extraction and
 * the keyword library see words instead of one long token.
 *
 * It only ever INSERTS spaces. The original text is never changed (the sealed
 * words keep the glued token exactly), and every piece is a substring of the
 * original, so a proposal made from a piece can still cite the verbatim span
 * (the quote is the glued original token, which contains the piece).
 *
 * Seams, in order of how sure they are:
 *  1. letters↔digits: PSA|10, 1986|FLEER (a year, or a word the vocabulary knows, on one side)
 *  2. symbol↔letter/digit: NO.|311, #|311, FLEER/1986
 *  3. a run of letters made only of known terms: GEM|MT, TOPPS|CHROME (the cuts fall where
 *     consonant clusters meet, because only whole known terms may be cut out)
 * A token the vocabulary already knows is never split (NM-MT, TOPPS).
 */
import { isLocked, normalizeToken } from "./nullState.ts";

export type Seam = { original: string; parts: string[]; kind: "digit-letter" | "symbol" | "known-terms" };
export type SeamResult = { text: string; seams: Seam[] };

const ORDINAL = /^\d+(ST|ND|RD|TH)$/i;
const MAX_TOKEN = 40;

/** Cheapest segmentation of an upper-case letter run into known terms of two or more letters; null if it can't be covered. */
function segment(run: string, known: (n: string) => boolean): string[] | null {
  const n = run.length;
  const best: (string[] | null)[] = Array(n + 1).fill(null);
  best[0] = [];
  for (let i = 0; i < n; i++) {
    if (!best[i]) continue;
    for (let j = i + 2; j <= Math.min(n, i + 14); j++) {
      const piece = run.slice(i, j);
      if (!known(piece)) continue;
      const cand = [...best[i]!, piece];
      if (!best[j] || cand.length < best[j]!.length) best[j] = cand;
    }
  }
  return best[n] && best[n]!.length >= 2 ? best[n] : null;
}

export function splitToken(token: string, knownTerm: (norm: string) => boolean, year = new Date().getFullYear()): Seam | null {
  const known = (n: string) => knownTerm(n) || isLocked(n);
  if (token.length < 4 || token.length > MAX_TOKEN) return null;
  const core = token.match(/^([^A-Za-z0-9]*)(.*?)([^A-Za-z0-9]*)$/)!;
  const [, lead, body, tail] = core;
  if (!body || known(normalizeToken(body)) || ORDINAL.test(body)) return null;
  // Runs of letters, of numbers (9.5 is one), and of symbols.
  const chunks = body.match(/[A-Za-z]+|\d+(?:\.\d+)?|[^A-Za-z0-9]+/g) ?? [];
  if (chunks.length < 1) return null;
  const isL = (c: string) => /^[A-Za-z]+$/.test(c);
  const isD = (c: string) => /^\d/.test(c);
  const isS = (c: string) => !isL(c) && !isD(c);
  const SPLITTING = /^[./:#_|\\]+$/;
  let kind: Seam["kind"] | null = null;
  // Break a lone letter run into the known terms that make it up (GEMMT → GEM MT), if it can be covered exactly.
  const expanded: string[] = [];
  const cutAfter = new Set<number>(); // seam after expanded[i]
  for (const c of chunks) {
    if (isL(c) && c.length >= 4 && !known(normalizeToken(c))) {
      const seg = segment(c.toUpperCase(), known);
      if (seg) {
        let at = 0;
        seg.forEach((p, i) => {
          expanded.push(c.slice(at, (at += p.length)));
          if (i < seg.length - 1) cutAfter.add(expanded.length - 1);
        });
        kind ??= "known-terms";
        continue;
      }
    }
    expanded.push(c);
  }
  for (let i = 0; i < expanded.length - 1; i++) {
    const x = expanded[i];
    const y = expanded[i + 1];
    const inWord = (k: number) => k > 0 && k < expanded.length - 1 && isD(expanded[k]) && expanded[k].length === 1 && isL(expanded[k - 1]) && isL(expanded[k + 1]);
    if (inWord(i) || inWord(i + 1)) continue; // B0WMAN: one digit inside a word is a misread letter (typo recovery's), not a seam
    if ((isL(x) && isD(y)) || (isD(x) && isL(y))) {
      const letters = isL(x) ? x : y;
      const digits = isD(x) ? x : y;
      const yearLike = /^\d{4}$/.test(digits) && Number(digits) >= 1500 && Number(digits) <= year + 1;
      const small = /^\d{1,3}(\.\d)?$/.test(digits);
      const wordKnown = known(normalizeToken(letters)) || (letters.length >= 3 && isD(x));
      if ((yearLike || small) && (wordKnown || (isL(x) && letters.length >= 2 && known(normalizeToken(letters))))) {
        if (!ORDINAL.test(x + y) && !(letters.length === 1)) {
          cutAfter.add(i);
          kind ??= "digit-letter";
        }
      }
    } else if (isS(y) && SPLITTING.test(y) && isL(x) && i + 2 < expanded.length) {
      cutAfter.add(i + 1); // NO.|311: the symbol stays with the word before it
      kind ??= "symbol";
    } else if (isS(x) && SPLITTING.test(x) && i > 0 && cutAfter.has(i) === false && isL(expanded[i - 1]) && i + 1 < expanded.length) {
      // (handled by the branch above when the symbol follows a word)
    } else if (isL(x) && y === "#" && i + 2 < expanded.length) {
      cutAfter.add(i);
      kind ??= "symbol";
    }
  }
  if (!kind || !cutAfter.size) return null;
  const parts: string[] = [];
  let cur = "";
  expanded.forEach((c, i) => {
    cur += c;
    if (cutAfter.has(i)) (parts.push(cur), (cur = ""));
  });
  if (cur) parts.push(cur);
  if (parts.length < 2 || parts.join("") !== body) return null;
  return { original: token, parts: [lead + parts[0], ...parts.slice(1, -1), parts.at(-1)! + tail].filter(Boolean), kind };
}

/** The text with spaces at its seams, and what was split. Same length of meaning: only whitespace is added. */
export function splitSeams(text: string, known: (norm: string) => boolean, year?: number): SeamResult {
  const seams: Seam[] = [];
  const out = text.replace(/\S+/g, (tok) => {
    const s = splitToken(tok, known, year);
    if (!s) return tok;
    seams.push(s);
    return s.parts.join(" ");
  });
  return { text: out, seams };
}
