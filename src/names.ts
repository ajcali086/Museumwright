/**
 * Names without a model: the proper names a passage states, found by the
 * shapes names have (two or three capitalised words, a title before a
 * surname, "the X family", a place after "in"/"at"/"from", an organisation
 * ending in Church, School, Company…) and by the museum's own entities.
 *
 * A name is only ever a proposal: it must stand in its passage exactly as
 * spelled (the same span rule as the model's), it is never an entity until
 * the curator keeps it, and one the museum already has is not proposed again.
 * Same words in, same names out.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Name } from "./propose.ts";

const CAP = String.raw`[A-Z][a-z]+(?:['’-][A-Za-z]+)*`;
const INITIAL = String.raw`[A-Z]\.`;
const PARTICLE = String.raw`(?:de|del|della|di|da|van|von|la|le|St\.)`;
const WORD = `(?:${CAP}|${INITIAL}|"${CAP}")`;

/** Words that open sentences and months and days: never the start of a name by themselves. */
const STOP = new Set(
  "The A An And But Or So If When While After Before During Since Until Because Although Though Then There Here This That These Those It Its He She They We You I His Her Their Our My Your In On At To From With Without By For Of As Is Was Were Are Be Been Has Have Had Do Did Does Not No Yes One Two Three Some Many Most All Every Each Both Also Still Even Only Just Now Today Yesterday Tomorrow Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June July August September October November December Christmas Easter Thanksgiving Photos Photo Photographs Photograph Pictures Picture Home Contact About Menu Share Click Read More See View Next Previous".split(" "),
);
const ORG = /\b(?:Church|School|College|University|Hospital|Company|Corporation|Club|Society|Association|Navy|Army|Bank|Library|Museum|Department|Standard|Times|Herald|Gazette|Tribune|Union|Lodge|Salon|Shop|Store|Cannery|Refinery)\b/;
const TITLE = new Set(["Mr.", "Mrs.", "Ms.", "Dr.", "Fr.", "Rev.", "Sgt.", "Capt.", "Aunt", "Uncle", "Grandma", "Grandpa", "Nana", "Papa", "Mama"]);

const clean = (s: string) => s.replace(/[\s,;:.]+$/, "").replace(/^\s+/, "");
const words = (s: string) => s.split(/\s+/).filter(Boolean);

/** Names the museum already has: label and aliases, as a lower-case set. */
export function knownNames(dir: string): Set<string> {
  const folder = join(dir, "src/model/entities");
  const out = new Set<string>();
  if (!existsSync(folder)) return out;
  for (const f of readdirSync(folder).filter((x) => x.endsWith(".json"))) {
    try {
      const e = JSON.parse(readFileSync(join(folder, f), "utf8")) as { label?: string; aliases?: { name: string }[] };
      for (const n of [e.label, ...(e.aliases ?? []).map((a) => a.name)]) if (n) out.add(n.toLowerCase());
    } catch {
      /* the check reports a record that doesn't parse */
    }
  }
  return out;
}

/** The names in one passage, each exactly as it stands there. */
export function localNames(text: string, have: Set<string> = new Set()): Name[] {
  const found = new Map<string, Name["kind"]>();
  const add = (raw: string, kind: Name["kind"]) => {
    let name = clean(raw);
    // A leading sentence-opener ("The Watts Towers", "In Martinez") is not part of the name.
    let ws = words(name);
    while (ws.length && STOP.has(ws[0].replace(/[.,]$/, ""))) ws = ws.slice(1);
    name = ws.join(" ");
    if (!name || name.length < 3 || have.has(name.toLowerCase())) return;
    if (ws.every((w) => STOP.has(w))) return;
    if (!text.includes(name)) return;
    if (!found.has(name)) found.set(name, kind);
  };

  const seq = new RegExp(`(?:${WORD})(?:\\s+(?:${PARTICLE}\\s+)?(?:${WORD}))+`, "g");
  for (const m of text.matchAll(seq)) {
    const s = m[0];
    if (ORG.test(s)) add(s, "organization");
    else add(s, "person");
  }
  // "Mrs. Sullivan", "Aunt Rose": a title or kin word, then a capitalised word.
  for (const m of text.matchAll(new RegExp(String.raw`\b(Mr\.|Mrs\.|Ms\.|Dr\.|Fr\.|Rev\.|Sgt\.|Capt\.|Aunt|Uncle|Grandma|Grandpa|Nana|Papa|Mama)\s+(${CAP})`, "g"))) if (TITLE.has(m[1])) add(`${m[1]} ${m[2]}`, "person");
  // "the Calicura family"
  for (const m of text.matchAll(new RegExp(String.raw`\b(${CAP})\s+family\b`, "g"))) add(`${m[1]} family`, "family");
  // Places: after in / at / from / near / to, one to three capitalised words, optionally ", State".
  for (const m of text.matchAll(new RegExp(String.raw`\b(?:in|at|from|near|to|of)\s+(${CAP}(?:\s+${CAP}){0,2}(?:,\s+${CAP})?)`, "g"))) add(m[1], "place");
  return [...found].map(([name, kind]) => ({ name, kind }));
}
