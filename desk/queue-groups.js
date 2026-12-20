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
    sport: ["football", "quarterback", "linebacker", "halfback", "touchdown", "gridiron", "varsity", "stadium", "coach", "league", "cheerleader", "homecoming", "playoffs"],
    place: ["town", "city", "county", "street", "avenue", "village", "mayor", "residents", "california", "downtown", "courthouse", "waterfront", "neighborhood", "in martinez"],
  };
  /** The years a passage names, 1700 to 2029. */
  const yearsOf = (text) => [...String(text ?? "").matchAll(/\b(1[7-9]\d\d|20[0-2]\d)\b/g)].map((m) => Number(m[1]));
  const datedNote = (text) => { const y = yearsOf(text); return y.length ? `, dated ${[...new Set(y)].slice(0, 3).join(", ")}` : ""; };
  /** What the words around a mention suggest it means, with the words that suggest it. Null when nothing does, or when both do. */
  function contextOf(text, allowed) {
    const t = ` ${strip(text).toLowerCase()} `;
    const hits = (list) => list.filter((w) => new RegExp(`[^a-z]${w}[^a-z]`).test(t));
    const found = Object.keys(cueWords).filter((k) => !allowed || allowed.includes(k)).map((kind) => ({ kind, words: hits(cueWords[kind]) })).filter((x) => x.words.length);
    if (found.length === 1) return { kind: found[0].kind, why: `the passage mentions ${found[0].words.slice(0, 3).map((w) => `“${w}”`).join(", ")}${datedNote(text)}` };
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
      g.statedKind = mostCommon(g.members.map((q) => q.entity_kind).filter(Boolean));
      g.kind = g.statedKind ?? "person";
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
        let none = 0;
        for (const q of g.members) {
          // The label may be in capitals in the passage ("SAM CALICURA"): match it any case, then take a capitalised word after it, and compare surnames by their plain form.
          const here = new Set();
          for (const m of String(q.span?.text ?? "").matchAll(new RegExp(`${g.label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s+([A-Za-z]{3,})`, "gi"))) {
            if (!/^[A-Z]/.test(m[1])) continue;
            here.add(m[1][0] + m[1].slice(1).toLowerCase());
          }
          // Each mention is counted once under each surname it names, so a count is never more than the mentions there are.
          if (!here.size) none++;
          for (const surname of here) follow.set(surname, (follow.get(surname) ?? 0) + 1);
        }
        const several = [...follow].filter(([, n]) => n >= 1);
        if (several.length >= 2) g.flags.push({ other: several.map(([sn, n]) => `${g.label} ${sn} (${n})`).join(", ") + (none ? `, no surname after it (${none})` : ""), count: g.members.length, why: `the passages put different surnames after “${g.label}”: it may be more than one man. A mention naming two surnames is counted under each` });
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
    const allowed = undefined;
    const tagged = g.members.map((q) => ({ q, ctx: contextOf(q.span?.text, allowed) }));
    const label = (t) => moved[t.q.id] ?? t.ctx?.kind;
    const kinds = new Set(tagged.map(label).filter(Boolean));
    const why = (t, own) => (moved[t.q.id] ? "moved by you" : own);
    if (kinds.size >= 2) {
      const parts = [];
      for (const k of ["place", "aircraft", "sport", ...[...kinds].filter((x) => !["place", "aircraft", "sport"].includes(x))]) {
        const ms = tagged.filter((t) => label(t) === k);
        if (ms.length && !parts.some((p) => p.meaning === k)) parts.push({ meaning: k, mentions: ms.map((t) => ({ q: t.q, why: why(t, t.ctx?.why) })) });
      }
      const unsure = tagged.filter((t) => !label(t));
      if (unsure.length) parts.push({ meaning: "unsure", mentions: unsure.map((t) => ({ q: t.q, why: "nothing in the passage says which" })) });
      return parts;
    }
    // The same name in passages decades apart is a different person until the owner says otherwise (a 1969 football player is not a 1939 aviator).
    const era = (t) => { const y = yearsOf(t.q.span?.text); return y.length ? y.slice().sort((p, q) => p - q)[Math.floor(y.length / 2)] : null; };
    const dated = tagged.map((t) => ({ t, y: era(t) })).filter((x) => x.y !== null).sort((p, q) => p.y - q.y);
    const clusters = [];
    for (const d of dated) (clusters.length && d.y - clusters[clusters.length - 1].at(-1).y < 20 ? clusters[clusters.length - 1] : clusters[clusters.push([]) - 1]).push(d);
    if (clusters.length >= 2) {
      const named = (c) => `the ${Math.floor(c[0].y / 10) * 10}s${Math.floor(c[0].y / 10) === Math.floor(c.at(-1).y / 10) ? "" : `–${Math.floor(c.at(-1).y / 10) * 10}s`}`;
      const parts = clusters.map((c) => ({ meaning: named(c), mentions: c.map((d) => ({ q: d.t.q, why: why(d.t, `the passage is dated ${d.y}: a different time from the other mentions`) })) }));
      const undated = tagged.filter((t) => era(t) === null);
      if (undated.length) parts.push({ meaning: "unsure", mentions: undated.map((t) => ({ q: t.q, why: "no date in the passage" })) });
      return parts;
    }
    return [{ meaning: "one", mentions: tagged.map((t) => ({ q: t.q, why: why(t, t.ctx?.why ?? null) })) }];
  }

  /** A search word finds a word that BEGINS with it ("sam" finds "Sam", "Samuel"; not "same" in the middle of a phrase, not "calicura" by its "al"); a slip of one letter is allowed in words of five or more. */
  const hit = (w, h) => h.startsWith(w) || (w.length >= 5 && h.length >= 5 && distance(w, h, 1) <= 1);
  /** Where a search is found: "name" (in a spelling of the group), "passage" (only in the words around the mentions), or null. Every search word must be found. */
  function matchWhere(g, query) {
    const words = tokens(query);
    if (!words.length) return "name";
    const names = [...new Set(g.variants.flatMap((v) => tokens(v.text)))];
    if (words.every((w) => names.some((h) => hit(w, h)))) return "name";
    const rest = [...new Set([...names, ...g.members.flatMap((q) => [...tokens(q.span?.text), ...tokens(q.span?.recordTitle), ...tokens(q.reason), key(q.id)])])];
    return words.every((w) => rest.some((h) => hit(w, h))) ? "passage" : null;
  }
  const matches = (g, query) => matchWhere(g, query) !== null;

  /** A plain summary of what is waiting, in words. */
  function summary(proposals) {
    const names = proposals.filter((q) => q.kind === "name");
    const groups = groupNames(names);
    const notNames = names.filter((q) => notNameReasons(q.proposed_text).length);
    const labels = new Set(names.map((q) => q.proposed_text)).size;
    const repeats = names.length - labels;
    return { waiting: proposals.length, names: names.length, labels, repeats, repeatPercent: names.length ? Math.round((repeats / names.length) * 100) : 0, groups: groups.length, probablyNot: notNames.length, other: proposals.length - names.length };
  }

  const GENERIC = new Set(["untitled", "photo", "photograph", "photographs", "picture", "image", "document", "documents", "letter", "letters", "scan", "page", "note", "notes", "card", "cards", "item", "record", "paper", "papers", "front", "back", "misc", "unknown", "family", "old", "the", "a", "of"]);
  /** A title that says nothing particular: "Letter", "Photograph 3", "IMG_0412". Sharing one is no evidence of a duplicate. */
  function genericTitle(t) {
    const n = String(t ?? "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
    const w = n.split(" ").filter(Boolean);
    return !n || n.length < 8 || /^(img|dsc|scan|photo|image|pic|untitled)[ _-]?\d*$/.test(n) || /^[\d ]+$/.test(n) || w.every((x) => GENERIC.has(x) || /^\d+$/.test(x));
  }
  /**
   * Records that may be one thing recorded twice: the very same photograph (its bytes hash), or the same specific title
   * where nothing says they differ. Two different photographs under one title are not twins. Returns { id: [ids] }.
   */
  function twinsOf(records) {
    const norm = (t) => String(t ?? "").toLowerCase().replace(/\s+/g, " ").trim();
    const hashes = (r) => r.source?.bytes_hashes ?? [];
    const byHash = new Map(), byTitle = new Map(), by = new Map(records.map((r) => [r.id, r]));
    for (const r of records) {
      for (const x of hashes(r)) byHash.set(x, [...(byHash.get(x) ?? []), r.id]);
      if (!genericTitle(r.title)) byTitle.set(norm(r.title), [...(byTitle.get(norm(r.title)) ?? []), r.id]);
    }
    const out = {};
    for (const r of records) {
      const same = hashes(r).flatMap((x) => byHash.get(x) ?? []);
      const title = genericTitle(r.title) ? [] : (byTitle.get(norm(r.title)) ?? []).filter((id) => { const o = by.get(id); return o && (!hashes(r).length || !hashes(o).length || hashes(r).some((x) => hashes(o).includes(x))); });
      const all = [...new Set([...same, ...title].filter((x) => x !== r.id))];
      if (all.length) out[r.id] = all;
    }
    return out;
  }

  const api = { key, distance, sameButSpelled, contextOf, notNameReasons, groupNames, splitByMeaning, yearsOf, matchWhere, genericTitle, twinsOf, matches, summary, suffixOf };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.MWQueue = api;
})(typeof globalThis !== "undefined" ? globalThis : this);
