/**
 * The first stage of reading a photograph's words, and it uses no AI: a
 * deterministic structural filter that says which printed tokens are not
 * words at all (glare, scan noise, "XXXX", "AEIOU"). Whatever the engine read
 * passes through it before anything is matched against a keyword library or
 * shown to a model, so noise is never proposed from and never cited.
 *
 * NOTE ON ORIGIN. The owner supplied a version of this module; it was not in
 * the repository when this was written, so this is rebuilt from the described
 * behaviour (same names, same verdicts on the tokens the designer tested). Diff
 * it against the original before relying on any edge case.
 *
 * What is decided, deliberately:
 *  - Vowels are A E I O U and also W and Y (RHYTHM, CWM, SYLPH are words).
 *  - H is a consonant for "is this all consonants?" but is NEUTRAL in a run of
 *    consonants: it neither extends nor breaks one (it is the second letter of
 *    CH SH TH GH PH WH, so STRENGTH and SCHMIDT must not be penalised for it).
 *  - A token the collection or pack already knows (a grade like NM-MT, a kept
 *    term, a locked code) bypasses every verdict: the library is the allowlist.
 *  - Repeated digits (111, 000) are card numbers, not a trap, unless long
 *    (five or more) and unknown.
 *  - `severity` is an ordinal (how many structural reasons fired, 0..1), NOT a
 *    probability. Nothing downstream may treat it as a confidence.
 */

export type NullReason = "symbol-noise" | "repetition-trap" | "pure-vowel" | "pure-consonant" | "solute-lock";
export type TokenVerdict = { token: string; valid: boolean; reasons: NullReason[]; severity: number; bypassed?: "allowlist" | "locked" };
export type NullContext = {
  /** True for a token the pack or the collection's library knows by name (compared upper-case, letters and digits only). */
  allow?: (normalized: string) => boolean;
  /** The year the "current year" rules use (tests pin it). */
  year?: number;
};

const VOWELS = new Set("AEIOUWY");
/** Letters that make a consonant run: every consonant except H, which is neutral. */
const isRunConsonant = (c: string) => /[A-Z]/.test(c) && !VOWELS.has(c) && c !== "H";

/** Letters and digits only, upper-case: the form a token is compared in. */
export const normalizeToken = (t: string) => t.toUpperCase().replace(/[^A-Z0-9]/g, "");

/** Locked grading and condition codes that are structurally "all consonants" yet real. Every pack may meet them. */
const LOCKED = new Set(["NM", "NMMT", "MT", "NMMINT", "EXMT", "EXNM", "VGEX", "GD", "VG", "FR", "PR", "PSA", "BGS", "SGC", "CGC", "CSG", "BVG", "RC", "TCG"]);

/** A grading or condition code that is real whatever the collection says. */
export const isLocked = (norm: string) => LOCKED.has(norm);

export function detectNullState(token: string, ctx: NullContext = {}): TokenVerdict {
  const norm = normalizeToken(token);
  const reasons: NullReason[] = [];
  const done = (extra: Partial<TokenVerdict> = {}): TokenVerdict => ({ token, valid: reasons.length === 0, reasons, severity: Math.min(1, reasons.length * 0.4), ...extra });
  if (LOCKED.has(norm)) return done({ bypassed: "locked" });
  if (ctx.allow?.(norm)) return done({ bypassed: "allowlist" });
  const visible = token.replace(/\s/g, "");
  if (!visible) return { token, valid: false, reasons: ["symbol-noise"], severity: 0.4 };
  const symbols = (visible.match(/[^A-Za-z0-9]/g) ?? []).length;
  if (!norm || symbols / visible.length > 0.5) reasons.push("symbol-noise");
  if (norm) {
    const digits = /^[0-9]+$/.test(norm);
    // 111 and 000 are card numbers; five of one digit is noise. In words, four of one letter in a row is noise.
    if (digits ? norm.length >= 5 && /^(.)\1+$/.test(norm) : /(.)\1{3,}/.test(norm)) reasons.push("repetition-trap");
    const letters = norm.replace(/[0-9]/g, "");
    if (letters.length >= 3 && letters === norm) {
      if ([...letters].every((c) => VOWELS.has(c))) reasons.push("pure-vowel");
      else if (letters.length >= 4 && [...letters].every((c) => !VOWELS.has(c))) reasons.push("pure-consonant");
    }
    // Solute lock: five consonants in a row with no vowel between them (H neutral) is not English.
    let run = 0;
    for (const c of letters) {
      if (c === "H") continue;
      run = isRunConsonant(c) ? run + 1 : 0;
      if (run >= 5) {
        if (!reasons.includes("solute-lock") && !reasons.includes("pure-consonant")) reasons.push("solute-lock");
        break;
      }
    }
  }
  return done();
}

/** Whitespace-split tokens of a span, hyphenated terms kept whole (NM-MT). */
export const tokensOf = (text: string) => text.split(/\s+/).filter(Boolean);

export type FilteredSpan = {
  /** The span with its null tokens removed: the only text anything is proposed from. */
  text: string;
  /** What was removed, by verdict: tokens never leave this process (they can be private), only the reasons are logged. */
  nullTokens: TokenVerdict[];
  /** The span as the engine gave it, kept so a person can see what was dropped. */
  original: string;
};
export type FilterResult = { kept: FilteredSpan[]; dropped: { original: string; reasons: NullReason[] }[]; byReason: Record<string, number> };

/** Keeps spans with at least one valid token, and strips the null tokens out of the ones it keeps (marked, never proposed from). */
export function filterOcrSpans(spans: string[], ctx: NullContext = {}): FilterResult {
  const kept: FilteredSpan[] = [];
  const dropped: FilterResult["dropped"] = [];
  const byReason: Record<string, number> = {};
  const bump = (r: string) => (byReason[r] = (byReason[r] ?? 0) + 1);
  for (const original of spans) {
    const verdicts = tokensOf(original).map((t) => detectNullState(t, ctx));
    const good = verdicts.filter((v) => v.valid);
    const bad = verdicts.filter((v) => !v.valid);
    for (const v of bad) for (const r of new Set(v.reasons)) bump(r);
    if (!good.length) {
      dropped.push({ original, reasons: [...new Set(bad.flatMap((v) => v.reasons))] });
      bump("span-dropped");
      continue;
    }
    kept.push({ text: good.map((v) => v.token).join(" "), nullTokens: bad, original });
  }
  return { kept, dropped, byReason };
}

const GRADERS = ["PSA", "BGS", "SGC", "CGC", "CSG", "BVG"] as const;
export type LockedSignal = { kind: "grader" | "year"; value: string; grade?: string };

/** Graders and years are read by pattern, not by a model: they are locked signals a proposal can rely on. */
export function extractLockedSignals(text: string, ctx: NullContext = {}): LockedSignal[] {
  const out: LockedSignal[] = [];
  const maxYear = (ctx.year ?? new Date().getFullYear()) + 1;
  for (const m of text.matchAll(new RegExp(`\\b(${GRADERS.join("|")})\\b[\\s:#-]*(10|[1-9](?:\\.5)?)?`, "gi"))) out.push({ kind: "grader", value: m[1].toUpperCase(), ...(m[2] ? { grade: m[2] } : {}) });
  for (const m of text.matchAll(/\b(1[5-9]\d{2}|2\d{3})\b/g)) if (Number(m[1]) <= maxYear) out.push({ kind: "year", value: m[1] });
  return out;
}
