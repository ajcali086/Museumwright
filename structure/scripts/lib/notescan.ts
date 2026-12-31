// This file is copied byte for byte to structure/scripts/lib/notescan.ts (a museum cannot import from the program); a test keeps them identical.
/**
 * The notes S1 gate (Shuck's ruling, 2026-12-21 16:31 PT; Andrew's build word, 15:51 PT; Andrew's scope ruling, 17:23 PT): free text the
 * owner wrote, on a record (its notes), a question (its fields), an evidence link (its note) or a Both Stand entry (its history notes), must
 * not carry what is kept private. A note that mentions a hidden or sealed record keeps its record off the published site (and keeps the note
 * from phones and family) until the owner edits it, or explicitly publishes anyway, which is logged.
 *
 * The overlap rule, as ruled (tighten on evidence only; report false positives, never loosen). Case, punctuation and spacing are ignored.
 * A note overlaps when it contains:
 *   - a hidden or sealed title of two or more words, or of one distinctive word: not one of about 200 common English words, and four or
 *     more letters, or with a capital or a digit (Andrew, 2026-12-21); or
 *   - any run of 8 or more words, or 40 or more characters, from a hidden or sealed record's text.
 *
 * A private value (a serial or certificate number, a place, a sum; Andrew, 2026-12-26) counts as a title: said once, it is given away. One
 * with a digit in it is met however it is spaced or punctuated (ZR-4418, ZR 4418, ZR4418; A-12, A12; 12,000), short ones too.
 *
 * The refusal never names or quotes the hidden record, its title or the matched text: `overlaps` answers yes or no and nothing else.
 */
import { inflateSync } from "node:zlib";
export const NOTE_REFUSAL = "This note mentions something kept private, or a record that isn't shown, so this record can't be published yet. Edit the note, or keep this record private.";
/** The same for a record's own words: its title, caption, alt text, credit, public details or passages. */
export const WORDS_REFUSAL = "This record's title, text or public details mention something kept private, or a record that isn't shown, so it can't be published yet. Edit them, or keep this record private.";
/** The same for the other rows a visitor reads: what each is called, and what of it is meant. */
const WORDS_OF: Record<Exclude<Gated, "record">, [string, string]> = {
  question: ["This question's details mention", "this question"],
  evidence: ["This evidence link's quote or details mention", "this evidence link"],
  bothstand: ["This entry's title, claims or details mention", "this entry"],
  entity: ["This entity's name or details mention", "this entity"],
  link: ["This link's quotes or details mention", "this link"],
  museum: ["The museum's own details mention", "them"],
};
export const wordsRefusal = (kind: Gated): string =>
  kind === "record" ? WORDS_REFUSAL : WORDS_REFUSAL.replace("This record's title, text or public details mention", WORDS_OF[kind][0]).replace("Edit them, or keep this record private.", "Edit them.").replace("so it can't", `so ${WORDS_OF[kind][1] === "them" ? "they" : WORDS_OF[kind][1]} can't`);
export const WORDS_OVERRIDE_LABEL = "Publish anyway — I understand these words may reveal private information";
export const NOTE_OVERRIDE_LABEL = "Publish anyway — I understand this note may reveal private information";

/**
 * Characters a reader can't see (designers' finding on #118, 2026-12-22): zero-width spaces and joiners, soft hyphens, direction and
 * variation marks, tags, blank fillers and stray control codes. Inside a word they used to count as spacing, so the word came apart and
 * a private title passed. (Tabs and line ends are spacing, and stay so.)
 */
const HIDDEN_CHARS = /[\p{Default_Ignorable_Code_Point}\p{Cf}\u200a\u0000\u0002-\u0008\u000e-\u001f\u007f-\u0084\u0086-\u009f]/gu;
/** Marks drawn over a letter that has no accented form (a strike-through, say) come off too: on these scripts only, since elsewhere they are vowels. */
const OVERLAID = /([\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}])\p{M}+/gu;
/** The same characters as a hand-written page spells them, and the Greek and Cyrillic letters drawn like Latin ones. */
const NAMED: Record<string, string> = {
  shy: "\u00ad", zwnj: "\u200c", zwj: "\u200d", lrm: "\u200e", rlm: "\u200f", NoBreak: "\u2060", hairsp: "\u200a", VeryThinSpace: "\u200a",
  ZeroWidthSpace: "\u200b", NegativeThinSpace: "\u200b", NegativeVeryThinSpace: "\u200b", NegativeMediumSpace: "\u200b", NegativeThickSpace: "\u200b",
  af: "\u2061", ApplyFunction: "\u2061", it: "\u2062", InvisibleTimes: "\u2062", ic: "\u2063", InvisibleComma: "\u2063",
  acy: "а", iecy: "е", ocy: "о", rcy: "р", scy: "с", ucy: "у", khcy: "х", iukcy: "і", jsercy: "ј", dscy: "ѕ",
  Acy: "А", Vcy: "В", IEcy: "Е", Kcy: "К", Mcy: "М", Ncy: "Н", Ocy: "О", Rcy: "Р", Scy: "С", Tcy: "Т", Ucy: "У", KHcy: "Х", Iukcy: "І", Jsercy: "Ј", DScy: "Ѕ",
  alpha: "α", iota: "ι", kappa: "κ", nu: "ν", omicron: "ο", rho: "ρ", upsilon: "υ", upsi: "υ",
  Alpha: "Α", Beta: "Β", Epsilon: "Ε", Zeta: "Ζ", Eta: "Η", Iota: "Ι", Kappa: "Κ", Mu: "Μ", Nu: "Ν", Omicron: "Ο", Rho: "Ρ", Tau: "Τ", Upsilon: "Υ", Chi: "Χ",
};
/** As a browser reads them: a number, or `&shy`, needs no semicolon after it; the other names do. */
const SPELLED = new RegExp(`&(?:#x0*([0-9a-f]{1,6});?|#0*(\\d{1,7});?|(shy);?|(${Object.keys(NAMED).join("|")});)`, "gi");
const spelledOut = (s: string) =>
  !s.includes("&") ? s : s.replace(SPELLED, (all, hex, dec, shy, name) => {
    if (shy) return NAMED.shy;
    if (name) return NAMED[name] ?? all; // names are case-sensitive in a page
    const n = hex ? parseInt(hex, 16) : Number(dec);
    return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : all;
  });

/** Letters of other alphabets drawn as a Latin one is, by case (a Cyrillic capital Ve looks like B; the small one looks like nothing Latin). */
const LOOKALIKE = new Map(Object.entries({
  А: "A", В: "B", С: "C", Е: "E", Н: "H", І: "I", Ј: "J", К: "K", М: "M", О: "O", Р: "P", Ѕ: "S", Т: "T", Х: "X", У: "Y", Ԛ: "Q", Ԝ: "W", Ү: "Y", Ԍ: "G", Һ: "H",
  а: "a", с: "c", ԁ: "d", е: "e", һ: "h", і: "i", ј: "j", ӏ: "l", о: "o", р: "p", ԛ: "q", ѕ: "s", ѵ: "v", ԝ: "w", х: "x", у: "y", ү: "y",
  Α: "A", Β: "B", Ε: "E", Ζ: "Z", Η: "H", Ι: "I", Κ: "K", Μ: "M", Ν: "N", Ο: "O", Ρ: "P", Τ: "T", Υ: "Y", Χ: "X",
  α: "a", ι: "i", κ: "k", ν: "v", ο: "o", ρ: "p", υ: "u", ϲ: "c", ϳ: "j", ɑ: "a", ɡ: "g",
}));
const ALIKE = [...LOOKALIKE.keys()].join("");
const ANY_LOOKALIKE = new RegExp(`[${ALIKE}]`, "u");
/** A letter of those alphabets that looks like nothing Latin. */
const OWN_LETTER = new RegExp(`(?![${ALIKE}])[\\p{Script=Cyrillic}\\p{Script=Greek}]`, "u");
const LATIN = /\p{Script=Latin}/u;
const WORDS = /[\p{L}\p{M}\u0001]+/gu;
/**
 * Look-alike letters read as the Latin ones they pass for, word by word, whatever else the text holds: one genuine Russian or Greek word
 * must not switch this off for the rest (Chief's finding on #118, 2026-12-22). The hidden texts are read the same way, so a private title
 * in Cyrillic written with Latin letters is met too.
 */
const folded = (s: string) => (ANY_LOOKALIKE.test(s) ? s.replace(new RegExp(ANY_LOOKALIKE, "gu"), (c) => LOOKALIKE.get(c)!) : s);
/**
 * The same, but words of real Russian or Greek writing are left alone: for a title of one word, which such a word can be drawn exactly like
 * (том, "volume", in capitals is Tom). Real writing is a run of words with no Latin letter in any, two or more of them holding a letter
 * that looks like nothing Latin; one genuine word beside a look-alike is not enough.
 */
function foldedAlone(s: string): string {
  if (!ANY_LOOKALIKE.test(s)) return s;
  const out: string[] = [];
  let run: string[] = [], own = 0, done = 0;
  const flush = () => { const real = own >= 2; for (const x of run) out.push(real ? x : folded(x)); run = []; own = 0; };
  for (const m of s.matchAll(WORDS)) {
    run.push(s.slice(done, m.index)); // what stands between words holds no letters: folding leaves it as it is
    done = m.index + m[0].length;
    if (LATIN.test(m[0])) { flush(); out.push(folded(m[0])); continue; }
    if (OWN_LETTER.test(m[0])) own++;
    run.push(m[0]);
  }
  flush();
  return out.join("") + s.slice(done);
}

/** Letters and figures, with one space for whatever stands between them. ASCII signs go first, by themselves, only because that is sooner. */
const plain = (s: string) => {
  const t = s.toLowerCase().replace(/[\0\u0002-/:-@[-`{-\u007f]+/g, " ");
  return (/[^\0-\u007f]/.test(t) ? t.replace(/ ?(?:[^\p{L}\p{N}\0-\u007f] ?)+/gu, " ") : t).trim();
};
/** The figures of every script as the ones of this one (\u0660 is 0): each script's stand ten in a row, from its nought. */
const FIGURE = /\p{Nd}/u;
const OTHER_FIGURE = new RegExp("[\\p{Nd}--[0-9]]", "gv");
const figures = (s: string) =>
  s.replace(OTHER_FIGURE, (c) => { const at = c.codePointAt(0)!; let n = 0; while (FIGURE.test(String.fromCodePoint(at - n - 1))) n++; return String(n % 10); });
/** Characters no reader sees are gone. */
const bare = (s: string) => {
  const seen = s.replace(HIDDEN_CHARS, ""), one = seen.normalize("NFKC");
  const t = figures(one === seen ? one : one.replace(HIDDEN_CHARS, "")); // reading signs as text is all that could bring one back
  return (MARK.test(t) ? t.replace(OVERLAID, "$1") : t).replaceAll("\u0001", "");
};
const MARK = /\p{M}/u;
/** Characters no reader sees are spacing: how words come apart when one stands where a space would. */
const spaced = (s: string) => figures(s.replace(HIDDEN_CHARS, " ").normalize("NFKC")).replaceAll("\u0001", " ");
/** Characters no reader sees are kept as one mark, which may stand for nothing or for a space. */
const marked = (s: string) => figures(s.replaceAll("\u0001", " ").replace(HIDDEN_CHARS, "\u0001").normalize("NFKC")).replace(HIDDEN_CHARS, "\u0001").replace(OVERLAID, "$1");

/** Anything that can make a text read more than one way: an unseen character, a mark over a letter, a Greek or Cyrillic letter (or a sign that stands for one). */
const ODD = new RegExp(`[${HIDDEN_CHARS.source.slice(1, -1)}\\u0001\\p{M}\\p{Script=Cyrillic}\\p{Script=Greek}${ALIKE}\\u00b5\\u2100-\\u214f\\u{1d400}-\\u{1d7ff}]`, "gu");
/** A plain ASCII space or punctuation mark: it ends a word in every reading. */
const cut = (c: number) => c < 128 && c > 8 && !(c >= 14 && c < 32) && c !== 127 && !((c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122));
/** The place `words` words before or after `i`, no further than `stop`. */
function wordsAway(s: string, i: number, step: 1 | -1, stop: number, words: number): number {
  let n = 0, word = false;
  for (; i !== stop; i += step) {
    const c = s.charCodeAt(step === 1 ? i : i - 1);
    if (!cut(c)) { word ||= c < 128 || /[\p{L}\p{N}]/u.test(s[step === 1 ? i : i - 1]); continue; }
    if (word && ++n > words) break;
    word = false;
  }
  return i;
}
/**
 * The parts of `s` that `known`, already looked at, doesn't hold: every place where the two part, with `words` words to each side, so that
 * whatever is left out stands in `known` letter for letter, with its neighbours. (A build reads every file of the site, one of them the
 * editor's own two megabytes, and reads each more than one way.) What can't be matched up is kept whole.
 */
function newParts(known: string, s: string, words: number): string[] {
  const spans: [number, number][] = [];
  let i = 0, j = 0, wide = 200; // `wide`: how many more times the whole of `known` may be searched
  while (i < s.length) {
    while (i + 1024 <= s.length && s.slice(i, i + 1024) === known.slice(j, j + 1024)) { i += 1024; j += 1024; } // the same, letter for letter, only sooner
    while (i < s.length && s.charCodeAt(i) === known.charCodeAt(j)) { i++; j++; }
    if (i >= s.length) break;
    const from = i, near = known.slice(j, j + 32768);
    let at = -1;
    for (; i < s.length; i += i < from + 4 ? 1 : 12) {
      const probe = s.slice(i, i + 24);
      const p = near.indexOf(probe);
      at = p >= 0 ? j + p : wide-- > 0 ? known.indexOf(probe) : -1;
      if (at >= 0) break;
    }
    i = Math.min(i, s.length);
    spans.push([from, i]);
    j = at < 0 ? known.length : at;
  }
  const parts: string[] = [];
  let a = -1, b = 0;
  for (const [x, y] of spans) {
    if (a >= 0 && x > b && wordsAway(s, b, 1, x, 2 * words) < x) { parts.push(s.slice(a, wordsAway(s, b, 1, s.length, words))); a = -1; }
    if (a < 0) a = wordsAway(s, x, -1, 0, words);
    b = y;
  }
  if (a >= 0) parts.push(s.slice(a, wordsAway(s, b, 1, s.length, words)));
  return parts;
}

/**
 * The parts of a text that can be read more than one way: `words` words to each side of every odd character, cut only at plain ASCII spacing
 * or punctuation, which ends a word in every reading. A match no longer than `words` that touches an odd character lies inside one of them,
 * so the rest is read once. (The build reads every file of the site; the editor's own is two megabytes with a few hundred such characters.)
 */
function oddParts(s: string, words: number, odd = ODD): string[] {
  const walk = (at: number, step: 1 | -1, stop: number) => wordsAway(s, at, step, stop, words);
  const parts: string[] = [];
  let from = -1, end = 0;
  for (const m of s.matchAll(odd)) {
    if (from < 0) from = walk(m.index, -1, 0);
    else {
      const reach = walk(end, 1, m.index); // no further than the next odd character, so a text full of them is still walked once
      if (reach < m.index) {
        parts.push(s.slice(from, reach));
        from = walk(m.index, -1, reach);
      }
    }
    end = m.index + m[0].length;
  }
  if (from >= 0) parts.push(s.slice(from, walk(end, 1, s.length)));
  return parts;
}

/** Lower case, letters and digits only, single spaces; characters no reader sees are gone. */
export const normal = (s: string) => plain(bare(s));
/** Every way the text may be read: unseen characters as nothing or as spacing, look-alike letters as they are or as the Latin ones. Ordinary text has one. */
export const readings = (raw: string): string[] => {
  const s = spelledOut(raw);
  const forms = new Set([bare(s), spaced(s)]);
  for (const x of [...forms]) forms.add(folded(x));
  return [...new Set([...forms].map(plain))].filter(Boolean);
};

/** Common English words: one of these alone, as a whole title, doesn't block a note (Shuck: "common single words don't block"). */
const COMMON = new Set(("a about above after again against all also am an and any are as at back be because been before being below between both " +
  "but by can could day did do does doing down during each early even every few first for from further good great had has have having he her here " +
  "hers herself him himself his house how i if in into is it its itself just last late life little long made make man many me men more most much " +
  "my myself new no nor not now of off old on once one only or other our ours ourselves out over own part people photo photograph picture place " +
  "same see she should small so some still street such take than that the their theirs them themselves then there these they this those through " +
  "time to too two under until up upon us very was way we well were what when where which while who whom why will with woman women work would " +
  "year years you your yours yourself yourselves untitled unknown family home group portrait view building church school town city road front " +
  "side left right top bottom inside outside letter card note page album box").split(" "));

/** Names that are everyday words too: on its own, one of these says nothing of who somebody is ("a brown case", "the town hall"). */
const EVERYDAY = new Set(("abbey ace amber angel april archer ash august autumn bailey baker ball bank banks barber barn baron bay beach bell belle berry best bird bishop black blossom blue bond book booth bow " +
  "bowl bowler branch brand bridge bridges bright brook brooks brown buck bull bush butcher butler camp cannon canon carpenter carter cash castle chance chase chapel chapman charity cherry chip christian church clay cliff coach " +
  "cole constant cook cooper coral cotton court cross crow crystal curry daisy dale dawn day dean deal diamond dolly drew duke dusty early east eden english faith falls farmer field fields finch fish fisher flint flower " +
  "flowers fly foot ford forest fort foster fox frank freeman french friend frost gale garden gardener gay gene gentry gift glass glen gold golden good grace grant gray green grey grove gunner guy hand hardy harper hart " +
  "harvest hawk hay hazel head heath heather herb hill hills hope horn house hunt hunter iris iron ivy jack jade jay jewel john joy judge june just justice keen key king kitchen knight lake lamb lance land lane large lark " +
  "law lawn leaf lily lock long lord love low major mark marks market marsh marshal marshall mason master may meadow mercy merry mill miller mills miles moon moor moore more moss mount mountain myrtle nail nelson new nick night noble north " +
  "oak ocean olive page paige painter palm park parker parks parson parsons patience pearl penny pepper peter piper pit pitcher place plant pole pond pool poole pope porter post potter power powers price priest prince prior quick rain ranger " +
  "ray read reed rice rich ridge river rivers rob robin rock rocky roman root rose rosemary rowan royal ruby rusk rush russet rusty saddler sage sailor sand sands savage scarlet sharp shepherd ship shoemaker short silver singer sky skipper " +
  "small smart smith snow south spring star steel stern sterling stone storm street strong sue summer summers swan sweet swift taylor temple tiger tile tim tanner thatcher tower town trip troy true tucker turner valentine vale van victor viola violet " +
  "waiter walker wall waller ward warden waters wave weaver webb wells west wheat wheeler white wild will willow winner winter winters wise wolf wood woods worth wren wright yard yellow york young zone art bill bob carol chuck " +
  "dick don earl eve gable harry holly hood hook hooks jean jet josh juniper lee ken kit lark lot mat matt max mike miner nova pat pierce pike pine poppy ralph rod roger sally sandy sawyer sear skip sonny sunny sunday teddy tom tony trader wade wayne woody hall hale ham hammer hazard holiday honey hull hurt kind lace lodge marble mint money monday moody " +
  "morning needle nut orange organ pack paper person pick pickle plum points prime pride prudence purple quill race reader records rider salt scales seal self sells shade shoe silk skinner sparrow spear speed " +
  "square staff stamp stand still stock stout sugar tailor tan test thorn tree trout truth usher vault verse view walls wax weeks well wheel whip wick wine wing wonder wool word words workman yeoman young").split(" "));
/** Is this word, on its own, an everyday one rather than somebody's name? */
export const everyday = (w: string): boolean => { const x = w.toLowerCase().replace(/['\u2019]s?$/, ""); return EVERYDAY.has(x) || COMMON.has(x); };

/** A single-word title blocks when it is distinctive: not a common word, and four or more letters, or written with a capital or a digit. */
const distinctive = (w: string, raw: string) => !COMMON.has(w) && (w.length >= 4 || /\d/.test(w) || /\p{Lu}/u.test(raw));

/** `shownIds`: every record visitors may see. `hiddenIds`: the ones there are and they may not. `goneIds`: the ones retired. */
export type HiddenText = { titles: string[]; texts: string[]; shownIds?: string[]; hiddenIds?: string[]; goneIds?: string[]; secret?: Set<string>; /** Private numbers and sums, which no word of a shown row may give either. */ values?: string[]; /** Names of people and places kept private, which no word of a shown row may give either. */ names?: string[] };
export type NoteIndex = { values?: { numbers: Numbers; /** Those that say something without a word about money. */ plain: Numbers; /** Those a word like "paid" is enough for: any but a year. */ small: Numbers; sums: number[]; names: Numbers }; titles: string[]; numbers: Numbers; runs: Set<string>; hashes: Set<number>; chars: string; sums?: number[]; shownIds?: Set<string>; ids: Numbers; random: Set<string>; held?: Set<string>; secret?: Set<string> };

const M = 1_000_000_007, B = 131, W = 40;
let BW = 1;
for (let i = 0; i < W - 1; i++) BW = (BW * B) % M;
/** Every 40-character window of `s`, as a rolling hash: `at(hash, start)` for each. */
function windows(s: string, at: (h: number, i: number) => boolean | void): boolean {
  if (s.length < W) return false;
  let h = 0;
  for (let i = 0; i < W; i++) h = (h * B + s.charCodeAt(i)) % M;
  if (at(h, 0)) return true;
  for (let i = W; i < s.length; i++) {
    h = ((h - ((s.charCodeAt(i - W) * BW) % M) + M) % M * B + s.charCodeAt(i)) % M;
    if (at(h, i - W + 1)) return true;
  }
  return false;
}

/**
 * Values with a digit in them (a serial number, a sum), met however they are broken up: A12, A-12 and A 12 are one, and so are 4418, 44-18 and
 * 4,418, whatever the length (Chief's V2, 2026-12-27). Two numbers side by side that happen to spell one stop a note too: withheld when in doubt.
 * `whole` holds each with nothing between its letters and digits; `starts`, every beginning of one, so a text is read once however many there are.
 */
type Numbers = { whole: Set<string>; starts: Set<string> };
/**
 * Private sums said short or in words (MW-OVS-053): 48k, 48 thousand and forty-eight thousand are 48,000. A sum rounded to a thousand is still
 * given away, so "48k" stops 48,250 too. A small number in words ("fifty") counts only as money ("fifty dollars"): alone it is any fifty.
 */
const ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(" ");
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");
const SPOKEN = new Map<string, number>([...ONES.map((w, i): [string, number] => [w, i]), ...TENS.flatMap((w, i): [string, number][] => [[w, 20 + 10 * i], ...ONES.slice(1, 10).map((o, j): [string, number] => [w + o, 21 + 10 * i + j])]), ["fourty", 40]]);
const SCALE = new Map<string, number>([["hundred", 100], ["k", 1000], ["thousand", 1000], ["thousands", 1000], ["grand", 1000], ["thou", 1000], ["m", 1e6], ["mm", 1e6], ["mil", 1e6], ["million", 1e6]]);
const PART = new Map([["half", 0.5], ["quarter", 0.25]]);
const MONEY = new Set("dollar dollars buck bucks usd euro euros eur pound pounds gbp peso pesos".split(" "));
/** A sum kept with its cents is said without them too: $350.00 is 350. */
const centless = (titles: string[]) => titles.flatMap((t) => { const m = /^\s*\p{Sc}?\s*(\d[\d,]*)\.\d\d\s*$/u.exec(t); return m ? [m[1].replaceAll(",", "")] : []; });
const sumsOf = (titles: string[]): number[] => [...new Set(titles.map((t) => /^\s*\p{Sc}?\s*(\d[\d,]*(?:\.\d+)?)\s*$/u.exec(t)?.[1]).filter((x) => x !== undefined).map((x) => Number(x.replaceAll(",", ""))).filter((n) => n > 0))].sort((a, b) => a - b);
function sumIn(words: string[], sums: number[]): boolean {
  if (!sums.length) return false;
  const near = (n: number, most: number) => { const by = Math.min(most, n / 10); if (!n) return false; let lo = 0, hi = sums.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (sums[mid] < n - by) lo = mid + 1; else hi = mid; } return lo < sums.length && sums[lo] <= n + by; };
  // Each word as a number, a scale, or both at once ("48k").
  const read = (w: string | undefined): { n?: number; scale?: number; digits?: string } | undefined => {
    if (w === undefined || w.length > 20) return undefined;
    const spoken = SPOKEN.get(w) ?? PART.get(w), scale = SCALE.get(w);
    if (spoken !== undefined) return { n: spoken };
    if (scale !== undefined) return { scale };
    const m = /^(\d+)([a-z]*?)(?:usd|eur|gbp)?$/.exec(w);
    return m && (!m[2] || SCALE.has(m[2])) ? { n: Number(m[1]), digits: m[1], scale: m[2] ? SCALE.get(m[2]) : undefined } : undefined;
  };
  for (let i = 0; i < words.length; i++) {
    const first = read(words[i]);
    if (!first || (first.n === undefined && !(words[i].length > 1 && MONEY.has(words[i + 1] ?? "")))) continue; // "thousand" alone starts nothing, but "a thousand dollars" does
    let total = 0, cur: number | undefined, unit = 1, spelled = false, j = i, prev: ReturnType<typeof read>, pair: number | undefined;
    for (; j < words.length && j < i + 16; j++) {
      const w = words[j], x = read(w);
      if (!x) { if (j > i && ((w === "and" || w === "a") && read(words[j + 1]) || (w === "and" && words[j + 1] === "a" && read(words[j + 2])))) continue; break; }
      if (x.n !== undefined) {
        if (prev?.digits !== undefined && prev.scale === undefined && x.digits !== undefined) {
          // "1.5k" and "48,5 thousand" lose their point on the way here.
          const s = x.scale ?? read(words[j + 1])?.scale;
          // "48-50k" is two sums, and "1,250k" one.
          if (j === i + 1 && s !== undefined && s >= 1000 && [prev.digits, prev.digits + x.digits].some((d) => near(Number(d) * s, s === 1000 ? 500 : 50_000))) return true;
          if (j === i + 1 && s !== undefined && s >= 1000 && x.digits.length <= 3 && near(Number(`${prev.digits}.${x.digits}`) * s, s / 10 ** x.digits.length / (s === 1000 ? 2 : 20))) return true;
          break;
        }
        // "twelve fifty" is 1,250, and "forty-eight fifty" 4,850.
        if (x.digits === undefined) pair = pair !== undefined && pair % 10 === 0 && pair % 100 >= 20 && x.n < 10 ? pair + x.n : cur !== undefined && cur >= 1 && cur < 100 && x.n >= 10 && prev?.digits === undefined ? cur * 100 + x.n : pair;
        cur = (cur ?? 0) + x.n;
        unit = 1;
        spelled ||= x.digits === undefined;
      }
      if (x.scale !== undefined) {
        spelled = true;
        if (x.scale === 100) cur = (cur || 1) * 100;
        else { total += (cur ?? 1) * x.scale; cur = undefined; unit = x.scale; if (near(total, unit === 1000 ? 500 : 50_000)) return true; } // "48k-50k": the first of two
      }
      prev = x;
    }
    if (pair !== undefined && near(pair, 0)) return true;
    const sum = total + (cur ?? 0);
    if (spelled && sum > 0 && (sum >= 100 || MONEY.has(words[j] ?? "")) && near(sum, unit === 1000 ? 500 : unit === 1e6 ? 50_000 : 0)) return true;
  }
  return false;
}
const numbersOf = (titles: string[]) => startsOf(titles.map((t) => t.replaceAll(" ", "")).filter((t) => t.length <= 400 && /\d/.test(t)));
function startsOf(all: string[]): Numbers {
  const whole = new Set<string>(), starts = new Set<string>();
  for (const tight of all) {
    whole.add(tight);
    for (let i = 1; i <= tight.length; i++) starts.add(tight.slice(0, i));
  }
  return { whole, starts };
}
/** Do any words of a text, taken together from the start of one to the end of another, spell one of them? */
function numberIn(words: string[], { whole, starts }: Numbers): boolean {
  if (!whole.size) return false;
  for (let i = 0; i < words.length; i++) {
    let run = "";
    for (let j = i; j < words.length; j++) {
      run += words[j];
      if (whole.has(run)) return true;
      if (!starts.has(run)) break;
    }
  }
  return false;
}

/** The random IDs among these, each as it reads run together. */
const tightId = (x: string) => x.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
const randomOf = (ids: string[]) => new Set(ids.filter((x) => /^r-[0-9a-z]{8}$/.test(x)).map((x) => x.replace("-", "")));
/** Built once from the hidden and sealed records' titles and texts; then `overlaps` checks a note (or a whole file) against it quickly. */
export function noteIndex(hidden: HiddenText): NoteIndex {
  const titles = [...new Set(hidden.titles.flatMap((raw) => readings(raw).filter((t) => t.includes(" ") || distinctive(t, raw))))];
  const all = [...hidden.titles, ...hidden.texts].flatMap(readings);
  const runs = new Set<string>();
  const hashes = new Set<number>();
  for (const t of all) {
    const w = t.split(" ");
    for (let i = 0; i + 8 <= w.length; i++) runs.add(w.slice(i, i + 8).join(" "));
    windows(t, (h) => void hashes.add(h));
  }
  const shownIds = hidden.shownIds && new Set(hidden.shownIds.map((x) => x.toLowerCase()));
  const kept = [...(hidden.hiddenIds ?? []), ...(hidden.goneIds ?? [])].map((x) => x.toLowerCase()).filter((x) => x && !shownIds?.has(x));
  const random = randomOf(kept);
  // Joined with a separator no normalized text holds, so a hash that hits is confirmed within one record's text.
  return { titles, numbers: numbersOf([...titles, ...centless(hidden.titles)]), runs, hashes, chars: all.join("\u0000"), sums: sumsOf(hidden.titles), shownIds, ids: startsOf(kept.map(tightId)), random, secret: hidden.secret, ...(hidden.values?.length || hidden.names?.length ? { values: valueIndex(hidden.values ?? [], hidden.names ?? []) } : {}) };
}
const PAID = /\b(?:paid|pay|bought|buy|cost|costs|price|priced|sold|sell|asking|asked|spent|worth|valued|value|offer|offered)\b/i;
/** Private numbers and sums. A date alone, or a year, is in everybody's captions. */
function valueIndex(values: string[], names: string[]): NonNullable<NoteIndex["values"]> {
  const own = values.filter((v) => /\d/.test(v) && !/^\s*(?:1[5-9]|20)\d\d(?:[-/.]\d\d?){1,2}\s*$/.test(v));
  const numbers = numbersOf([...own, ...centless(own)].flatMap(readings).filter((t) => t.split(" ").length <= 6));
  const says = (x: string) => (x.replace(/\D/g, "").length >= 4 && !/^(?:1[5-9]|20)\d\d$/.test(x)) || (x.length >= 5 && /\D/.test(x));
  return { numbers, plain: startsOf([...numbers.whole].filter(says)), small: startsOf([...numbers.whole].filter((x) => !/^(?:1[5-9]|20)\d\d$/.test(x))), sums: sumsOf(own), names: startsOf(names.flatMap(readings).map((t) => t.replaceAll(" ", "")).filter((t) => t.length >= 3 && t.length <= 200)) };
}
/**
 * Do the words a shown row is published with give a private number or sum, or name who an item came from or where it is kept (Duet's V2 of #137)? A title or a caption is full of small numbers and
 * years ("1975 Topps #75"), so one of fewer than four digits, or a year, counts only where the words speak of money.
 */
export function givesValue(text: string, idx: NoteIndex): boolean {
  if (!idx.values || !/[\p{N}\p{L}]/u.test(text)) return false;
  const { numbers, plain: plainly, small, sums, names } = idx.values;
  if (!numbers.whole.size && !sums.length && !names.whole.size) return false;
  const all = readings(text).map((t) => t.split(" "));
  if (all.some((w) => numberIn(w, names))) return true;
  if (all.some((w) => numberIn(w, plainly))) return true;
  if (!saysSum(text)) return PAID.test(text) && all.some((w) => numberIn(w, small));
  return all.some((w) => numberIn(w, numbers) || sumIn(w, sums));
}

/**
 * Does a note name a record ID that isn't a shown record's (Andrew, 2026-12-28)? One kept private, one that went and one never given are all
 * held back alike, so nobody learns from the answer which IDs are private. An ID is "r-" and a number of three digits or more, or eight
 * characters of the random alphabet (newid.ts), however it is spaced or punctuated. Two readings (Chief's V2, 2026-12-28):
 *  - What looks like an ID, whoever's it is. Anything that isn't a letter or a digit, however much of it, may stand between the "r" and the
 *    digits, and between the digits (Chief's V2 of 5171ee6): a list of signs always lacked one. A number goes on over the next ones while it
 *    is no longer than an ID could be, so "r-0001 2" may be r-00012; "r-0001, 1912" is a shown ID and a year. Eight characters count after an
 *    "r" on its own; run into it, they need a digit, so a word ("reverends") isn't one. "R. 1912" is somebody's initial, "R. 0002" isn't.
 *  - The random ID of a record kept back or retired, exactly, however it is broken up or run together. Nobody can guess one, so whoever learns
 *    that it is held back had it already.
 */
const RANDOM = "0-9a-hjkmnp-tv-z", GAP = String.raw`[\p{Pd}\u2212_\s.,:/·•]`;
const NUMBERED = /(\p{N}?)(?<!\p{L})r(?!\.\s+[1-9]\d{0,3}(?!\d))([^\p{L}\p{N}]*)(\d+)((?:[^\p{L}\p{N}]+\d+)*)(?=([\p{L}\p{N}]?))/gu;
// Looked for from every "r", so one that runs on into the next ID never hides it.
const RANDOMLY = new RegExp(String.raw`(?<![\p{L}\p{N}])r(?!\.\s)(?=([^\p{L}\p{N}]{0,3})([${RANDOM}](?:${GAP}?[${RANDOM}]){7})(?![\p{L}\p{N}]))`, "gu");
const DASH = /[\p{Pd}\u2212_]/u;
/** The longest a number is taken to go on over a gap: records are never counted in the tens of millions, and four digits after an ID are a year. */
const LONGEST = 7;
/** A random ID written as IDs are: a shown one is taken out before numbers are looked for, since it may hold what reads as one ("r-1234abcd"). */
const WRITTEN = /(?<![\p{L}\p{N}])r[\p{Pd}\u2212_]?([0-9a-z]{8})(?![\p{L}\p{N}])/gu;
/**
 * A numbered ID with a dash, run into letters or figures before it (an "x" or a year, then the ID). Many words end in "r" and take a number ("letter-1923", "December-12"),
 * so after a word of three letters or more only a number that starts with nought, as IDs are padded, is taken for one.
 */
const RUN_IN = /r([^\p{L}\p{N}\s]+)(\d+)((?:[^\p{L}\p{N}]+\d+)*)/gu;
function runInto(t: string, named: (id: string) => boolean): boolean {
  for (const { index, 1: gap, 2: first, 3: rest } of t.matchAll(RUN_IN)) {
    if (!DASH.test(gap)) continue;
    const before = /(?:\p{N}|\p{L}{1,2})$/u.exec(t.slice(Math.max(0, index - 4), index))?.[0]; // a figure before it is no word's end
    if (!before) continue;
    if (first.length >= 3 && first.length <= LONGEST && ([...before].length < 2 || first[0] === "0") && named(first)) return true;
    let id = first;
    if ([...before].length < 2 && first.length < 3) for (const next of rest.match(/\d+/g) ?? []) if ((id += next).length > LONGEST) break; else if (id.length >= 3 && named(id)) return true;
  }
  return false;
}
/** A page's tags, which a reader never sees, as spacing. */
const lessTags = (raw: string) => { const s = spelledOut(raw).replace(/&lt;?/gi, "<").replace(/&gt;?/gi, ">"); return s.includes("<") ? s.replace(/<[^<>]*>/g, " ") : ""; };
/** Only the tags written to be read, as spacing. */
const lessWritten = (raw: string) => {
  if (!/&(?:lt|#0*60|#x0*3c)/i.test(raw)) return raw;
  const s = raw.replace(/&(?:lt|#0*60(?!\d)|#x0*3c(?![\da-f]));?/gi, "\ue000").replace(/&(?:gt|#0*62(?!\d)|#x0*3e(?![\da-f]));?/gi, "\ue001");
  return s.replace(/\ue000[^<>\ue000\ue001]*\ue001/g, " ").replaceAll("\ue000", "&lt;").replaceAll("\ue001", "&gt;");
};
/** Is one of these random IDs in the text, letter for letter, run into other words or not? */
function namesRandom(forms: Iterable<string>, random: Set<string>): boolean {
  if (!random.size) return false;
  for (const f of forms) {
    const tight = f.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
    for (let i = tight.indexOf("r"); i >= 0; i = tight.indexOf("r", i + 1)) if (random.has(tight.slice(i, i + 9))) return true;
  }
  return false;
}
/** A sign that is spelled out in letters where signs are read as text (\u2122 is "TM"): to a reader it is a sign, so it may stand between an ID's parts. */
const signsApart = (s: string) => s.replace(/[^\p{L}\p{N}\0-\u007f]/gu, (c) => (/[\p{L}\p{N}]/u.test(c.normalize("NFKC")) ? " " : c));
/** Letters without their accents: an ID has none, and one drawn over it changes nothing for a reader. */
const unmarked = (s: string) => s.normalize("NFKD").replace(/\p{M}+/gu, "");
/** An address spells a sign, or a letter, by number ("%2D" is a dash), and may spell the "%" so too. */
function lessPercent(s: string): string {
  for (let i = 0; i < 4 && /%[0-9a-f]{2}/i.test(s); i++) s = s.replace(/(?:%[0-9a-f]{2})+/gi, (x) => { try { return decodeURIComponent(x); } catch { return x.replace(/%([2-7][0-9a-f])/gi, (_, h) => String.fromCharCode(parseInt(h, 16))); } });
  return s;
}
const LONG = 200_000;
/** Anything but a plain character: other writing, and the control characters no reader sees. */
const NOT_PLAIN = /(?:[^\0-\u007f]|[\0-\u0008\u000e-\u001f\u007f])+/gu;
/** Every way a text's letters are read for an ID. */
function idForms(raw: string, address = true): Set<string> {
  const s = spelledOut(raw), named = s.replace(/&[a-z][a-z0-9]{1,30};/gi, " "); // a space or a dash spelled by name
  // A long file (the editor's own is two megabytes) is read once whole. The other readings part from that only round a character that
  // isn't plain text, or a sign spelled by name, and are looked at there.
  const long = s.length > LONG;
  const forms = new Set(long ? [bare(s), ...(named === s ? [] : [newParts(s, named, 20).map(bare).join(" x ")])] : [bare(s), spaced(s), bare(named)]);
  // Read these further ways only round what isn't plain ASCII, with more words to each side than an ID has parts.
  const parts = oddParts(s, 20, NOT_PLAIN).join(" x "), apart = signsApart(parts);
  if (parts) for (const x of [bare(apart), spaced(apart), bare(parts), spaced(parts)]) forms.add(x).add(unmarked(x));
  const whole = long ? forms.values().next().value : undefined; // its look-alike letters are in the parts
  for (const x of [...forms]) if (x !== whole) forms.add(folded(x));
  const spelt = address ? lessPercent(s) : s; // read both ways: a "%" may only be a sign between an ID's parts
  if (spelt !== s) for (const x of idForms(newParts(s, spelt, 20).join(" x "), false)) forms.add(x);
  return forms;
}
/**
 * Does part of a page name a record kept back or retired? A page's code may hold anything ("r-100" is a sum), so there only their own IDs
 * count, where a word begins and ends. Read from each letter one begins with, no further than the text could still be one of them.
 * A random one counts run into other words too, letter for letter, as in a typed field: no ordinary word spells one (Duet's V2 of #135).
 */
export function namesKept(raw: string, { ids: { whole, starts }, random, held }: NoteIndex): boolean {
  if (!whole.size) return false;
  const first = new RegExp(`(?<![\\p{L}\\p{N}])[${[...starts].filter((x) => x.length === 1).join("")}]`, "gu");
  // A tag written to be read, not obeyed ("&lt;b&gt;"): how a page's own tags are read is the caller's to look at.
  const forms = idForms(raw), less = lessWritten(raw);
  if (less !== raw) for (const part of newParts(raw, less, 20)) for (const f of idForms(part)) forms.add(f);
  for (const f of forms) {
    const t = f.toLowerCase();
    if (runInto(t, (id) => whole.has(`r${id}`))) return true;
    if (random.size || held?.size) for (let at = t.indexOf("r"); at >= 0; at = t.indexOf("r", at + 1)) {
      let run = "r";
      for (let i = at + 1; i < t.length && run.length < 9; i++) {
        const c = t.charCodeAt(i), own = (c >= 48 && c <= 57) || (c >= 97 && c <= 122);
        if (!own && (c < 128 || !/[\p{L}\p{N}]/u.test(String.fromCodePoint(t.codePointAt(i)!)))) continue;
        run += t[i];
        if (!starts.has(run)) break;
      }
      if (run.length === 9 && (random.has(run) || held?.has(run))) return true;
    }
    for (const m of t.matchAll(first)) {
      let run = m[0], i = m.index + 1;
      for (; i < t.length; i++) {
        const c = t.charCodeAt(i), own = (c >= 48 && c <= 57) || (c >= 97 && c <= 122);
        if (!own && (c < 128 || !/[\p{L}\p{N}]/u.test(String.fromCodePoint(t.codePointAt(i)!)))) { if (whole.has(run)) return true; continue; }
        run += t[i];
        if (!starts.has(run)) break;
      }
      if (i >= t.length && whole.has(run)) return true;
    }
  }
  return false;
}
/** Plain letters, figures and signs with no "r" among them, and nothing that spells one: no ID can be in it. */
const NO_R = /^[a-qs-zA-QS-Z0-9 .,:;'"()/_-]*$/;
/** The random ID of an evidence link, a link or a proposal, and nothing else: an "r" and figures inside one are chance. Too short to hold a record's random ID. */
const OTHERS_ID = /^(?:ev|ln|c)-(?!\d{8}$)[0-9a-hjkmnp-tv-z]{8}$/;
function namesUnshown(raw: string, { shownIds: shown, random, held }: NoteIndex): boolean {
  if (!shown || NO_R.test(raw) || OTHERS_ID.test(raw)) return false;
  const forms = idForms(raw), shownAs = lessTags(raw);
  if (shownAs) for (const f of idForms(shownAs)) forms.add(f);
  if (namesRandom(forms, random) || (held && namesRandom(forms, held))) return true;
  for (const f of forms) {
    const t = f.toLowerCase();
    if (runInto(t, (id) => !shown.has(`r-${id}`))) return true;
    for (const [, before, gap, first, rest, after] of t.replace(WRITTEN, (all, id) => (shown.has(`r-${id}`) ? "x" : all)).matchAll(NUMBERED)) {
      // Run into another ID before it, or into letters after it, a dash still makes it an ID.
      if (before && gap && !DASH.test(gap)) continue;
      const more = rest.match(/\d+/g) ?? [];
      if (after && !more.length && !DASH.test(gap)) continue;
      let id = first, met = shown.has(`r-${id}`);
      if (first.length >= 3 && !met) return true;
      if (after && met) more.pop(); // "r-0001 2nd page"
      // Broken up: read on until it is long enough to be one, and past a shown one while it could still be another.
      for (const next of more) {
        id += next;
        if (shown.has(`r-${id}`)) met = true;
        else if (met && id.length <= LONGEST) return true;
      }
      if (id.length >= 3 && !met) return true;
    }
    for (const [, gap, body] of t.matchAll(RANDOMLY)) {
      const id = body.replace(/[^0-9a-z]/g, "");
      if (/^\d+$/.test(id) || /^\d{3,}[^0-9a-z]/.test(body) || shown.has(`r-${id}`)) continue; // a number is looked at above
      const whole = id.length === body.length;
      if (whole ? gap || /\d/.test(id) : DASH.test(gap) || (gap && /\d/.test(id))) return true;
    }
  }
  return false;
}

/** Does a note, or other free text of a row, mention something hidden, or name an ID that isn't a shown record's? */
export const overlaps = (note: string, idx: NoteIndex): boolean => namesUnshown(note, idx) || mentions(note, idx);
function mentions(note: string, idx: NoteIndex): boolean {
  const s = spelledOut(note);
  if (overlapsAs(plain(spaced(s)), idx)) return true;
  // Every part is looked at, however many there are.
  const parts = oddParts(s, idx.titles.reduce((n, t) => Math.max(n, t.split(" ").length), W) + 1);
  const one = { ...idx, titles: idx.titles.filter((t) => !t.includes(" ")) };
  const more = { ...idx, titles: idx.titles.filter((t) => t.includes(" ")) };
  return parts.some((part) =>
    [bare(part), spaced(part)].some((x) => overlapsAs(plain(x), idx) || overlapsAs(plain(folded(x)), more) || titleIn(plain(foldedAlone(x)), one.titles)) ||
    ((m) => titleAcross(m, idx) || titleAcross(folded(m), more) || titleAcross(foldedAlone(m), one))(marked(part)));
}
/** The word each run of eight begins with: elsewhere in a text none need be looked for. */
const BEGIN = new WeakMap<Set<string>, Set<string>>();
function beginnings(runs: Set<string>): Set<string> {
  let b = BEGIN.get(runs);
  if (!b) BEGIN.set(runs, (b = new Set([...runs].map((r) => r.slice(0, r.indexOf(" "))))));
  return b;
}
const titleIn = (n: string, titles: string[]) => ((padded) => titles.some((t) => padded.includes(` ${t} `)))(` ${n} `);
function overlapsAs(n: string, idx: NoteIndex): boolean {
  if (titleIn(n, idx.titles)) return true;
  const w = n.split(" ");
  if (numberIn(w, idx.numbers) || sumIn(w, idx.sums ?? [])) return true;
  const begin = beginnings(idx.runs);
  if (begin.size) for (let i = 0; i + 8 <= w.length; i++) if (begin.has(w[i]) && idx.runs.has(w.slice(i, i + 8).join(" "))) return true;
  return windows(n, (h, i) => idx.hashes.has(h) && idx.chars.includes(n.slice(i, i + W)));
}
/** A title in a text whose unseen characters stand for nothing in one place and for a space in another. */
function titleAcross(m: string, idx: NoteIndex): boolean {
  if (!m.includes("\u0001")) return false;
  const n = plain(m);
  const tight = n.replace(/[ \u0001]/g, "");
  return idx.titles.some((t) => tight.includes(t.replaceAll(" ", "")) && new RegExp(`(?:^|[ \u0001])${t.split(" ").map((w) => Array.from(w).join("\u0001*")).join("[ \u0001]+")}(?:$|[ \u0001])`, "u").test(n));
}

/** The texts of a record that count as its words for the gate: every string it holds except its id and the bookkeeping fields. */
export function recordTexts(r: Record<string, unknown>): string[] {
  const skip = new Set(["id", "kind", "subtype", "visibility", "status", "held", "media", "source", "notes", "note_override", "found_in", "follows"]);
  const out: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  for (const [k, v] of Object.entries(r)) if (!skip.has(k) && k !== "title") walk(v);
  return out;
}

/** A short fingerprint of a record's notes: an override holds for exactly these notes, so any edit voids it. Not a secret, and it quotes nothing. */
export function notesPrint(notes: unknown): string {
  return printOf(Array.isArray(notes) ? notes.map((n) => [String((n as { date?: unknown })?.date ?? ""), String((n as { note?: unknown })?.note ?? "")]) : []);
}
function printOf(v: unknown): string {
  const s = JSON.stringify(v);
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0;
  }
  return `${s.length.toString(16)}-${h1.toString(16).padStart(8, "0")}${h2.toString(16).padStart(8, "0")}`;
}

/**
 * A merge's own note names the record that went, which may have been private; once it is gone, nothing says whether it was (MW-OVS-039).
 * So the note is the owner's alone: no published page, shared copy or session without the private records is given it.
 */
const MERGE_NOTE = /^\s*\S+ merged into this record: the same thing twice \([^)\s]*\)\.?\s*$/;
export function lessMerges<T extends Record<string, unknown>>(r: T): T {
  if (!Array.isArray(r.notes)) return r;
  const notes = (r.notes as { note?: unknown }[]).filter((n) => !(typeof n?.note === "string" && MERGE_NOTE.test(n.note)));
  if (notes.length === r.notes.length) return r;
  const { notes: _notes, ...rest } = r;
  return (notes.length ? { ...rest, notes } : rest) as T;
}

/** The kinds of row whose free text is gated, and which of their fields that is (Andrew, 2026-12-21: gated the same way as notes). */
export type Gated = "record" | "question" | "evidence" | "bothstand" | "entity" | "link" | "museum";
export const QUESTION_FIELDS = ["title", "what_we_know", "what_we_dont", "what_might_answer_it", "evidence_needed"] as const;
export function freeText(kind: Gated, row: Record<string, unknown>): string[] {
  const notesOf = (v: unknown) => (Array.isArray(v) ? v.map((n) => (n as { note?: unknown })?.note).filter((x): x is string => typeof x === "string") : []);
  // A merge's own note is given to no one but the owner (lessMerges), so it has nothing to clear.
  if (kind === "record") return notesOf(row.notes).filter((n) => !MERGE_NOTE.test(n));
  // A Both Stand entry's history notes, and its settling note, which is published with it.
  if (kind === "bothstand") return [...notesOf(row.history), ...(typeof row.settled_note === "string" ? [row.settled_note] : [])];
  if (kind === "evidence") return typeof row.note === "string" ? [row.note] : [];
  if (kind !== "question") return []; // an entity's notes are left out one by one, and the others have none
  return QUESTION_FIELDS.map((k) => row[k]).filter((x): x is string => typeof x === "string");
}
/** The fingerprint an override is made for: exactly this free text, so any edit voids it. A record's is its notes' (dates and words). */
export const rowPrint = (kind: Gated, row: Record<string, unknown>): string => (kind === "record" ? notesPrint(row.notes) : printOf(freeText(kind, row)));
/** Does any of this row's free text overlap (the override aside)? */
export const rowOverlaps = (kind: Gated, row: Record<string, unknown>, idx: NoteIndex): boolean => freeText(kind, row).some((t) => overlaps(t, idx));
/** What of each kind of row is nothing but the record it points at, which is judged where it is followed. */
const POINTERS: Record<Gated, string[]> = { record: ["found_in"], question: ["last_known_source"], evidence: ["record"], bothstand: [], entity: ["anchors"], link: ["from", "to"], museum: [] };
/** Every record a row points at, by ID, whatever comes after its "#". */
export function pointsTo(kind: Gated, r: Record<string, unknown>): string[] {
  const rows = (v: unknown, key: string) => (Array.isArray(v) ? v : [v]).map((x) => (x as Record<string, unknown> | null | undefined)?.[key]);
  return [...POINTERS[kind].map((k) => r[k]), ...rows(r.claim, "span"), ...rows(r.claim_a, "span"), ...rows(r.claim_b, "span"), ...rows(r.resolution_cites, "span"), ...rows(r.cites, "span"), ...rows(r.aliases, "sources")]
    .flat().flatMap((x) => (typeof x === "string" ? /^(?:plate:)?(r-[0-9a-z]+)(?:#|$)/i.exec(x)?.[1] ?? [] : []));
}
/** What of each kind of row isn't read as its words: never published, checked as free text above, or read in its own way below. */
const NOT_WORDS: Record<Gated, string[]> = {
  record: ["id", "notes", ...POINTERS.record, "follows", "source", "capture_provenance", "media", "passages", "fields"],
  question: [...QUESTION_FIELDS, ...POINTERS.question],
  evidence: [...POINTERS.evidence, "note", "claim"],
  bothstand: ["history", "settled_note", "leaning", "released", "sealed_sides", "believed_a", "believed_b", "claim_a", "claim_b", "resolution_cites"],
  entity: ["notes", ...POINTERS.entity, "aliases"],
  link: [...POINTERS.link, "cites"],
  museum: [],
};
/** Never given to a visitor, the family, a phone or a copy, whatever row they are on (`private`: a backstop, since values belong in private/). */
export const NEVER = ["note_override", "private"];
/** Every string in a value, however deep, and the name each is kept under. */
function strings(v: unknown): string[] {
  if (typeof v === "string") return v ? [v] : [];
  if (typeof v === "number") return [String(v)];
  if (Array.isArray(v)) return v.flatMap(strings);
  return v && typeof v === "object" ? Object.entries(v).flatMap(([k, x]) => [k, ...strings(x)]) : [];
}
/** What is left to read of a pointer: nothing of a record's ID, what comes after its "#", and all of one that is no such thing. */
const pointed = (v: unknown): string[] =>
  Array.isArray(v) ? v.flatMap(pointed) : typeof v !== "string" ? strings(v) : /^(?:plate:)?r-[0-9a-z]+(?:#|$)/i.test(v) ? v.split("#").slice(1) : [v];
/** A list of rows that each point at a record (`key`): the pointer is followed elsewhere, and what comes after its "#" is read with the rest. */
const pointing = (v: unknown, key: string): string[] =>
  (Array.isArray(v) ? v : [v]).flatMap((c) => {
    if (!c || typeof c !== "object" || Array.isArray(c)) return strings(c);
    const { [key]: to, ...rest } = c as Record<string, unknown>;
    return [...pointed(to), ...strings(rest)];
  });
/** A file's path, less the shown record's ID its name begins with: "r-0001-2.jpg" is that record's second photograph, not r-00012's. */
export const lessOwnName = (path: string, shown?: Set<string>): string =>
  path.replace(/(^|\/)(r-[0-9a-z]+)(?=[-.][^/]*$)/i, (all, before, id) => (shown?.has(id.toLowerCase()) ? `${before}x` : all));
/**
 * The words a row is published with, beside its free text: every string in it, whatever it is kept under, and those names too (Chief's V2
 * of #134, 2026-12-29: a list of fields to look at always lacked one). Left out are what is never published (a machine's reading, the
 * pack's private fields, `secret`, by name), and what points at a record, which is published only if that record is.
 */
export function publicWords(kind: Gated, r: Record<string, unknown>, secret?: Set<string>): string[] {
  const less = new Set([...NEVER, ...NOT_WORDS[kind]]);
  const out = strings(Object.fromEntries(Object.entries(r).filter(([k]) => !less.has(k))));
  if (kind === "record") {
    const passages = Array.isArray(r.passages) ? r.passages.filter((p) => !(p as { machine_read?: unknown } | null)?.machine_read) : r.passages;
    const fields = r.fields && typeof r.fields === "object" ? Object.fromEntries(Object.entries(r.fields).filter(([k]) => !secret?.has(k))) : r.fields;
    out.push(...strings(passages), ...strings(fields), ...strings(r.media));
  }
  // A note's own words are its free text; what else is kept with it (its date) is read here.
  if (kind === "record" || kind === "entity") out.push(...(Array.isArray(r.notes) ? r.notes.flatMap((n) => (n && typeof n === "object" ? strings({ ...n, note: undefined }) : strings(n))) : strings(r.notes)));
  for (const k of POINTERS[kind]) out.push(...pointed(r[k]));
  if (kind === "evidence") out.push(...pointing(r.claim, "span"));
  if (kind === "bothstand") out.push(...[r.claim_a, r.claim_b, r.resolution_cites].flatMap((c) => pointing(c, "span")));
  if (kind === "link") out.push(...pointing(r.cites, "span"));
  if (kind === "entity") out.push(...pointing(r.aliases, "sources"));
  return out;
}
/** The fingerprint of an override that covers a row's words as well as its free text: an edit of either voids it. */
export const wordsPrint = (kind: Gated, r: Record<string, unknown>, secret?: Set<string>): string => `${rowPrint(kind, r)}+${printOf(publicWords(kind, r, secret))}`;
/** Does a file's name name an ID that isn't a shown record's? */
export const nameNamed = (file: string, idx: NoteIndex): boolean => namesUnshown(lessOwnName(file, idx.shownIds), idx) || givesValue(lessOwnName(file, idx.shownIds).replace(/^.*\//, "").replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[_%]+/g, " "), idx);
/** What a machine noted of where a record came from, less whatever names an ID that isn't a shown record's: nobody typed it, so it goes and the record stays. */
export function lessNamed<T>(v: T, idx: NoteIndex): T | undefined {
  if (typeof v === "string") return namesUnshown(v, idx) || (!/^(?:sha256:)?[0-9a-f]{32,}$/.test(v) && givesValue(v, idx)) ? undefined : v;
  if (Array.isArray(v)) return v.map((x) => lessNamed(x, idx)).filter((x) => x !== undefined) as T;
  if (!v || typeof v !== "object") return v;
  return Object.fromEntries(Object.entries(v).flatMap(([k, x]) => { const y = namesUnshown(k, idx) ? undefined : lessNamed(x, idx); return y === undefined ? [] : [[k, y]]; })) as T;
}
/** Written by the machine, not typed: where it came from, and the passage a plate follows on its page. */
export const SOURCES = ["source", "capture_provenance", "follows"] as const;
export function lessSources<T extends Record<string, unknown>>(r: T, idx: NoteIndex): T {
  const less = Object.fromEntries(SOURCES.filter((k) => k in r).map((k) => [k, lessNamed(r[k], idx)]));
  return Object.keys(less).every((k) => JSON.stringify(less[k]) === JSON.stringify(r[k])) ? r : { ...r, ...less };
}
/** Did the owner publish anyway, for exactly this text? */
export function overridden(kind: Gated, row: Record<string, unknown>, secret?: Set<string>): boolean {
  const o = row.note_override as { notes?: unknown } | undefined;
  return !!o && typeof o === "object" && (o.notes === rowPrint(kind, row) || o.notes === wordsPrint(kind, row, secret));
}
/** Cleared for everyone who may see the row: nothing overlaps, or the owner overrode for exactly this free text. */
export const rowCleared = (kind: Gated, row: Record<string, unknown>, idx: NoteIndex): boolean => !rowOverlaps(kind, row, idx) || overridden(kind, row, idx.secret);
/**
 * Do a row's own words name an ID that isn't a shown record's (Andrew, 2026-12-28: held back as notes are)? Only an
 * override that covers the words clears them. It needs no key: which records are shown is committed.
 */
export const wordsCleared = (kind: Gated, r: Record<string, unknown>, idx: NoteIndex): boolean =>
  !(publicWords(kind, { ...r, ...(kind === "record" ? { media: undefined } : {}) }, idx.secret).some((t) => namesUnshown(t, idx) || givesValue(t, idx)) || (kind === "record" && strings(r.media).some((t) => nameNamed(t, idx)))) || (r.note_override as { notes?: unknown } | null | undefined)?.notes === wordsPrint(kind, r, idx.secret);
/**
 * The shown records that stay off the site for what their notes or words mention, and the index with them counted as not shown (Andrew,
 * 2026-12-28), so one that names such a record stays off too, and so on until nothing changes. `except` is a record about to be shown.
 */
export function heldBack(records: Record<string, unknown>[], idx: NoteIndex, except?: string): { held: Set<string>; idx: NoteIndex } {
  const held = new Set<string>();
  let now = idx, left = records.filter((r) => String(r.id) !== except && !!idx.shownIds?.has(String(r.id).toLowerCase()));
  for (;;) {
    const more = left.filter((r) => !recordCleared(r, now)).map((r) => String(r.id));
    if (!more.length) return { held, idx: held.size ? { ...now, ids: startsOf([...idx.ids.whole, ...[...held].map(tightId)]) } : now }; // on a page too
    for (const id of more) held.add(id);
    left = left.filter((r) => !held.has(String(r.id)));
    const low = [...held].map((x) => x.toLowerCase());
    now = { ...idx, shownIds: new Set([...idx.shownIds!].filter((x) => !low.includes(x))), held: randomOf(low) };
  }
}
/**
 * Cleared for a reader the gate can't fully judge for: a session (or a copy it asks for) without the vault's key while a vault exists, so
 * the sealed words (photographs' words, face names, the private register) are out of reach (Andrew, 2026-12-21: fail closed). Only a row
 * with no free text passes, or one the owner overrode for exactly this free text. `keyless` false is `rowCleared`.
 */
export function clearedFor(kind: Gated, row: Record<string, unknown>, idx: () => NoteIndex, keyless: boolean): boolean {
  if (!keyless) return rowCleared(kind, row, idx());
  return !freeText(kind, row).length || overridden(kind, row, idx().secret);
}
/** Is this record cleared for everyone who may see it: its notes and its words, or the owner overrode for exactly these. */
export const recordCleared = (r: Record<string, unknown>, idx: NoteIndex): boolean => rowCleared("record", r, idx) && wordsCleared("record", r, idx);

/** What a visitor may not see: marked private, or unverified with no visibility of its own (as the published site rules it). */
export const visitorHidden = (r: Record<string, unknown>) => r.visibility === "private" || (r.visibility === undefined && r.status !== "verified" && r.status !== "not-held");
/** A Both Stand entry visitors never see: not released, or with a side sealed. Its words count as hidden. */
export const hiddenEntry = (b: Record<string, unknown>) =>
  b.released !== true || (Array.isArray(b.sealed_sides) && b.sealed_sides.length > 0) || [b.claim_a, b.claim_b].some((c) => String((c as { span?: unknown } | undefined)?.span ?? "").startsWith("sealed:"));

/** Each value in what a record keeps private, however deep: a string or a number. */
export function privateValues(v: unknown): string[] {
  if (typeof v === "string") return v.trim() ? [v] : [];
  if (typeof v === "number") return [String(v)];
  if (Array.isArray(v)) return v.flatMap(privateValues);
  return v && typeof v === "object" ? Object.values(v).flatMap(privateValues) : [];
}
/**
 * Everything the gate checks free text against, from what is committed: the hidden records' titles, IDs and words, every record's private
 * values (its `private` key and the pack's private fields, by name), and the unpublished Both Stand entries' titles and words. `also`
 * adds records to treat as hidden, `gone` the IDs retired. Sealed words (in private/) are added by whoever holds the key.
 */
export function committedHidden(records: Record<string, unknown>[], opts: { bothStand?: Record<string, unknown>[]; secret?: Set<string>; also?: Set<string>; gone?: string[] } = {}): HiddenText {
  const rows = records.filter((r) => visitorHidden(r) || !!opts.also?.has(String(r.id)));
  const kept = new Set(rows);
  const entries = (opts.bothStand ?? []).filter(hiddenEntry);
  const secretOf = (r: Record<string, unknown>) => [r.private, ...Object.entries((r.fields as Record<string, unknown> | undefined) ?? {}).filter(([k]) => opts.secret?.has(k)).map(([, v]) => v)];
  return {
    titles: [...[...rows, ...entries].map((r) => String(r.title ?? "")), ...records.flatMap((r) => privateValues(secretOf(r)))],
    texts: [...rows.flatMap(recordTexts), ...records.flatMap((r) => recordTexts({ x: secretOf(r) })), ...entries.flatMap((b) => recordTexts({ ...b, claim_a: undefined, claim_b: undefined, history: undefined }).concat(freeText("bothstand", b)))],
    shownIds: records.filter((r) => !kept.has(r)).map((r) => String(r.id)),
    hiddenIds: rows.map((r) => String(r.id)),
    goneIds: opts.gone,
    secret: opts.secret,
    values: records.flatMap((r) => privateValues(secretOf(r))),
  };
}
/** Two lists of hidden text as one. A record counts as shown only where every list that knows of records shows it. */
export function joinHidden(...h: HiddenText[]): HiddenText {
  const known = h.flatMap((x) => (x.shownIds ? [new Set(x.shownIds)] : []));
  return { titles: h.flatMap((x) => x.titles), texts: h.flatMap((x) => x.texts), shownIds: known.length ? [...known[0]].filter((id) => known.every((k) => k.has(id))) : undefined, hiddenIds: h.flatMap((x) => x.hiddenIds ?? []), goneIds: h.flatMap((x) => x.goneIds ?? []), secret: new Set(h.flatMap((x) => [...(x.secret ?? [])])), values: h.flatMap((x) => x.values ?? []), names: h.flatMap((x) => x.names ?? []) };
}

/** A hand-written text file bigger than this isn't read: it is refused by name, never passed over. */
export const SCAN_LIMIT = 8 << 20;
/** Photographs, sound, film, fonts, PDFs and packed files, by name, and how each kind begins. A file is one only if both say so. */
const MEDIA_NAME = /\.(?:jpe?g|png|gif|webp|avif|hei[cf]|bmp|tiff?|ico|mp[34]|m4[av]|mov|dng|cr[23]|nef|arw|psd|3gp|webm|mkv|avi|og[agv]|opus|flac|aac|wav|woff2?|ttf|otf|ttc|pdf|zip|gz|tgz|docx|xlsx|pptx|epub|odt|ods|wasm|glb)$/i;
const MEDIA_START = /^(?:\xff\xd8\xff|\x89PNG|GIF8|RIFF|BM|II\*\0|MM\0\*|\0\0\x01\0|[^]{4}(?:ftyp|moov|mdat|wide|free|skip)|\x1a\x45\xdf\xa3|OggS|ID3|\xff[\xe0-\xff]|fLaC|8BPS|wOFF|wOF2|\0\x01\0\0|true|OTTO|ttcf|%PDF|PK\x03\x04|\x1f\x8b|\0asm|glTF)/;
export const isMedia = (name: string, start: Uint8Array) => MEDIA_NAME.test(name) && MEDIA_START.test(Array.from(start.subarray(0, 12), (c) => String.fromCharCode(c)).join(""));

/**
 * What can be read in a photograph, a film or another packed file as it lies there: words in its details, or put after its end (Duet's V2 of
 * #137). Chance gives a few short runs of letters, so only longer ones count.
 */
export function wordsInside(b: Uint8Array, least = 8): string {
  const out: string[] = [], plain = (c: number) => c >= 0x20 && c <= 0x7e;
  const text = new TextDecoder("latin1");
  // Read by hand: a film is far longer than a pattern can be matched over.
  for (let i = 0; i < b.length; ) {
    if (!plain(b[i])) { i++; continue; }
    let end = i + 1;
    if (b[end] === 0) { // two bytes a letter
      while (end + 1 < b.length && plain(b[end + 1]) && b[end + 2] === 0) end += 2;
      if (end - i >= 2 * least - 1) out.push(text.decode(b.subarray(i, end)).replaceAll("\0", ""));
    } else {
      while (end < b.length && plain(b[end])) end++;
      if (end - i >= least) out.push(text.decode(b.subarray(i, end)));
      if (b[end] === 0 && plain(b[end + 1] ?? 0) && b[end + 2] === 0) end--; // its last letter may begin wide ones
      if (end === i) end++;
    }
    i = end;
  }
  return out.join("\n");
}

/** What a picture's file says beside the picture: its details, however short or packed, then whatever else can be read in it. */
export function insidePicture(b: Uint8Array): string {
  const out = [wordsInside(b)], at4 = (i: number) => String.fromCharCode(...b.subarray(i, i + 4));
  if (at4(0) === "\x89PNG") for (let at = 8; at + 12 <= b.length; ) {
    const size = ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0, type = at4(at + 4), data = b.subarray(at + 8, at + 8 + size);
    if (type !== "IDAT" && type !== "fdAT") {
      out.push(wordsInside(data, 3));
      // Packed words, or a packed profile: from where its packing starts.
      if (type === "zTXt" || type === "iTXt" || type === "iCCP") for (let i = data.indexOf(0); i >= 0 && i < Math.min(data.length, 400); i++) if ((data[i] & 15) === 8 && ((data[i] << 8) | (data[i + 1] ?? 0)) % 31 === 0) {
        try { const open = inflateSync(data.subarray(i), { maxOutputLength: SCAN_LIMIT }); out.push(type === "iCCP" ? wordsInside(open, 3) : textsOf(open).join("\n")); break; } catch { /* not where it starts */ }
      }
    }
    at += 12 + size;
  }
  if (b[0] === 0xff && b[1] === 0xd8) for (let at = 2; at + 4 <= b.length && b[at] === 0xff && b[at + 1] !== 0xda && b[at + 1] !== 0xd9; ) {
    if (b[at + 1] === 0xff) { at++; continue; }
    const end = at + 2 + ((b[at + 2] << 8) | b[at + 3]);
    if (end <= at + 3) break;
    if (b[at + 1] >= 0xe0) out.push(wordsInside(b.subarray(at + 4, end), 3));
    at = end;
  }
  return out.join("\n");
}
/** The bytes that a run of base64 stands for. */
const unpacked = (s: string): Uint8Array => { try { return Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/").replace(/[^A-Za-z0-9+/]/g, "")), (c) => c.charCodeAt(0)); } catch { return new Uint8Array(0); } };
/** A run of base64, whole; and one written in pieces, over several lines or joined with +. */
const PACKED = /[A-Za-z0-9+/_-]{8,}/g;
const JOIN = /(?:[\t\r\n]|\\[nr]|["'`]\s*\+\s*["'`])+/y, PIECE = /[A-Za-z0-9+/_-]{2,}/y;
/** Each run written in pieces, put together. One pass, from piece to piece: a pattern for the whole started again at every letter of a long picture. */
function pieced(text: string): string[] {
  const out: string[] = [], first = new RegExp(PACKED.source, "g");
  for (let m; (m = first.exec(text)); ) {
    const run = [m[0]];
    for (;;) {
      JOIN.lastIndex = first.lastIndex;
      if (!JOIN.test(text)) break;
      PIECE.lastIndex = JOIN.lastIndex;
      const next = PIECE.exec(text);
      if (!next) break;
      run.push(next[0]); first.lastIndex = PIECE.lastIndex;
    }
    if (run.length > 1) out.push(run.join(""));
  }
  return out;
}
const SIXTY_FOUR = new Uint8Array(128).fill(255);
"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/".split("").forEach((c, i) => { SIXTY_FOUR[c.charCodeAt(0)] = i; });
SIXTY_FOUR[45] = 62; SIXTY_FOUR[95] = 63;
/** Would a short run open as words? Nearly every long name in a script opens as noise, told by its first few bytes, without unpacking it. */
function opensAsWords(r: string): boolean {
  for (let i = 0; i + 4 <= r.length; i += 4) {
    const n = (SIXTY_FOUR[r.charCodeAt(i)] << 18) | (SIXTY_FOUR[r.charCodeAt(i + 1)] << 12) | (SIXTY_FOUR[r.charCodeAt(i + 2)] << 6) | SIXTY_FOUR[r.charCodeAt(i + 3)];
    for (const c of [n >> 16, (n >> 8) & 255, n & 255]) if ((c < 32 && c !== 9 && c !== 10 && c !== 13 && c !== 0) || c === 127) return false;
  }
  return true;
}
/** What packed bytes in a page say: their text if they are text, else what can be read in them. */
function packedWords(b: Uint8Array): string[] {
  if (!b.length) return [];
  let odd = 0;
  for (const c of b) if (c < 9 || (c > 13 && c < 32) || c > 126) odd++;
  const says = odd * 4 > b.length ? [insidePicture(b)] : textsOf(b);
  return says.filter((t) => /[\p{L}\p{N}]{3}/u.test(t));
}

/**
 * The texts a file may be read as. Plain UTF-8 is one. A file with a zero byte, a UTF-16 mark at its start, or bytes that aren't UTF-8 is
 * read as UTF-16 both ways round and as Western text too; so is one that names its own encoding, in that. A zero byte alone never makes a
 * file "not text" (a browser passes over one in a page).
 */
export function textsOf(b: Uint8Array): string[] {
  const as = (label: string, bytes = b) => { try { return [new TextDecoder(label).decode(bytes)]; } catch { return []; } };
  let odd = b.includes(0);
  if (!odd) try { new TextDecoder("utf-8", { fatal: true }).decode(b); } catch { odd = true; }
  const out = as("utf-8");
  const named = /(?:charset|encoding)\s*=\s*["']?\s*([\w:.-]{2,40})/i.exec(out[0]?.slice(0, 4096) ?? "")?.[1]?.toLowerCase();
  if (named && !/^utf-?8$/.test(named)) out.push(...as(named));
  if (odd) {
    const swapped = new Uint8Array(b.subarray(0, b.length & ~1)); // a copy: a Buffer's own slice would change the file's bytes
    for (let i = 0; i < swapped.length; i += 2) { const x = swapped[i]; swapped[i] = swapped[i + 1]; swapped[i + 1] = x; }
    out.push(...as("utf-16le"), ...as("utf-16le", swapped), ...as("windows-1252"));
  }
  return [...new Set(out)];
}

/** What a JSON file says once it is read as JSON, where "\\u0051" is a Q: every name and every string in it. Nothing if it isn't JSON. */
function jsonWords(name: string, text: string): string[] {
  if (!/\.(?:json|geojson|jsonld|webmanifest)$/i.test(name)) return [];
  const out: string[] = [];
  const walk = (x: unknown): void => {
    if (typeof x === "string" || typeof x === "number") out.push(String(x));
    else if (Array.isArray(x)) x.forEach(walk);
    else if (x && typeof x === "object") for (const [k, y] of Object.entries(x)) { out.push(k); walk(y); }
  };
  try { walk(JSON.parse(text)); } catch { return []; }
  return out.length ? [out.join("\n")] : [];
}

/**
 * Hand-written files as a browser shows them (MW-OVS-041). Read as typed, a private title came apart at a tag inside a word (Quill<b></b>feather),
 * at a letter or a space spelled by name (L&eacute;a, The&nbsp;Mill), in a link's address (The%20Mill), or stood written backwards; and the
 * page showed it whole. So a file is also read as it is shown. It reads a page;
 * it doesn't run one.
 */
/** Every name HTML has for a letter, a digit or a character no reader sees; the letters of the mathematical alphabets are read by rule. */
const LETTERS = new Map((
  "AElig Æ Aacute Á Abreve Ă Acirc Â Acy А Agrave À Alpha Α Amacr Ā Aogon Ą ApplyFunction \u2061 Aring Å Atilde Ã Auml Ä Bcy Б Bernoullis ℬ Beta Β Breve \u02d8 CHcy Ч Cacute Ć " +
  "CapitalDifferentialD ⅅ Cayleys ℭ Ccaron Č Ccedil Ç Ccirc Ĉ Cdot Ċ Cedilla \u00b8 Chi Χ DD ⅅ DJcy Ђ DScy Ѕ DZcy Џ Dcaron Ď Dcy Д Delta Δ DiacriticalAcute \u00b4 DiacriticalDot \u02d9 " +
  "DiacriticalDoubleAcute \u02dd DiacriticalTilde \u02dc DifferentialD ⅆ Dot \u00a8 DotDot \u20dc DoubleDot \u00a8 DownBreve \u0311 Dstrok Đ ENG Ŋ ETH Ð Eacute É Ecaron Ě Ecirc Ê Ecy Э Edot Ė " +
  "Egrave È Emacr Ē Eogon Ę Epsilon Ε Eta Η Euml Ë ExponentialE ⅇ Fcy Ф Fouriertrf ℱ GJcy Ѓ Gamma Γ Gammad Ϝ Gbreve Ğ Gcedil Ģ Gcirc Ĝ Gcy Г Gdot Ġ HARDcy Ъ Hacek ˇ Hcirc Ĥ HilbertSpace ℋ " +
  "Hstrok Ħ IEcy Е IJlig Ĳ IOcy Ё Iacute Í Icirc Î Icy И Idot İ Igrave Ì Im ℑ Imacr Ī ImaginaryI ⅈ InvisibleComma \u2063 InvisibleTimes \u2062 Iogon Į Iota Ι Itilde Ĩ Iukcy І Iuml Ï Jcirc Ĵ " +
  "Jcy Й Jsercy Ј Jukcy Є KHcy Х KJcy Ќ Kappa Κ Kcedil Ķ Kcy К LJcy Љ Lacute Ĺ Lambda Λ Laplacetrf ℒ Lcaron Ľ Lcedil Ļ Lcy Л Lmidot Ŀ Lstrok Ł Mcy М Mellintrf ℳ Mu Μ NJcy Њ Nacute Ń Ncaron Ň " +
  "Ncedil Ņ Ncy Н NegativeMediumSpace \u200b NegativeThickSpace \u200b NegativeThinSpace \u200b NegativeVeryThinSpace \u200b NoBreak \u2060 Ntilde Ñ Nu Ν OElig Œ Oacute Ó Ocirc Ô Ocy О Odblac Ő " +
  "Ograve Ò Omacr Ō Omega Ω Omicron Ο Oslash Ø Otilde Õ Ouml Ö OverBar \u203e Pcy П Phi Φ Pi Π Poincareplane ℌ Psi Ψ Racute Ŕ Rcaron Ř Rcedil Ŗ Rcy Р Re ℜ Rho Ρ SHCHcy Щ SHcy Ш SOFTcy Ь " +
  "Sacute Ś Scaron Š Scedil Ş Scirc Ŝ Scy С Sigma Σ THORN Þ TRADE \u2122 TSHcy Ћ TScy Ц Tau Τ Tcaron Ť Tcedil Ţ Tcy Т Theta Θ TripleDot \u20db Tstrok Ŧ Uacute Ú Ubrcy Ў Ubreve Ŭ Ucirc Û Ucy У " +
  "Udblac Ű Ugrave Ù Umacr Ū Uogon Ų Upsi ϒ Upsilon Υ Uring Ů Utilde Ũ Uuml Ü Vcy В VeryThinSpace \u200a Wcirc Ŵ Xi Ξ YAcy Я YIcy Ї YUcy Ю Yacute Ý Ycirc Ŷ Ycy Ы Yuml Ÿ ZHcy Ж Zacute Ź Zcaron Ž " +
  "Zcy З Zdot Ż ZeroWidthSpace \u200b Zeta Ζ aacute á abreve ă acirc â acute \u00b4 acy а aelig æ af \u2061 agrave à alefsym ℵ aleph ℵ alpha α amacr ā angst Å aogon ą aring å atilde ã auml ä " +
  "bcy б bernou ℬ beta β beth ℶ breve \u02d8 cacute ć caron ˇ ccaron č ccedil ç ccirc ĉ cdot ċ cedil \u00b8 chcy ч chi χ circ ˆ circledS \u24c8 complexes ℂ daleth ℸ dblac \u02dd dcaron ď dcy д " +
  "dd ⅆ delta δ die \u00a8 digamma ϝ djcy ђ dot \u02d9 dscy ѕ dstrok đ dzcy џ eacute é ecaron ě ecirc ê ecy э edot ė ee ⅇ egrave è ell ℓ emacr ē eng ŋ eogon ę epsi ε epsilon ε epsiv ϵ eta η " +
  "eth ð euml ë expectation ℰ exponentiale ⅇ fcy ф ffilig ﬃ fflig ﬀ ffllig ﬄ filig ﬁ fjlig fj fllig ﬂ fnof ƒ frac12 ½ frac13 ⅓ frac14 ¼ frac15 ⅕ frac16 ⅙ frac18 ⅛ frac23 ⅔ frac25 ⅖ frac34 ¾ " +
  "frac35 ⅗ frac38 ⅜ frac45 ⅘ frac56 ⅚ frac58 ⅝ frac78 ⅞ gacute ǵ gamma γ gammad ϝ gbreve ğ gcirc ĝ gcy г gdot ġ gimel ℷ gjcy ѓ hairsp \u200a half ½ hamilt ℋ hardcy ъ hbar ℏ hcirc ĥ hslash ℏ " +
  "hstrok ħ iacute í ic \u2063 icirc î icy и iecy е igrave ì ii ⅈ ijlig ĳ imacr ī image ℑ imagline ℐ imagpart ℑ imath ı imped Ƶ incare \u2105 inodot ı integers ℤ iocy ё iogon į iota ι it \u2062 " +
  "itilde ĩ iukcy і iuml ï jcirc ĵ jcy й jmath ȷ jsercy ј jukcy є kappa κ kappav ϰ kcedil ķ kcy к kgreen ĸ khcy х kjcy ќ lacute ĺ lagran ℒ lambda λ lcaron ľ lcedil ļ lcy л ljcy љ lmidot ŀ " +
  "lrm \u200e lstrok ł macr \u00af mcy м micro µ mu μ nacute ń napos ŉ naturals ℕ ncaron ň ncedil ņ ncy н njcy њ nrarrw \u219d\u0338 ntilde ñ nu ν numero \u2116 oS \u24c8 oacute ó ocirc ô ocy о " +
  "odblac ő oelig œ ogon \u02db ograve ò ohm Ω oline \u203e omacr ō omega ω omicron ο order ℴ orderof ℴ ordf ª ordm º oslash ø otilde õ ouml ö pcy п phi φ phiv ϕ phmmat ℳ pi π piv ϖ planck ℏ " +
  "planckh ℎ plankv ℏ primes ℙ psi ψ quaternions ℍ racute ŕ rationals ℚ rcaron ř rcedil ŗ rcy р real ℜ realine ℛ realpart ℜ reals ℝ rho ρ rhov ϱ ring \u02da rlm \u200f sacute ś scaron š " +
  "scedil ş scirc ŝ scy с shchcy щ shcy ш shy \u00ad sigma σ sigmaf ς sigmav ς softcy ь straightepsilon ϵ straightphi ϕ strns \u00af sup1 ¹ sup2 ² sup3 ³ szlig ß tau τ tcaron ť tcedil ţ tcy т " +
  "tdot \u20db theta θ thetasym ϑ thetav ϑ thorn þ tilde \u02dc trade \u2122 tscy ц tshcy ћ tstrok ŧ uacute ú ubrcy ў ubreve ŭ ucirc û ucy у udblac ű ugrave ù umacr ū uml \u00a8 uogon ų upsi υ " +
  "upsih ϒ upsilon υ uring ů utilde ũ uuml ü varepsilon ϵ varkappa ϰ varphi ϕ varpi ϖ varrho ϱ varsigma ς vartheta ϑ vcy в wcirc ŵ xi ξ yacute ý yacy я ycirc ŷ ycy ы yicy ї yucy ю yuml ÿ " +
  "zacute ź zcaron ž zcy з zdot ż zeetrf ℨ zeta ζ zhcy ж zwj \u200d zwnj \u200c "
).trim().split(" ").reduce<[string, string][]>((all, x, i) => (i % 2 ? all[all.length - 1][1] = x : all.push([x, ""]), all), []));
/** The names a browser reads without a semicolon too. */
const LOOSE = "AElig AMP Aacute Acirc Agrave Aring Atilde Auml COPY Ccedil ETH Eacute Ecirc Egrave Euml GT Iacute Icirc Igrave Iuml LT Ntilde Oacute Ocirc Ograve Oslash Otilde Ouml QUOT REG THORN Uacute Ucirc Ugrave Uuml Yacute aacute acirc acute aelig agrave amp aring atilde auml brvbar ccedil cedil cent copy curren deg divide eacute ecirc egrave eth euml frac12 frac14 frac34 gt iacute icirc iexcl igrave iquest iuml laquo lt macr micro middot nbsp not ntilde oacute ocirc ograve ordf ordm oslash otilde ouml para plusmn pound quot raquo reg sect shy sup1 sup2 sup3 szlig thorn times uacute ucirc ugrave uml uuml yacute yen yuml".split(" ").sort((a, b) => b.length - a.length).join("|");
const BY_NAME = new RegExp(`&(?:([A-Za-z][A-Za-z0-9]{1,31});|(${LOOSE}))`, "g");
const SIGNS: Record<string, string> = { amp: "&", AMP: "&", lt: "<", LT: "<", gt: ">", GT: ">", quot: '"', QUOT: '"', apos: "'", num: "#", percnt: "%", bsol: "\\", lpar: "(", colon: ":", comma: ",", semi: ";", sol: "/", equals: "=", NewLine: "\n" };
/** As a browser reads every spelled character. A name for a sign, or for nothing, is spacing, as signs are. */
const shownAs = (s: string) =>
  !s.includes("&") ? s : s.replace(/&#(?:x0*([89][0-9a-f])(?:;|(?![0-9a-f]))|0*(1[2-5]\d)(?:;|(?!\d)))/gi, (all, hex, dec) => {
    const n = hex ? parseInt(hex, 16) : Number(dec);
    return n < 128 || n > 159 ? all : new TextDecoder("windows-1252").decode(Uint8Array.of(n)); // &#146; is an apostrophe, by an old habit every browser keeps
  }).replace(BY_NAME, (_, full, loose) => {
    const name = (full ?? loose) as string;
    return LETTERS.get(name) ?? SIGNS[name] ?? (/^[A-Za-z](?:opf|scr|fr)$/.test(name) ? name[0] : " ");
  }).replace(SPELLED, spelledOut);

const words = (s: string) => new Set(s.split(" "));
/** Tags that start a line of their own. Every other tag, one of the page's own making too, leaves the letters round it together, or may (a picture can have no width). */
const APART = words("address article aside blockquote center details dialog dir div dl dt dd fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 header hgroup li listing main menu nav ol p plaintext pre search section summary ul xmp");
/** These start a line too, but the page is built round them as round any small tag. */
const LIST = words("select");
const LINES = words("legend optgroup option");
/** Tags a page can hold once: anywhere else a browser passes over them. */
const ONCE = words("html head body frame frameset"), PARTS = words("caption col colgroup tbody td tfoot th thead tr"), HEADS = words("h1 h2 h3 h4 h5 h6");
const EMPTY = words("area base basefont bgsound br col embed frame hr img input keygen link meta param source track wbr");
/** Where the look for the tag an end tag belongs to stops. */
const SCOPE = words("applet caption marquee object table td template th");
/** Where the look for a small tag's own start stops. */
const SPECIAL = new Set([...APART, ...SCOPE, "button", "select"].filter((x) => x !== "dialog"));
/** Where a drawing holds a page's own words again. */
const PAGE_IN_DRAWING = words("foreignobject desc title mi mo mn ms mtext annotation-xml");
/** What stands in these isn't drawn there, or is drawn apart from the words round it. */
const HIDES = words("audio canvas datalist math meter object progress rp rt select svg video");
/** Tags that end a drawing when they stand in one. */
const LEAVES = words("b big blockquote body br center code dd div dl dt em embed h1 h2 h3 h4 h5 h6 head hr i img li listing menu meta nobr ol p pre ruby s small span strong strike sub sup table tt u ul var");
/** What looks like a tag or a comment in one of these ends with it. */
const RAW = /^(?:script|style|template|noscript|title|textarea|xmp|iframe|noembed|noframes)$/;
const backwards = (s: string) => Array.from(s).reverse().join("");
/** As a style reads its escapes. */
const styled = (s: string) => (s.includes("\\") ? s.replace(/\\(?:([0-9a-f]{1,6})(?:\r\n|\s)?|([^\n]))/gi, (_, a, b) => (a ? letter(a) : b)) : s);
const TURNS = /(?:bidi|isolate)-override/i;

/** The elements a page's own styles turn round, by the last part of each selector. */
type Turned = { tag: string; ids: string[]; classes: string[] }[];
function turnedBy(css: string): Turned {
  const out: Turned = [];
  const re = new RegExp(TURNS.source, "gi");
  for (let m = re.exec(css); m && out.length < 500; m = re.exec(css)) {
    const before = css.slice(Math.max(0, m.index - 5000), m.index), open = before.lastIndexOf("{");
    if (open < 0) continue;
    const head = before.slice(0, open).replace(/\/\*[^]*?\*\//g, " ");
    for (const one of head.slice(Math.max(head.lastIndexOf("{"), head.lastIndexOf("}"), head.lastIndexOf(";")) + 1).split(",")) {
      const last = one.trim().split(/[\s>+~]+/).pop()!.replace(/\[[^\]]*\]|::?[\w-]+(?:\([^)]*\))?/g, "");
      out.push({ tag: /^[a-z][\w-]*/i.exec(last)?.[0].toLowerCase() ?? "", ids: [...last.matchAll(/#([\w-]+)/g)].map((x) => x[1]), classes: [...last.matchAll(/\.([\w-]+)/g)].map((x) => x[1]) });
    }
  }
  return out;
}
/** A tag's attributes as a browser takes them: a name in another one's value isn't one, and the first of a name counts. */
function attributes(tag: string): Map<string, string> {
  const all = new Map<string, string>();
  if (!/[\s/]/.test(tag)) return all;
  for (const m of tag.replace(/^<[^\s/>]*/, "").replace(/>$/, "").matchAll(/([^\s/][^\s/=]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s]*)))?/g)) {
    const name = m[1].toLowerCase();
    if (!all.has(name)) all.set(name, shownAs(m[2] ?? m[3] ?? m[4] ?? ""));
  }
  return all;
}
const oneLine = (x: string) => x.replace(/[\r\n]+/g, "");
/** The words a browser draws from a tag's attributes. `all`: a picture's too when it names a file, which may not load. */
function drawnFrom(name: string, tag: string, all: boolean): string {
  if (name !== "img" && name !== "input" && name !== "textarea") return "";
  const a = attributes(tag), type = (a.get("type") ?? "").toLowerCase(), hint = a.get("placeholder") ?? "", value = a.get("value") ?? "";
  if (name === "textarea") return hint;
  if (name === "img" || type === "image") return all || !a.get("src") ? a.get("alt") ?? a.get("title") ?? (name === "input" ? value : "") : "";
  if (/^(?:submit|reset|button)$/.test(type)) return value;
  if (/^(?:hidden|checkbox|radio|color|range|file)$/.test(type)) return "";
  // A box of one line holds no line's end, so the words either side of one are drawn together; and a number box holds only a number.
  const held = type === "number" && !Number.isFinite(/^-?(?:\d+|\d*\.\d+)(?:e[-+]?\d+)?$/i.test(value) ? Number(value) : NaN) ? "" : oneLine(value);
  return held ? (type === "password" ? "" : held) : oneLine(hint);
}

/**
 * A page's words without its tags and comments, put together as a browser puts them (HTML's own rules for building a page). An end tag with
 * nothing to end, or a table's tag outside a table, is passed over, so the letters round it stay together; words loose in a table are drawn
 * before it. `mark` stands where a tag was that shows nothing. `turn` says which elements are written backwards: by their own tag, or by a
 * style as well; none if it is left out. `drawnToo`: with the words a browser draws from attributes, and of a list only the choice it shows.
 */
type Open = { name: string; off?: boolean; frame?: boolean; slot?: string[]; at: number; deep: number };
function untagged(s: string, mark: string, turn?: Turned | "own", drawnToo?: "sure" | "all", depth = 0): string {
  const inside: string[] = [];
  let out: string[] = [];
  const frames: { rtl: boolean; hidden: boolean; up: string[]; choices?: { from: number; label: string; chosen: boolean; off: boolean }[]; rows?: number[] }[] = []; // words turned round, or kept apart
  const stack: Open[] = [], places: Open[] = []; // `places`: the open tables, cells and the like, innermost last
  const count = new Map<string, number>(); // how many of each are open
  let formOpen = false, selects = 0, drawn = 0, close = 0; // `close`: open rubies and options, where nothing starts a line
  const flat = /\u202e|&#(?:x0*202e|0*8238)/i.test(s);
  const rtl = () => !!frames.at(-1)?.rtl;
  /** Words, or a mark: loose in a table, they go before it. */
  const place = () => places.findLast((e) => !/^(?:applet|marquee|object)$/.test(e.name));
  const put = (x: string, text = false) => {
    if (!x) return;
    const t = place();
    if (t?.name === "table" && t.deep === frames.length) { if (!text || /\S/.test(x)) t.slot![t.at] += x; }
    else out.push(x);
  };
  const say = (raw: string) => { if (raw) { const x = shownAs(raw); put(frames.length || flat ? x.replace(/[\r\n]+/g, " ") : x, true); } };
  const line = () => put(close ? mark : "\n"), cell = () => void out.push(close ? mark : "\n");
  const pop = () => {
    const e = stack.pop()!;
    count.set(e.name, count.get(e.name)! - 1);
    if (places.at(-1) === e) places.pop();
    if (e.name === "select") selects--;
    if (e.name === "svg" || e.name === "math") drawn--;
    if (e.name === "ruby" || e.name === "option") close--;
    if (e.frame) {
      const f = frames.pop()!, x = out.join("");
      if (!f.choices) out = f.up;
      if (f.choices) {
        // A closed list shows the choice made, or its first one that can be made. An open one shows its rows, the last beside the words round it.
        const made = f.choices.findLastIndex((c) => c.chosen), rows = (f.rows ?? []).map((at, i) => x.slice(at, f.rows![i + 1])).filter((y) => y.trim());
        const n = made >= 0 ? made : f.choices.findIndex((c) => !c.off), c = f.choices[n];
        const own = f.rows && (drawnToo === "all" || made < 0) ? rows.at(drawnToo === "all" ? -1 : 0) : c && (c.label || x.slice(c.from, f.choices[n + 1]?.from));
        inside.push(`\n${x}`); out = f.up;
        return put(`${mark}${(own ?? "").trim()}${mark}`);
      }
      if (f.hidden) { inside.push(`\n${x}`); if (e.name === "details") line(); return; }
      const each = (y: string) => y.split("\n").map(backwards).join("\n");
      const shown = f.rtl ? each(x) : x;
      put(rtl() ? each(shown) : shown);
    }
    if (APART.has(e.name) || LINES.has(e.name)) line();
  };
  const popTo = (n: number) => { while (stack.length > n) pop(); };
  /** The place of the nearest open one of `names`, if nothing in `stop` stands before it. A look further than 300 back finds nothing. */
  const find = (names: Set<string> | string, stop: Set<string>, also = "") => {
    if (typeof names === "string" && !count.get(names)) return -1;
    for (let k = stack.length - 1, n = 0; k >= 0 && n < 300; k--, n++) {
      const x = stack[k].name;
      if (typeof names === "string" ? x === names : names.has(x)) return k;
      if (stop.has(x) || (also && also.includes(` ${x} `))) return -1;
    }
    return -1;
  };
  const inTable = () => { for (let k = places.length - 1; k >= 0; k--) { if (places[k].name === "table") return true; if (places[k].name === "template") return false; } return false; };
  const shut = (tag: string) => !attributes(tag).has("open");
  const opened = (tag: string) => { const a = attributes(tag); return a.has("multiple") || Number(/^\s*\+?(\d+)/.exec(a.get("size") ?? "")?.[1] ?? 0) > 1; };
  const push = (name: string, tag: string) => {
    const e: Open = { name, at: 0, deep: 0 };
    if (drawnToo && name === "select" && !frames.some((f) => f.hidden)) {
      frames.push({ rtl: false, hidden: true, up: out, choices: [], rows: opened(tag) ? [] : undefined }); out = []; e.frame = true;
    } else if (!mark && !frames.some((f) => f.hidden) && (HIDES.has(name) || ((name === "dialog" || name === "details") && shut(tag)))) {
      frames.push({ rtl: false, hidden: true, up: out }); out = []; e.frame = true;
    } else if (turn) {
      const css = tag.includes("=") ? styled(shownAs(tag)) : tag, own = name === "bdo" || TURNS.test(css);
      const byStyle = turn !== "own" && (own && name !== "bdo" || turn.some((r) => (!r.tag || r.tag === name) && r.ids.every((x) => attributes(tag).get("id") === x) && r.classes.every((x) => ` ${(attributes(tag).get("class") ?? "").replace(/\s+/g, " ")} `.includes(` ${x} `))));
      if (own || byStyle) {
        const to = byStyle || (name === "bdo" ? attributes(tag).get("dir")?.toLowerCase() === "rtl" : /\brtl\b/i.test(css));
        if (to !== rtl() && frames.length < 20) { frames.push({ rtl: to, hidden: false, up: out }); out = []; e.frame = true; }
      }
    }
    stack.push(e);
    count.set(name, (count.get(name) ?? 0) + 1);
    if (SCOPE.has(name)) places.push(e);
    if (name === "select") selects++;
    if (name === "svg" || name === "math") drawn++;
    if (name === "ruby" || name === "option") close++;
    return e;
  };
  /** The outermost drawing we stand in, or -1: a page's own words may stand in a drawing, and there its rules hold again. */
  const drawing = () => {
    let at = -1;
    for (let k = stack.length - 1, n = 0; drawn && k >= 0 && n < 300; k--, n++) {
      const x = stack[k].name;
      if (x === "svg" || x === "math") at = k;
      else if (!x.startsWith("~")) break;
    }
    return at;
  };
  /** A box to write in can't stand in a list: it ends the list. */
  const outOfList = (name: string) => { if (selects && /^(?:input|textarea|keygen)$/.test(name)) { const k = find("select", SCOPE); if (k >= 0) popTo(k); } };
  const start = (name: string, tag: string) => {
    outOfList(name);
    const d = drawing();
    if (d >= 0 && LEAVES.has(name)) popTo(d);
    else if (d >= 0) {
      put(mark);
      if (!/\/>$/.test(tag)) push(name === "svg" || name === "math" || PAGE_IN_DRAWING.has(name) ? name : `~${name}`, tag);
      return;
    }
    if (ONCE.has(name)) return put(mark);
    if (name === "br" || name === "hr") return line();
    if (PARTS.has(name)) {
      if (!inTable()) return put(mark);
      const to = name === "td" || name === "th" ? words("tr tbody thead tfoot table") : name === "tr" ? words("tbody thead tfoot table") : words("table");
      while (stack.length && !to.has(stack.at(-1)!.name)) pop();
      cell();
      if (stack.at(-1)?.name === "table" && /^t[dhr]$/.test(name)) push("tbody", ""); // the rows a page leaves out
      if (stack.at(-1)?.name !== "tr" && /^t[dh]$/.test(name)) push("tr", "");
      if (!EMPTY.has(name)) push(name, tag);
      return;
    }
    if (EMPTY.has(name)) {
      put(mark);
      const x = drawnToo ? drawnFrom(name, tag, drawnToo === "all") : "";
      if (x) { put(x, true); put(mark); }
      return;
    }
    if (selects && name !== "option" && name !== "optgroup") { const k = name === "select" ? find("select", SCOPE) : -1; if (k >= 0) popTo(k); return put(mark); }
    if (name === "table") {
      const outer = place();
      if (outer?.name === "table") popTo(stack.lastIndexOf(outer));
      const at = out.push("") - 1, slot = out, deep = frames.length;
      cell();
      const e = push(name, "");
      e.slot = slot; e.at = at; e.deep = deep;
      return;
    }
    if (LINES.has(name)) {
      if (name !== "legend" && stack.at(-1)?.name === "option") pop();
      line();
      const list = frames.at(-1)?.choices;
      if (drawnToo && name !== "legend") {
        const a = attributes(tag), label = a.get("label") ?? "";
        const off = a.has("disabled"), group = name === "option" ? find("optgroup", LIST) : -1;
        if (list && name === "option") list.push({ from: out.join("").length, label, chosen: a.has("selected"), off: off || (group >= 0 && !!stack[group].off) });
        if (list) frames.at(-1)!.rows?.push(out.join("").length);
        if (label) { put(label, true); line(); }
        push(name, tag).off = off;
        return;
      }
      return void push(name, tag);
    }
    if (!APART.has(name)) {
      if (/^(?:rb|rt|rtc|rp)$/.test(name) && close) while (/^(?:rb|rt|rtc|rp|p|li|dd|dt)$/.test(stack.at(-1)?.name ?? "") && !(stack.at(-1)!.name === "rtc" && (name === "rt" || name === "rp"))) pop();
      if (name === "button") { const k = find("button", SCOPE); if (k >= 0) popTo(k); }
      put(mark);
      return void push(name, tag);
    }
    if (name === "form") { if (formOpen) return put(mark); formOpen = true; if (place()?.name === "table") return put(mark); }
    const p = find("p", SCOPE, " button ");
    if (p >= 0) popTo(p);
    if (HEADS.has(name) && stack.length && HEADS.has(stack.at(-1)!.name)) pop();
    if (name === "li" || name === "dd" || name === "dt") {
      for (let k = stack.length - 1, n = 0; k >= 0 && n < 300; k--, n++) {
        const x = stack[k].name;
        if (name === "li" ? x === "li" : x === "dd" || x === "dt") { popTo(k); break; }
        if ((APART.has(x) || SCOPE.has(x) || x === "button") && x !== "address" && x !== "div" && x !== "p") break;
      }
    }
    if (name !== "dialog" || mark || !shut(tag)) line();
    push(name, tag);
  };
  const finish = (name: string) => {
    const d = drawing();
    if (d >= 0 && (name === "br" || name === "p")) popTo(d);
    else if (d >= 0) for (let k = stack.length - 1, n = 0; k >= d && n < 300; k--, n++) if (stack[k].name === name || stack[k].name === `~${name}`) { popTo(k); return put(mark); }
    if (name === "br") return line();
    if (name === "p") { const k = find("p", SCOPE, " button "); if (k < 0) line(); else popTo(k); return; }
    if (name === "table" || PARTS.has(name)) {
      const k = find(name, words("table template"));
      if (k < 0) return put(mark);
      popTo(k);
      return cell();
    }
    if (name === "form") {
      const k = find("form", SCOPE);
      formOpen = false;
      if (k < 0) return put(mark);
      if (stack.slice(k + 1).every((e) => /^(?:dd|dt|li|optgroup|option|p|rb|rp|rt|rtc)$/.test(e.name))) return popTo(k);
      count.set("form", count.get("form")! - 1); count.set("-", (count.get("-") ?? 0) + 1);
      stack[k].name = "-"; // taken out from under what is still open in it, so nothing on the page ends here
      return put(mark);
    }
    const k = HEADS.has(name) ? find(HEADS, SCOPE) : APART.has(name) || name === "button" || SCOPE.has(name) || name === "select" ? find(name, SCOPE, name === "li" ? " ul ol " : "") : find(name, SPECIAL);
    if (k >= 0) popTo(k);
    put(mark);
  };

  let i = 0, bang = 0, unclosed = false; // each looks to the end of the file once at most, however many tags it has
  for (;;) {
    const at = s.indexOf("<", i);
    if (at < 0) { say(s.slice(i)); break; }
    say(s.slice(i, at));
    const next = s[at + 1] ?? "";
    if (s.startsWith("<!--", at)) {
      const m = /^<!--(?:-?>)/.exec(s.slice(at, at + 6));
      if (bang >= 0 && bang < at + 4) bang = s.indexOf("--!>", at + 4);
      const a = s.indexOf("-->", at + 4), b = bang;
      const end = m ? at + m[0].length : a < 0 && b < 0 ? s.length : b >= 0 && (a < 0 || b < a) ? b + 4 : a + 3;
      i = end; put(mark); continue;
    }
    if (s.startsWith("<![CDATA[", at) && drawing() >= 0) { i = at + 9; put(mark); continue; }
    if (!/[A-Za-z/!?]/.test(next)) { put("<", true); i = at + 1; continue; }
    // To the tag's own end, by HTML's rules: a ">" in a quoted value isn't it, and a quote opens a value only straight after a name and "=".
    let j = at + 1, quote = "", state = /^<\/?[A-Za-z]/.test(s.slice(at, at + 3)) ? 1 : 5; // 0 before a name, 1 in it, 2 after it, 3 before a value, 4 in one, 5 not a tag: ends at the first ">"
    let own = true; // still in the tag's own name, where "=" is a letter like any other
    for (; j < s.length; j++) {
      const c = s[j], gap = c === " " || c === "\t" || c === "\n" || c === "\r" || c === "\f";
      if (quote) { if (c === quote) { quote = ""; state = 0; } continue; }
      if (c === ">") break;
      if (state === 5 || (own && j === at + 1)) continue;
      if (own) { if (gap || c === "/") { own = false; state = 0; } continue; }
      if (state === 3) { if (!gap) { if ((c === '"' || c === "'") && !unclosed) quote = c; state = 4; } }
      else if (state === 4) { if (gap) state = 0; }
      else if (c === "/") state = 0;
      else if (gap) state = state === 1 ? 2 : state;
      else state = c === "=" && state ? 3 : 1;
    }
    if (j >= s.length && quote) { unclosed = true; j = s.indexOf(">", at); if (j < 0) j = s.length; } // a quote never closed: the tag ends at the first ">", so nothing after it is lost
    const tag = s.slice(at, j + 1), given = /^<\/?([A-Za-z][^\s/>]*)/.exec(tag)?.[1].toLowerCase() ?? "", name = given === "image" && drawing() < 0 ? "img" : given;
    i = j + 1;
    const ends = tag[1] === "/";
    if (!name) put(mark);
    else if (!ends && RAW.test(name) && drawing() < 0) {
      outOfList(name);
      const close = new RegExp(`</${name}(?=[\\s/>])`, "gi");
      close.lastIndex = i;
      const end = close.exec(s)?.index ?? s.length, own = s.slice(i, end);
      name === "xmp" ? line() : put(mark);
      if (name === "xmp" || (name === "textarea" && mark)) put(name === "xmp" ? own : shownAs(own), true); // drawn where it stands, tags and all
      if (name === "textarea" && drawnToo && !own.trim()) { put(drawnFrom(name, tag, true), true); put(mark); }
      else if (/^(?:no|iframe|style|title)/.test(name) && find("option", SCOPE) >= 0) put(own, true);
      if (name === "xmp") line();
      inside.push(`\n${depth < 3 ? untagged(own, mark, turn, drawnToo, depth + 1) : own}`); i = end;
    } else if (ends) finish(name);
    else start(name, tag);
  }
  popTo(0);
  return out.join("") + inside.join("");
}
/** What a direction mark turns round, turned back. */
const turned = (s: string) => (/[\u202e]/.test(s) ? s.replace(/\u202e([^\u202c\n]*)/g, (_, x: string) => backwards(x)) : s);
const letter = (hex: string) => { const n = parseInt(hex, 16); return n > 0 && n <= 0x10ffff && !(n >= 0xd800 && n <= 0xdfff) ? String.fromCodePoint(n) : " "; };
const percent = (s: string) => s.replace(/(?:%[0-9a-f]{2})+/gi, (x) => new TextDecoder().decode(Uint8Array.from(x.slice(1).split("%"), (h) => parseInt(h, 16))));

/** The bytes of an address written with %: every other letter is its own. */
const percentBytes = (s: string): number[] => { const out: number[] = []; for (let i = 0; i < s.length; i++) { const x = s[i] === "%" ? parseInt(s.slice(i + 1, i + 3), 16) : NaN; if (x >= 0) { out.push(x); i += 2; } else out.push(s.charCodeAt(i) & 255); } return out; };

/** Only where one could bring the two parts of a word together: beside a letter, a tag, a quote or a spelled character. */
const FEEDS = /(?<=[\p{L}\p{N}\p{M}\p{Cf}>;"'])(?:[\f\v\u0085]|&#(?:x0*[bcd](?:;|(?![0-9a-f]))|0*1[123](?:;|(?!\d))))+(?=[\p{L}\p{N}\p{M}\p{Cf}<&"'])/giu;

/**
 * Every other way a hand-written file's text may be shown, or read by whoever follows its links. `like` is filled with the readings that are
 * nearly another one in the answer, and which.
 */
export function shownTexts(text: string, depth = 0, like = new Map<string, string>()): string[] {
  const out = new Set<string>();
  const add = (s: string, near?: string) => { if (s !== text && !out.has(s)) { out.add(s); if (near !== undefined) like.set(s, near); } };
  const seen = shownAs(text);
  add(seen);
  // A form feed or a like control character, or a return spelled by number, draws nothing at all in a box or in words set as typed: the page is read without them too.
  const unfed = depth < 3 ? text.replace(FEEDS, "") : text;
  if (unfed !== text) { add(unfed); for (const x of shownTexts(unfed, depth + 1)) add(x); }
  if (text.includes("<")) {
    const css = styled(seen);
    const line = turned(untagged(text, "", "own")), either = untagged(text, "\u200b");
    add(line);
    add(either);
    if (/<(?:ima?ge?|input|textarea|select)\b/i.test(text)) {
      add(turned(untagged(text, "", "own", "all")), line);
      add(untagged(text, "\u200b", undefined, "all"), either);
      add(untagged(text, "\u200b", undefined, "sure"), either);
    }
    if (TURNS.test(css)) add(turned(untagged(text, "", turnedBy(css))));
    if (TURNS.test(css) || /\u202e/.test(seen) || /<bdo\b/i.test(text)) add(backwards(untagged(text, "")));
  } else add(turned(seen));
  if (/%[0-9a-f]{2}/i.test(seen)) add(percent(seen));
  if (seen.includes("\\")) {
    add(seen.replace(/\\(?:u\{([0-9a-f]{1,6})\}|u([0-9a-f]{4})|x([0-9a-f]{2}))/gi, (_, a, b, c) => letter(a ?? b ?? c))); // as a script reads it
    add(seen.replace(/\\([0-9a-f]{1,6})(?:\r\n|\s)?/gi, (_, a) => letter(a))); // as a style does
  }
  if (depth < 3) {
    // A page inside the page: written out in an attribute, or packed into an address.
    const within: string[] = [];
    for (const m of text.matchAll(/\bsrcdoc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)) within.push(shownAs(m[1] ?? m[2] ?? m[3]));
    for (const m of seen.matchAll(/\bdata:([^,"'<>\s]{0,200}),([^"'<>\s)]*)/gi)) {
      // A picture, a font or sound: what its details say, not its bytes read as text.
      if (/^(?:image\/(?!svg)|font\/|audio\/|video\/|application\/(?:font|octet-stream|wasm|pdf|zip))/i.test(m[1])) { if (!/;\s*base64\s*$/i.test(m[1])) within.push(...packedWords(Uint8Array.from(percentBytes(m[2])))); continue; }
      if (!/;\s*base64\s*$/i.test(m[1])) { within.push(percent(m[2])); continue; }
      try { within.push(...textsOf(Uint8Array.from(atob(percent(m[2]).replace(/[^A-Za-z0-9+/]/g, "")), (c) => c.charCodeAt(0)))); } catch { /* not base64: nothing a browser would show */ }
    }
    // Anything else packed as base64, wherever it stands: a script opens it with atob, and a browser passes over the line ends in an address.
    const runs = new Set<string>();
    const look = (t: string) => { for (const m of t.matchAll(PACKED)) runs.add(m[0]); };
    look(seen);
    if (/%[0-9a-f]{2}/i.test(seen)) look(percent(seen));
    for (const run of pieced(seen)) look(run);
    // The short ones are read together, a line each: a script's own long names open as thousands of scraps.
    const scraps: string[] = [];
    for (const r of runs) if (r.length >= 80) within.push(...packedWords(unpacked(r))); else if (opensAsWords(r)) scraps.push(...packedWords(unpacked(r)));
    if (scraps.length) within.push(scraps.join("\n\n"));
    for (const w of within) { out.add(w); for (const x of shownTexts(w, depth + 1)) out.add(x); }
  }
  return [...out];
}

/** Does any other reading of a file's text overlap, where it differs from the text itself (which the caller looks at)? */
function shownAnyWay(text: string, idx: NoteIndex): boolean {
  const known = spelledOut(text), words = 2 * idx.titles.reduce((n, t) => Math.max(n, t.split(" ").length), W);
  const like = new Map<string, string>(), met = new Set<string>(); // the same part in two readings is looked at once
  // Every reading is looked at where it differs from the text, or from another reading that is itself looked at.
  return shownTexts(text, 0, like).some((x) => newParts(like.has(x) ? spelledOut(like.get(x)!) : known, spelledOut(x), words).some((part) => !met.has(part) && !!met.add(part) && (mentions(part, idx) || namesKept(part, idx))));
}

/**
 * The gate over one hand-written file: "clean", "mentions" something hidden, or "unchecked" (text, or a file that can't be told from text,
 * too big to read: whoever asks must refuse it by name). `read(n)` gives its first n bytes, or all of it. A photograph, a film, a font or
 * a packed file is passed over, as before: its words aren't in reach of this gate.
 */
export function scanFile(name: string, size: number, read: (n?: number) => Uint8Array, idx: NoteIndex): "clean" | "mentions" | "unchecked" {
  const start = read(8192);
  if (isMedia(name, start) && (size > SCAN_LIMIT || start.includes(0))) {
    if (size > SCAN_LIMIT || !/\.(?:jpe?g|png|gif|webp)$/i.test(name)) return "clean";
    const t = insidePicture(read());
    return mentions(t, idx) || namesKept(t, idx) ? "mentions" : "clean";
  }
  if (size > SCAN_LIMIT) return "unchecked";
  return textsOf(read()).flatMap((t) => [t, ...jsonWords(name, t)]).some((t) => mentions(t, idx) || namesKept(t, idx) || shownAnyWay(t, idx)) ? "mentions" : "clean";
}
/** What to say of files too big to check. */
export const tooBig = (names: string[]) => `${names.join(", ")} ${names.length === 1 ? "is" : "are"} over 8 MB, too big to check for something kept private`;

/* ── "Show it, no values" (Andrew, 2026-12-29): what it leaves out that "Show it" doesn't ── */

/** The public details that say what a thing is worth. What the pack keeps private (prices, values, numbers, places) goes with neither. */
export const WORTH_FIELDS = ["grader", "grade", "condition_note"] as const;
const NUMBER = "(?:\\p{Nd}|(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|(?:thir|four|fif|six|seven|eigh|nine)teen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred)(?![\\p{L}]))";
/** Grading companies, as they are written on a slab or said. */
const GRADERS = "(?:psa|pcgs|pmg|ngc|anacs|icg|bgs|bvg|bccg|beckett|sgc|cgc|cbcs|csg|hga|tag|gma|ksa|jsa)";
/** The words of a grade that come before its number. */
const MINT = "(?:gem[^\\p{L}\\p{N}]*(?:mint|mt)|near[^\\p{L}\\p{N}]*mint|pristine|mint|nm[^\\p{L}\\p{N}]*mt|nm|ex[^\\p{L}\\p{N}]*mt|vg[^\\p{L}\\p{N}]*ex|vg|ex)";
/** Not a year. */
const PLAIN = `(?!(?:1[5-9]|20)\\p{Nd}{2}(?!\\p{Nd}))${NUMBER}`;
const re = (x: string) => new RegExp(x, "iu");
const WORTH = [
  /\p{Sc}/u, // any currency sign
  /(?<!\p{L})(?:usd|eur|gbp|cad|aud|jpy|chf|mxn|dollars?|bucks?|cents?|euros?|pounds? sterling|pesos?|yen|quid|francs?|thousand|million)(?!\p{L})/iu,
  /\p{Nd}\s*k(?!\p{L})(?!\s*(?:gold|yellow|white|rose))/iu, // 48k, but not 14k gold
  re(`(?<!\\p{L})(?:paid|pays?|costs?|worth|valued?|values|valuation|pric(?:e|es|ed)|insured|apprais(?:ed|al)|estimated?|asking|offer(?:ed|s)?|bids?|hammer(?:ed)?|fetch(?:ed|es|ing)?|reali[sz]ed?|net(?:ted|s)|grossed)(?!\\p{L})[^\\p{Nd}\\n]{0,30}?${NUMBER}`),
  re(`(?<!\\p{L})(?:bought|sold|purchased|acquired|got|get|went|go|goes|had|traded|picked|pick|grabbed|snagged|landed|won|scored|swapped|let|listed|mine|yours|his|hers|ours|theirs|it)(?!\\p{L})[^\\n]{0,60}?(?<!\\p{L})for[^\\p{L}\\p{N}\\n]*(?:about |around |only |just |over |under |nearly |almost |roughly )?${NUMBER}`),
  re(`(?<!\\p{L})(?:bought|sold|purchased|acquired|picked[^\\p{L}\\p{N}\\n]+(?:it |this |that |them |one )?up|got[^\\p{L}\\p{N}\\n]+(?:it|this|that|one)|grabbed|snagged|won)(?!\\p{L})[^\\p{L}\\p{N}\\n]{0,4}(?:it |this |that |them |one )?(?:at |@ ?)?(?:about |around |only |just )?${NUMBER}`),
  re(`(?<!\\p{L})(?:brought|brings?|gave|give|listed)(?!\\p{L})[^\\p{L}\\p{N}\\n]{1,4}(?:me |us |him |her |them |at |about |around |only |just )?\\p{Nd}`),
  re(`${NUMBER}[\\p{Nd},.]*[^\\p{L}\\p{N}\\n]+(?:at|in|on)[^\\p{L}\\p{N}\\n]+(?:an? |the |their )?(?:auction|sale|ebay)(?!\\p{L})`),
  // "cost me a grand", "two grand", "a couple hundred"; not "a grand piano".
  re(`(?:(?<!\\p{L})(?:paid|pays?|costs?|worth|for|asking|fetched|offered|bid|over|under|nearly|about|couple|few|half an?)(?:[^\\p{L}\\p{N}\\n]+\\p{L}{1,8}){0,3}?|${NUMBER}[^\\n\\p{L}]{0,12})[^\\p{L}\\p{N}\\n]+(?:grand|hundred|thou)(?!\\p{L})(?![^\\p{L}\\p{N}\\n]+(?:piano|canyon|old|house|hotel|opening|central|prix|mother|father|parents|rapids|final))`),
  // A grade on its company's scale, either way round and with anything but a letter between them; "graded 8", "an 8 from the graders".
  re(`(?<!\\p{L})${GRADERS}(?!\\p{L})(?:[^\\p{L}\\p{N}\\n]*(?:dna|grade[ds]?|gave|it|this|an?|at|as|gem|mint|mt|nm|ex|xf|ef|au|ms|pr|pf|sp|vg|vf|fine|good|fair|poor|authentic|auto|pristine|f|g|ag)(?!\\p{L})){0,7}[^\\p{L}\\p{N}\\n]*${NUMBER}`),
  re(`(?<!\\p{L})${GRADERS}(?=\\p{Nd})`),
  re(`(?<![\\p{Nd}.])(?:\\p{Nd}{1,2}(?:\\.\\p{Nd})?(?!\\p{Nd})|${NUMBER})[^\\n]{0,24}?(?<!\\p{L})(?:${GRADERS}|graders?|grading|slab(?:bed)?)(?!\\p{L})`),
  re(`(?<!up)grad(?:ed|es?|ing|ers?)(?!\\p{L})[^\\p{Nd}\\n]{0,30}?${PLAIN}`),
  re(`(?<!\\p{L})(?:psa|pcgs|ngc|anacs|bgs|bvg|beckett|sgc|cgc|csg|hga|slab(?:bed)?)(?!\\p{L})[^\\p{Nd}\\n]{0,30}?${PLAIN}`),
  re(`(?<![\\p{Nd}.])\\p{Nd}{1,2}(?:\\.\\p{Nd})?[^\\p{L}\\p{N}\\n]+holder(?!\\p{L})`),
  re(`(?<!\\p{L})(?:gem|mint)[^\\p{L}\\p{N}\\n]+(?:\\p{Nd}{1,2}(?!\\p{Nd})|(?:one|two|three|four|five|six|seven|eight|nine|ten)(?!\\p{L}))`),
  re(`(?<!\\p{L})(?:(?:pr|vf)-?[1-7]\\p{Nd}|proof[^\\p{L}\\p{N}\\n]+(?:[56]\\p{Nd}|70))(?!\\p{Nd})`),
  // "spent 900 on it", "asked for 40", "set me back 900": the number ends what is said, or is for or on something.
  re(`(?<!\\p{L})(?:ask(?:ed|s)?|want(?:ed|s)?|spent|dropped|took|taken|received|declared|reserve|opening|settled|shelled out|forked (?:over|out)|(?:set|ran) (?:me|him|her|us|them) back|ran (?:me|him|her|us|them)|comp(?:s|ed)?|retail(?:s|ed)?|m?srp|books?(?= at)|going rate|sticker|tag says|plus)(?:[^\\p{L}\\p{N}\\n]+(?:for|at|on|is|of|out|home|around|about|only|just|me|him|her|them)){0,3}[^\\p{L}\\p{N}\\n]+${PLAIN}[\\p{Nd},.]*(?=[^\\p{L}\\p{N}]*$|[^\\p{L}\\p{N}\\n]*[.!?;)\\n]|[^\\p{L}\\p{N}\\n]+(?:on|for|at|and|but|then|last) )`),
  re(`${NUMBER}[^\\p{L}\\p{N}\\n]+(?:bones|smackers|clams|big ones|value)(?!\\p{L})`),
  re(`(?<!\\p{L})(?:four|five|six|seven|eight|low|mid|high)[^\\p{L}\\p{N}\\n]+figures?(?!\\p{L})(?![^\\p{L}\\p{N}\\n]+(?:in|on|at|stand|sit|are|were)(?!\\p{L}))`),
  re(`(?<!\\p{L})rs\\.?[^\\p{L}\\p{N}\\n]?\\p{Nd}`),
  /\p{Nd}M(?!\p{L})/u, // 2.5M, but not 2.5 m of cloth
  re(`(?<!\\p{L})${MINT}[^\\p{L}\\p{N}\\n]{0,4}\\p{Nd}{1,2}(?:\\.\\p{Nd})?(?![\\p{L}\\p{N}])`),
  re(`(?<!\\p{L})(?:gem|near)[^\\p{L}\\p{N}\\n]*(?:mint|mt)(?!\\p{L})`),
  /(?<!\p{L})(?:ms|pf|au|xf|ef)[\s-]?[1-7]\p{Nd}(?!\p{N})/iu, // a coin's: MS65
];
const SUMS = WORTH.filter((r) => !/psa|mint|grad|holder|proof|\bms\|/.test(r.source));
/** The ways a text is looked at for what a thing is worth: as written, with every sign between words a space, and as the notes check reads it (tags, look-alike letters, unseen characters). */
function readWorth(text: string): string[] {
  let t = text;
  for (let i = 0; i < 2 && /%[0-9a-f]{2}/i.test(t); i++) t = t.replace(/(?:%[0-9a-f]{2})+/gi, (x) => { try { return decodeURIComponent(x); } catch { return x; } });
  t = t.normalize("NFKC").replace(/[\p{Cf}\p{Mn}]/gu, "").replace(/[\u2010-\u2015]/g, "-");
  const apart = t.replace(/(\p{Ll})(\p{Lu})/gu, "$1 $2"); // "SoldFor900"
  const plain = (x: string) => x.replace(/<[^<>\n]{0,200}>/g, "").replace(/(?:[^\p{L}\p{N}\n]|_)+/gu, " ");
  // Two that differ only in their capitals read the same to every check but "2.5M", which looks for the capital: the one as written stays.
  const seen = new Set<string>();
  return [t, plain(t), plain(apart), ...readings(t)].filter((x) => { const low = x.toLowerCase(); return !seen.has(low) && !!seen.add(low); });
}
/** The last answer, kept: the same words are asked about several times over, one check after another. */
const lately = <T>(make: (text: string) => T) => { let of: string | undefined, was: T; return (text: string): T => { if (text !== of) { was = make(text); of = text; } return was; }; };
const worthReadings = lately(readWorth);
/** Does a text speak of money: a sign, a coin's name, a price paid or asked? (A grade alone doesn't.) */
const saysSum = (text: string): boolean => worthReadings(text).some((t) => SUMS.some((r) => r.test(t)));
/** Does a text say what something is worth: a sum of money, or a grade on its company's scale? Broad on purpose: what is left out by mistake can still be shown with "Show it". */
export function tellsWorth(text: string): boolean {
  return worthReadings(text).some((t) => WORTH.some((r) => r.test(t)));
}
const escaped = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SPOKEN_GRADE = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten"];
/** Words and figures only, with one space between them. */
const flat = (x: unknown) => String(x ?? "").normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}.]+/gu, " ").replace(/\.(?!\p{Nd})/gu, " ").replace(/ +/g, " ").trim();
/** A text's readings, flat, and those of a file name without its ending. */
const flatReadings = lately((text) => [...new Set([...new Set([text, text.replace(/\.[a-z0-9]{1,5}$/i, "")])].flatMap((t) => worthReadings(t)).map(flat))]);
/** What is measured or counted, not graded: "it is 8 inches tall", "taken at 8 in the morning". */
const COUNTED = "(?! (?:inch(?:es)?|feet|foot|cm|mm|years?|months?|weeks?|days?|hours?|minutes?|o clock|am|pm|a m|p m|in the (?:morning|afternoon|evening)|at night)(?!\\p{L}))";
/** A record's own grade, grader and condition note, met in a text however they are put: "came back an 8", "Beckett: 9", the note's words in another order. */
function tellsOwn(r: Record<string, unknown>): (text: string) => boolean {
  const f = (r.fields && typeof r.fields === "object" && !Array.isArray(r.fields) ? r.fields : {}) as Record<string, unknown>;
  const [grader, grade, note] = WORTH_FIELDS.map((k) => flat(f[k]));
  const tests: RegExp[] = [];
  const edge = (x: string) => `(?<![\\p{L}\\p{N}.])${x}(?![\\p{L}\\p{N}]|\\.\\p{Nd})`;
  if (grade) {
    const n = /(?:^| )(\p{Nd}+(?:\.\p{Nd}+)?)$/u.exec(grade)?.[1];
    const whole = n ? SPOKEN_GRADE[Math.floor(Number(n))] : undefined;
    const g = `(?:${[grade, ...(n ? [n] : []), ...(whole ? (Number(n) % 1 ? [`${whole} and a half`, `${whole} point five`, `${Math.floor(Number(n))} and a half`, `${Math.floor(Number(n))} 1 2`] : [whole]) : [])].map(escaped).join("|")})`;
    if (grader) tests.push(re(`${edge(escaped(grader))}[^\\n]{0,40}?${edge(g)}`), re(`${edge(g)}[^\\n]{0,40}?${edge(escaped(grader))}`));
    tests.push(re(`(?<!\\p{L})(?:back|got|as|at|an?|solid|strong|received|earned|scored|rated|is|was|it s) (?:an? |the |solid |strong |perfect )?${edge(g)}${COUNTED}`));
    // "8/10", "eight out of ten", "8 grade"; not 8/10/1952, or an 8 x 10.
    tests.push(re(`${edge(g)} (?:(?:out )?of (?:an? )?)?(?:10|ten)(?![\\p{L}\\p{N}]|\\.\\p{Nd}| \\p{Nd})`), re(`${edge(g)} (?:point )?grade[ds]?(?!\\p{L})`));
    if (/\p{L}/u.test(grade) && grade.length >= 4) tests.push(re(edge(escaped(grade))));
  }
  if (note.length >= 4) tests.push(re(edge(escaped(note))));
  const words = [...new Set(note.match(/\p{L}{4,}/gu) ?? [])];
  return (text) => {
    if (!tests.length) return false;
    return flatReadings(text).some((t) => tests.some((x) => x.test(t)) || (words.length >= 2 && ((has) => words.every((w) => has.has(w)))(new Set(t.split(" ")))));
  };
}
const noValue = (r: Record<string, unknown>) => r.visibility === "public-no-value";
/**
 * A record as "Show it, no values" publishes it, and the parts left out of it ("fields.grade", "caption", "passages"). Any other record is
 * given back as it is. Its own grade and condition note are looked for in its other words too. A title can't be missing, so one that
 * tells is replaced by what kind of thing it is. A photograph whose file name tells isn't published under that name: the desk gives it a
 * neutral one when it shows the item (neutralNames in items.ts), and one that still has it is left out.
 */
export function lessWorth<T extends Record<string, unknown>>(r: T): { row: T; left: string[] } {
  if (!noValue(r)) return { row: r, left: [] };
  const left: string[] = [];
  const own = tellsOwn(r);
  /** Its words, and a field's name with what it holds ("cost": 40). */
  const tells = (v: unknown): boolean =>
    typeof v === "string" ? tellsWorth(v) || own(v) : Array.isArray(v) ? v.some(tells) : !!v && typeof v === "object" && (Object.entries(v).some(([n, x]) => tells(x) || named(n, x)) || together(v));
  /** What is written in parts: { by: "PSA", num: 8 }. */
  const together = (v: object) => { const t = Object.values(v).filter((x) => typeof x === "string" || typeof x === "number").join(" "); return t.length < 400 && (tellsWorth(t) || own(t)); };
  // The words themselves were looked at whole, so what the name adds is at their start: 400 letters and figures is far more than any check reaches.
  const start = (x: string | number) => (typeof x === "string" && x.length > 1000 && !/[<%]/.test(x) ? /^(?:[^\p{L}\p{N}]*[\p{L}\p{N}]){0,400}/u.exec(x)![0] : x);
  const named = (n: string, x: unknown) => tellsWorth(n) || ((typeof x === "string" || typeof x === "number") && tellsWorth(`${n.replaceAll("_", " ")} ${start(x)}`));
  const keep = new Set(["id", "kind", "subtype", "visibility", "rights_holder", "status", "held", "found_in", "follows"]);
  const made = new Set(["model", "tool", "extracted_at", "input_hash", "bytes_hashes"]);
  const row: Record<string, unknown> = { ...r };
  for (const [k, v] of Object.entries(r)) {
    if (keep.has(k) || v === undefined || v === null) continue;
    if (k === "media") {
      // Named for the item, as everything the program saves is, or not a name at all: nothing to look at.
      const plain = (p: unknown) => { const n = String(p).split("/").pop()!; return typeof p !== "string" || (n.startsWith(String(r.id)) && /^(?:-\d+)?\.[a-z0-9]{1,5}$/i.test(n.slice(String(r.id).length))) || !tells(n); };
      const some = Array.isArray(v) ? v.filter(plain) : v;
      if (Array.isArray(v) && (some as unknown[]).length !== v.length) { left.push(k); row[k] = some; }
    } else if (k === "title") { if (tells(v)) { left.push(k); row.title = ((s) => s.charAt(0).toUpperCase() + s.slice(1))(String(r.subtype ?? r.kind ?? "item")); } }
    else if (Array.isArray(v)) { const some = v.filter((x) => !tells(x)); if (some.length !== v.length) { left.push(k); row[k] = some; } }
    else if (typeof v === "object") {
      const drop = Object.entries(v).filter(([n, x]) => (k === "fields" && (WORTH_FIELDS as readonly string[]).includes(n)) || (!(k === "source" && made.has(n)) && (tells(x) || named(n, x)))).map(([n]) => n);
      if (drop.length) { left.push(...drop.map((n) => `${k}.${n}`)); row[k] = Object.fromEntries(Object.entries(v).filter(([n]) => !drop.includes(n))); }
    } else if (tells(v) || named(k, v)) { left.push(k); if (["caption", "credit", "alt"].includes(k)) row[k] = ""; else delete row[k]; }
  }
  return { row: row as T, left };
}
/**
 * What rests on those records and goes with what was left out of them: `gone` is a span that quotes a passage left out; `tells` is a row
 * (evidence, a link, a Both Stand entry, a question, a proposal) that rests on one and says what something is worth; `named` is a name's own
 * record, less every word of it that does, or undefined when its label is one (Duet's V2 of #136).
 */
export function worthOf(records: Record<string, unknown>[]) {
  const own = new Map<string, (s: string) => boolean>(), spans = new Set<string>();
  for (const r of records) {
    if (!noValue(r)) continue;
    own.set(String(r.id), tellsOwn(r));
    const kept = (lessWorth(r).row as { passages?: unknown }).passages, was = Array.isArray(r.passages) ? r.passages : [];
    for (const p of was) if (!(Array.isArray(kept) && kept.includes(p))) spans.add(`${String(r.id)}#${String((p as { id?: unknown } | null)?.id)}`);
  }
  const strings = (v: unknown): string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(strings) : v && typeof v === "object" ? Object.entries(v).flatMap(([n, x]) => [...strings(x), ...(typeof x === "string" || typeof x === "number" ? [`${n.replaceAll("_", " ")} ${x}`] : [])]) : []);
  /** The checks for a row: undefined when it rests on none of them. */
  const checks = (row: unknown) => {
    if (!own.size) return undefined;
    const on = new Set(strings(row).map((s) => (s.startsWith("plate:") ? s.slice(6) : s).split("#")[0]).filter((id) => own.has(id)));
    return on.size ? [tellsWorth, ...[...on].map((id) => own.get(id)!)] : undefined;
  };
  // An ID or a fingerprint is chance: "9k" in one is no sum.
  const chance = /^(?:(?:id|record|from|to|target|span) )?(?:(?:plate:|sealed:)?(?:r|ev|ln|c|bs|fc)-[0-9a-z]{3,}(?:#[\w-]+)?|(?:sha256:)?[0-9a-f]{32,})$/;
  const said = (v: unknown, is: ((s: string) => boolean)[]) => strings(v).some((s) => !chance.test(s) && is.some((t) => t(s)));
  return {
    gone: (span: unknown) => typeof span === "string" && spans.has(span),
    tells: (row: unknown): boolean => {
      const is = checks(row);
      return !!is && (said(row, is) || strings(row).some((s) => spans.has(s)) || (WORTH_FIELDS as readonly string[]).includes(String((row as { field?: { name?: unknown } } | null)?.field?.name)));
    },
    named: <T extends Record<string, unknown>>(e: T): T | undefined => {
      const is = checks(e.anchors);
      if (!is) return e;
      if (said([e.label, String(e.slug ?? "")], is)) return undefined;
      let out = e;
      for (const [k, v] of Object.entries(e)) {
        if (["id", "slug", "kind", "label", "anchors"].includes(k) || v === null || v === undefined) continue;
        if (Array.isArray(v)) { const some = v.filter((x) => !said(x, is)); if (some.length !== v.length) out = { ...out, [k]: some }; }
        else if (said({ [k]: v }, is)) { const { [k]: _gone, ...rest } = out; out = rest as T; }
      }
      return out;
    },
  };
}
