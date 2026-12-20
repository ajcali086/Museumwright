/**
 * What the visitor view would show that nobody has decided on.
 *
 * A record with no `visibility` is public, and a record can be public while
 * still `unverified`. Photographed family papers arrive that way: children,
 * a will, a dog tag, an address, a plate. The 0.1.16 retest found 158 such
 * records on the visitor view with no warning anywhere.
 *
 * The rule here: a record is UNDECIDED when it has no visibility of its own
 * AND (it is not verified OR the words look sensitive). The owner decides by
 * setting visibility: `private` keeps it off, `public` / `public-no-value`
 * says "yes, I looked". Nothing is decided for them, and the sensitive-word
 * list only ever proposes ("may be sensitive"); it is a net, not a verdict.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

export type Exposed = { id: string; title: string; status: string; why: string[] };
export type Exposure = { publicNow: number; undecided: Exposed[]; unverified: number; sensitive: number };

const KINDS: [string, RegExp][] = [
  ["a child or minor", /\b(child|children|minor|minors|baby|infant|toddler|kid|kids|son|daughter|grandchild|grandchildren|grandson|granddaughter|niece|nephew|born\s+(?:in\s+)?(?:19[89]\d|20\d\d))\b/i],
  ["a will or estate paper", /\b(last will|will and testament|testament|bequea?th\w*|probate|executor|executrix|estate of)\b|\bhis will\b|\bher will\b|\bthe will\b/i],
  ["a dog tag or service number", /\bdog[\s-]?tags?\b|\bservice (?:number|no\.?)\b|\bserial number\b/i],
  ["an address", /\b\d{1,6}\s+(?:[A-Z][\w.'-]*\s+){1,3}(?:street|st|avenue|ave|road|rd|drive|dr|lane|ln|blvd|boulevard|court|ct|way|place|pl|terrace|ter)\b\.?|\b(?:home|mailing|street|residence|residential)\s+address\b|\bP\.?O\.? box\s+\d+/i],
  ["a licence plate", /\b(?:licen[cs]e|number|vehicle|car)\s+plates?\b|\bplate\s+(?:number|no\.?|#)/i],
  ["an ID or account number", /\b\d{3}-\d{2}-\d{4}\b|\bsocial security\b|\bpassport\b|\bdriver'?s licen[cs]e\b/i],
  ["a phone number or email", /\b\(?\d{3}\)?[\s.-]\d{3}[\s.-]\d{4}\b|[\w.+-]+@[\w-]+\.[\w.-]+/],
];

/** The kinds of sensitive thing these words may hold. Proposes only. */
export function sensitiveKinds(text: string): string[] {
  return KINDS.filter(([, re]) => re.test(text)).map(([k]) => k);
}

const words = (r: Record<string, unknown>): string => {
  const { id: _i, media: _m, source: _s, private: _p, visibility: _v, ...rest } = r;
  return JSON.stringify(rest);
};

export function exposure(dir: string): Exposure {
  const folder = join(dir, "src/model/records");
  const out: Exposure = { publicNow: 0, undecided: [], unverified: 0, sensitive: 0 };
  if (!existsSync(folder)) return out;
  for (const f of readdirSync(folder).filter((x) => x.endsWith(".json")).sort()) {
    let r: Record<string, unknown>;
    try { r = JSON.parse(readFileSync(join(folder, f), "utf8")); } catch { continue; }
    if (r.visibility === "private") continue;
    out.publicNow++;
    if (r.visibility === "public" || r.visibility === "public-no-value") continue; // the owner has said so
    const status = typeof r.status === "string" ? r.status : "unverified";
    const why = sensitiveKinds(words(r));
    const unverified = status !== "verified";
    if (!unverified && !why.length) continue;
    if (unverified) out.unverified++;
    if (why.length) out.sensitive++;
    const title = String(r.title ?? r.caption ?? r.id).slice(0, 140);
    out.undecided.push({ id: String(r.id), title, status, why });
  }
  return out;
}

export const describeExposure = (e: Exposure) =>
  `${e.undecided.length} record${e.undecided.length === 1 ? "" : "s"} nobody has decided on` +
  ` (${e.unverified} unverified${e.sensitive ? `, ${e.sensitive} that may be sensitive` : ""})`;
