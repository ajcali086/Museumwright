/*
 * The queue, grouped by name (Shuck's ruling, 2026-12-19). Pure functions: no page, no network.
 * The machine proposes; this only arranges what it proposed so one person can decide one name once.
 * Nothing here keeps, merges, holds or dismisses anything.
 */
(function (root) {
  "use strict";

  const strip = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  /** The spelling with case, accents, punctuation and spacing taken out: "Frank", "FRANK" and "Frank." share one. */
  const key = (s) => strip(s).toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
  const SUFFIX = /^(jr|sr|ii|iii|iv|junior|senior)$/;
  const tokens = (s) => key(s).split(" ").filter(Boolean);
  const suffixOf = (s) => tokens(s).filter((t) => SUFFIX.test(t)).map((t) => ({ junior: "jr", senior: "sr" })[t] ?? t).join(" ");
  const core = (s) => tokens(s).filter((t) => !SUFFIX.test(t));

  /** Edit distance, stopping early once it passes `limit`. */
  function distance(a, b, limit = 2) {
    if (Math.abs(a.length - b.length) > limit) return limit + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      let best = cur[0];
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (cur[j] < best) best = cur[j];
      }
      if (best > limit) return limit + 1;
      prev = cur;
    }
    return prev[b.length];
  }

  /** Is this the same name spelled a little differently? One slip in a name of six letters or more, same words otherwise. */
  function sameButSpelled(a, b) {
    const ka = key(a), kb = key(b);
    if (ka === kb) return true;
    if (suffixOf(a) !== suffixOf(b)) return false;
    const ca = core(a), cb = core(b);
    if (ca.length !== cb.length || !ca.length) return false;
    let slips = 0;
    for (let i = 0; i < ca.length; i++) {
      if (ca[i] === cb[i]) continue;
      if (Math.min(ca[i].length, cb[i].length) < 5 || distance(ca[i], cb[i], 1) > 1) return false;
      slips++;
    }
    return slips === 1;
  }

  const cueWords = {
    aircraft: ["aircraft", "airplane", "aeroplane", "plane", "bomber", "fighter", "flying boat", "seaplane", "squadron", "pilot", "flight", "cockpit", "fuselage", "hangar", "airship", "navy", "wingspan"],
    place: ["town", "city", "county", "street", "avenue", "village", "mayor", "residents", "california", "downtown", "courthouse", "waterfront", "neighborhood", "in martinez"],
  };
  /** What the words around a mention suggest it means, with the words that suggest it. Null when nothing does, or when both do. */
  function contextOf(text) {
    const t = ` ${strip(text).toLowerCase()} `;
    const hits = (list) => list.filter((w) => new RegExp(`[^a-z]${w}[^a-z]`).test(t));
    const a = hits(cueWords.aircraft), p = hits(cueWords.place);
    if (a.length && !p.length) return { kind: "aircraft", why: `the passage mentions ${a.slice(0, 3).map((w) => `“${w}”`).join(", ")}` };
    if (p.length && !a.length) return { kind: "place", why: `the passage mentions ${p.slice(0, 3).map((w) => `“${w}”`).join(", ")}` };
    return null;
  }

  /** Reasons a proposal is probably not a name at all: a headline, a fragment, a sentence. Empty when it looks like a name. */
  function notNameReasons(text) {
    const t = String(text ?? "").trim();
    const w = t.split(/\s+/).filter(Boolean);
    const out = [];
    if (w.length >= 6) out.push(`${w.length} words long, which is a phrase more than a name`);
    if (/^[a-z]/.test(t)) out.push("starts with a lowercase word, so it is likely a fragment of a sentence");
    if (/[,;:]$/.test(t) || /[.!?]$/.test(t) && w.length > 3) out.push("ends like a sentence or clause");
    if (/^[^A-Za-z]*$/.test(t)) out.push("has no letters in it");
    if (w.length >= 3 && t === t.toUpperCase() && /[A-Z]/.test(t)) out.push("is all capitals, as a headline is");
    if (/^(the|a|an|of|and|in|on|at|for|to|with)\s/i.test(t) && w.length >= 3) out.push("starts with a small joining word, as a phrase does");
    if (/\b(is|was|were|are|said|says|has|had)\b/i.test(t) && w.length >= 3) out.push("contains a verb, as a sentence does");
    return out;
  }

  /**
   * Group the name proposals. Each group is one name to decide once:
   *   members   every proposal in it
   *   variants  the spellings in it, each with its proposals and whether it was folded as the same spelling or a slip
   *   flags     near-names kept apart on purpose ("Frank Jr" beside "Frank"), and one short name that may be two men
   * Distinct near-names are never folded in; they are listed for you.
   */
  function groupNames(proposals) {
    const names = proposals.filter((q) => q.kind === "name");
    const byText = new Map();
    for (const q of names) byText.set(q.proposed_text, [...(byText.get(q.proposed_text) ?? []), q]);
    const spellings = [...byText.entries()].map(([text, qs]) => ({ text, qs })).sort((a, b) => b.qs.length - a.qs.length || a.text.localeCompare(b.text));
    const groups = [];
    for (const s of spellings) {
      const home = groups.find((g) => sameButSpelled(g.label, s.text));
      if (home) home.variants.push({ text: s.text, proposals: s.qs, folded: key(home.label) === key(s.text) ? "same" : "spelling" });
      else groups.push({ label: s.text, variants: [{ text: s.text, proposals: s.qs, folded: "same" }], flags: [] });
    }
    for (const g of groups) {
      g.members = g.variants.flatMap((v) => v.proposals);
      g.key = key(g.label);
      g.kind = mostCommon(g.members.map((q) => q.entity_kind).filter(Boolean)) ?? "person";
      g.records = [...new Set(g.members.map((q) => q.span?.record).filter(Boolean))];
    }
    for (const g of groups) {
      for (const o of groups) {
        if (o === g) continue;
        const cg = core(g.label), co = core(o.label);
        if (!cg.length || !co.length) continue;
        const why =
          suffixOf(g.label) !== suffixOf(o.label) && key(core(g.label).join(" ")) === key(core(o.label).join(" ")) ? `${o.label} has “${suffixOf(o.label) || "no suffix"}”, ${g.label} has “${suffixOf(g.label) || "none"}”: probably a different person`
          : cg.length > 0 && co.length > 0 && cg[cg.length - 1] === co[co.length - 1] && cg.length > 1 && co.length > 1 && cg[0] !== co[0] ? `${o.label} shares a surname with ${g.label} but not the first name`
          : cg.length === 1 && co.length > 1 && (co[0] === cg[0] || co[co.length - 1] === cg[0]) ? `${o.label} may be a fuller form of ${g.label}, or someone else`
          : null;
        if (why) g.flags.push({ other: o.label, count: o.members.length, why });
      }
      // One short name followed by different surnames in the words around it: may be more than one man.
      if (core(g.label).length === 1) {
        const follow = new Map();
        for (const q of g.members) {
          // The label may be in capitals in the passage ("SAM CALICURA"): match it any case, then take a capitalised word after it, and compare surnames by their plain form.
          for (const m of String(q.span?.text ?? "").matchAll(new RegExp(`${g.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+([A-Za-z]{3,})`, "gi"))) {
            if (!/^[A-Z]/.test(m[1])) continue;
            const surname = m[1][0] + m[1].slice(1).toLowerCase();
            follow.set(surname, (follow.get(surname) ?? 0) + 1);
          }
        }
        const several = [...follow].filter(([, n]) => n >= 1);
        if (several.length >= 2) g.flags.push({ other: several.map(([s]) => `${g.label} ${s}`).join(", "), count: several.reduce((a, [, n]) => a + n, 0), why: `the passages put different surnames after “${g.label}”: it may be more than one man` });
      }
    }
    for (const g of groups) g.parts = splitByMeaning(g);
    return groups;
  }

  function mostCommon(a) {
    const n = new Map();
    for (const x of a) n.set(x, (n.get(x) ?? 0) + 1);
    return [...n].sort((x, y) => y[1] - x[1])[0]?.[0];
  }

  /**
   * One name that means two things (Martinez the town, Martinez the aircraft): the mentions sorted by what their own passages say,
   * each with the reason. Only when both meanings really appear; otherwise one part holding everything. Mentions with no cue stay "unsure".
   */
  function splitByMeaning(g, moved = {}) {
    const tagged = g.members.map((q) => ({ q, ctx: contextOf(q.span?.text) }));
    const kinds = new Set(tagged.map((t) => moved[t.q.id] ?? t.ctx?.kind).filter(Boolean));
    if (kinds.size < 2) return [{ meaning: "one", mentions: tagged.map((t) => ({ q: t.q, why: moved[t.q.id] ? "moved by you" : t.ctx?.why ?? null })) }];
    const parts = [];
    for (const k of ["place", "aircraft"]) {
      const ms = tagged.filter((t) => (moved[t.q.id] ?? t.ctx?.kind) === k);
      if (ms.length) parts.push({ meaning: k, mentions: ms.map((t) => ({ q: t.q, why: moved[t.q.id] ? "moved by you" : t.ctx.why })) });
    }
    const unsure = tagged.filter((t) => !(moved[t.q.id] ?? t.ctx?.kind));
    if (unsure.length) parts.push({ meaning: "unsure", mentions: unsure.map((t) => ({ q: t.q, why: "nothing in the passage says which" })) });
    return parts;
  }

  /** Does the group answer this search? Words may be a letter off ("Beatie" finds "Beattie"); everything must be found somewhere in the group. */
  function matches(g, query) {
    const words = tokens(query);
    if (!words.length) return true;
    const hay = new Set([...g.variants.flatMap((v) => tokens(v.text)), ...g.members.flatMap((q) => [...tokens(q.span?.text), ...tokens(q.span?.recordTitle), ...tokens(q.reason)]), ...g.members.map((q) => key(q.id))]);
    return words.every((w) => hay.has(w) || [...hay].some((h) => h.includes(w) || (w.length >= 5 && h.length >= 5 && distance(w, h, 1) <= 1)));
  }

  /** A plain summary of what is waiting, in words. */
  function summary(proposals) {
    const names = proposals.filter((q) => q.kind === "name");
    const groups = groupNames(names);
    const notNames = names.filter((q) => notNameReasons(q.proposed_text).length);
    const labels = new Set(names.map((q) => q.proposed_text)).size;
    const repeats = names.length - labels;
    return { waiting: proposals.length, names: names.length, labels, repeats, repeatPercent: names.length ? Math.round((repeats / names.length) * 100) : 0, groups: groups.length, probablyNot: notNames.length, other: proposals.length - names.length };
  }

  const api = { key, distance, sameButSpelled, contextOf, notNameReasons, groupNames, splitByMeaning, matches, summary, suffixOf };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.MWQueue = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
