// This file is copied byte for byte to structure/scripts/lib/when.ts (a museum cannot import from the program); a test keeps them identical.
/**
 * The time layer's date reader (docs/both-stand-v2-spec.md, step 5).
 *
 * Accepts: a year ("1890"), a year and month ("1890-05", "May 1890"), a full
 * date ("1890-05-14", "14 May 1890", "May 14, 1890"), a range ("1890-1895",
 * "1890 to 1895", "May 1890 - June 1891") and an "about" prefix ("about",
 * "circa", "c.", "ca."), alone or before any of those.
 *
 * Rules (the designer's, 2026-12-17):
 *  - What the owner typed is kept EXACTLY as written; this file never returns
 *    a rewritten form to store. Only `text` (the input, untouched) is stored.
 *  - Sorting uses the earliest defensible point: the first day of the earliest
 *    period named. "about" adds no margin and invents nothing.
 *  - Display shows the owner's words; the reading below is for sorting only.
 *  - Anything not on the list is refused plainly, never guessed at.
 */
export type When = { ok: true; text: string; kind: "year" | "month" | "day" | "range"; about: boolean; earliest: string; latest: string } | { ok: false; why: string };

const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const monthNo = (s: string): number => {
  const l = s.toLowerCase().replace(/\.$/, "");
  const i = MONTHS.findIndex((m) => m === l || (l.length >= 3 && m.startsWith(l) && (l.length === 3 || l === "sept")));
  return i + 1;
};
const pad = (n: number, w = 2) => String(n).padStart(w, "0");
const dim = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

type Point = { from: string; to: string; kind: "year" | "month" | "day" };

function point(s: string): Point | null {
  const t = s.trim().replace(/\s+/g, " ").replace(/,/g, "");
  let m: RegExpMatchArray | null;
  if ((m = /^(\d{4})$/.exec(t))) return { from: `${m[1]}-01-01`, to: `${m[1]}-12-31`, kind: "year" };
  if ((m = /^(\d{4})-(\d{2})$/.exec(t))) return month(+m[1], +m[2]);
  if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(t))) return day(+m[1], +m[2], +m[3]);
  if ((m = /^([A-Za-z.]+) (\d{4})$/.exec(t)) && monthNo(m[1])) return month(+m[2], monthNo(m[1]));
  if ((m = /^(\d{1,2}) ([A-Za-z.]+) (\d{4})$/.exec(t)) && monthNo(m[2])) return day(+m[3], monthNo(m[2]), +m[1]);
  if ((m = /^([A-Za-z.]+) (\d{1,2}) (\d{4})$/.exec(t)) && monthNo(m[1])) return day(+m[3], monthNo(m[1]), +m[2]);
  return null;
}
function month(y: number, mo: number): Point | null {
  if (y < 1 || mo < 1 || mo > 12) return null;
  return { from: `${pad(y, 4)}-${pad(mo)}-01`, to: `${pad(y, 4)}-${pad(mo)}-${pad(dim(y, mo))}`, kind: "month" };
}
function day(y: number, mo: number, d: number): Point | null {
  if (y < 1 || mo < 1 || mo > 12 || d < 1 || d > dim(y, mo)) return null;
  const s = `${pad(y, 4)}-${pad(mo)}-${pad(d)}`;
  return { from: s, to: s, kind: "day" };
}

const ABOUT = /^(about|abt\.?|circa|ca\.?|c\.)\s*/i;
const REFUSAL = "That date isn't in a form Museumwright reads. Use a year (1890), a year and month (1890-05 or May 1890), a full date (1890-05-14 or 14 May 1890), a range (1890-1895 or 1890 to 1895), or put \"about\" in front of any of them.";

/** Read a date as written. `text` in the result is the input, unchanged. */
export function readWhen(text: string): When {
  const raw = String(text ?? "");
  let body = raw.trim();
  if (!body) return { ok: false, why: "Write a date, or leave it empty." };
  const about = ABOUT.test(body);
  if (about) body = body.replace(ABOUT, "");
  const single = point(body);
  if (single) return { ok: true, text: raw, kind: single.kind, about, earliest: single.from, latest: single.to };
  const parts = body.split(/\s+(?:to|-|–|—)\s+|\s*(?:–|—)\s*|(?<=\d{4})-(?=\d{4}$)/i).map((x) => x.trim()).filter(Boolean);
  if (parts.length === 2) {
    const a = point(parts[0]);
    const b = point(parts[1]);
    if (a && b) {
      if (b.to < a.from) return { ok: false, why: "That range ends before it starts." };
      return { ok: true, text: raw, kind: "range", about, earliest: a.from, latest: b.to };
    }
  }
  return { ok: false, why: REFUSAL };
}

/** The earliest defensible point, for sorting. A date that can't be read sorts last. */
export const earliestOf = (text: string | undefined): string => {
  if (!text) return "9999-99-99";
  const r = readWhen(text);
  return r.ok ? r.earliest : "9999-99-99";
};
