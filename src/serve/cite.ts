/**
 * Citations that can be checked. Every span of the museum's text has a key
 * ("<record>#<passage>", or "plate:<record>" for a caption), its words as the
 * museum publishes them, a fingerprint of those words, the evidence that cites
 * it and the disagreements that stand on it. `verifyQuote` says whether a
 * quotation really is in a span, so a person, or a program quoting the
 * museum, can be held to the words.
 *
 * It reads the public slice (scripts/lib/public.ts) and nothing else: the
 * corrections queue has no path in, so a proposal can never be cited as if it
 * were the museum's word. Read-only, and no dependencies.
 *
 * The same core serves two ways: build-public writes it out as static JSON
 * (public/data/cite.json) for any host, and `mw serve` answers /api/cite/* and
 * a small MCP endpoint (/api/mcp) from it live.
 */
import { createHash } from "node:crypto";

type Cite = { span: string; quote: string };
export type Slice = {
  museum?: { slug?: string; title?: string } | null;
  records: { id: string; kind: string; title: string; caption?: string; passages?: { id: string; text: string }[] }[];
  evidence?: { id: string; claim: Cite; record: string; type: string; note?: string }[];
  bothStand?: { id: string; title: string; claim_a: Cite; claim_b: Cite; status: string; settled_note?: string }[];
};

export type CitedPassage = {
  id: string;
  kind: "passage" | "caption";
  record: { id: string; title: string };
  text: string;
  /** sha256 of the text, first 16 hex digits. Keep it with a citation: if it changes, the words did. */
  fingerprint: string;
  url: string;
  evidence: { id: string; type: string; record: { id: string; title: string | null }; quote: string; note: string | null }[];
  disagreements: { id: string; title: string; status: string; other_claim: Cite }[];
};

export type Verdict = "exact" | "close" | "not-found" | "unknown-passage";
export type Verification = { verdict: Verdict; passage: string; span?: { start: number; end: number }; fingerprint?: string; url?: string };

export const fingerprintOf = (text: string) => createHash("sha256").update(text).digest("hex").slice(0, 16);

const flatten = (s: string) =>
  s
    .replace(/[‘’‛]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
const words = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .match(/[a-z0-9]+/g) ?? [];
const STOP = new Set(["the", "and", "was", "that", "with", "for", "his", "her", "had", "were", "from", "this", "they", "but", "not", "are", "who", "what", "when", "did", "does", "how"]);

/** `base` is where the viewer lives ("" for relative links, or "https://museum.example"). */
export function createCite(slice: Slice, base = "") {
  const titles = new Map(slice.records.map((r) => [r.id, r.title]));
  const text = new Map<string, string>();
  for (const r of slice.records) {
    for (const p of r.passages ?? []) text.set(`${r.id}#${p.id}`, p.text);
    if ((r.kind === "image" || r.caption) && r.caption) text.set(`plate:${r.id}`, r.caption);
  }
  const recordOf = (key: string) => (key.startsWith("plate:") ? key.slice(6) : key.split("#")[0]);

  function get(key: string): CitedPassage | null {
    const t = text.get(key);
    if (t === undefined) return null;
    const rid = recordOf(key);
    return {
      id: key,
      kind: key.startsWith("plate:") ? "caption" : "passage",
      record: { id: rid, title: titles.get(rid) ?? rid },
      text: t,
      fingerprint: fingerprintOf(t),
      url: `${base}/#/records/${rid}`,
      evidence: (slice.evidence ?? [])
        .filter((e) => e.claim.span === key)
        .map((e) => ({ id: e.id, type: e.type, record: { id: e.record, title: titles.get(e.record) ?? null }, quote: e.claim.quote, note: e.note ?? null })),
      disagreements: (slice.bothStand ?? []).flatMap((b) =>
        b.claim_a.span === key
          ? [{ id: b.id, title: b.title, status: b.status, other_claim: b.claim_b }]
          : b.claim_b.span === key
            ? [{ id: b.id, title: b.title, status: b.status, other_claim: b.claim_a }]
            : [],
      ),
    };
  }

  function search(query: string, limit = 5): { score: number; passage: CitedPassage }[] {
    const q = query.trim().toLowerCase();
    const terms = [...new Set(words(q).filter((w) => !STOP.has(w) && w.length > 1))];
    if (!terms.length) return [];
    const hits: { key: string; score: number }[] = [];
    for (const [key, t] of text) {
      const tokens = new Set(words(t));
      let score = terms.filter((w) => tokens.has(w)).length;
      if (!score) continue;
      if (q.length > 3 && t.toLowerCase().includes(q)) score += terms.length + 2;
      hits.push({ key, score });
    }
    return hits
      .sort((a, b) => b.score - a.score || a.key.localeCompare(b.key))
      .slice(0, Math.max(1, Math.min(limit, 20)))
      .map((h) => ({ score: h.score, passage: get(h.key)! }));
  }

  function verify(key: string, quote: string): Verification {
    const p = get(key);
    if (!p) return { verdict: "unknown-passage", passage: key };
    const base = { passage: key, fingerprint: p.fingerprint, url: p.url };
    if (!quote.trim()) return { ...base, verdict: "not-found" };
    const at = p.text.indexOf(quote);
    if (at !== -1) return { ...base, verdict: "exact", span: { start: at, end: at + quote.length } };
    if (flatten(p.text).includes(flatten(quote))) return { ...base, verdict: "close" };
    return { ...base, verdict: "not-found" };
  }

  /** Everything, for a static host: no query to answer, so the lookup is the file. */
  function all() {
    return {
      museum: slice.museum?.title ?? null,
      about: "Every citable span of this museum, with a fingerprint of its words, the evidence that cites it and the disagreements standing on it. Check a quotation by looking up the span and comparing its text.",
      verdicts: VERDICTS,
      passages: [...text.keys()].map((k) => get(k)!),
    };
  }

  return { get, search, verify, all, keys: () => [...text.keys()] };
}

export const VERDICTS = {
  exact: "the quotation is in the span, character for character",
  close: "same words; only spacing, quote marks, dashes or capitals differ",
  "not-found": "the quotation is not in that span",
  "unknown-passage": "no such span",
};

/** "record/passage" in a URL, "record#passage" as stored; "plate:record" either way. */
export const toKey = (s: string) => {
  const t = s.trim();
  if (t.startsWith("plate:") || t.includes("#")) return t;
  const i = t.indexOf("/");
  return i === -1 ? t : `${t.slice(0, i)}#${t.slice(i + 1)}`;
};

/* ------------------------------------------------------------------ HTTP + MCP over Web Request/Response */

const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, OPTIONS", "access-control-allow-headers": "content-type", "x-content-type-options": "nosniff" };
const reply = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body, null, 2), { status, headers: { ...CORS, "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra } });

type Cited = ReturnType<typeof createCite>;

export function handleCite(cite: Cited, request: Request, rest: string): Response {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  const url = new URL(request.url);
  const path = rest.replace(/^\/+|\/+$/g, "");
  if (path === "")
    return reply({
      endpoints: { passage: "/api/cite/passage/{record}/{passage}  or  /api/cite/passage/plate:{record}", search: "/api/cite/search?q=…&limit=5", verify: "/api/cite/verify?passage=…&quote=…", mcp: "/api/mcp (JSON-RPC over POST)" },
      verdicts: VERDICTS,
    });
  if (path.startsWith("passage/")) {
    const p = cite.get(toKey(decodeURIComponent(path.slice(8))));
    return p ? reply(p) : reply({ error: "No such span." }, 404);
  }
  if (path === "search") {
    const q = url.searchParams.get("q") ?? "";
    if (!q.trim()) return reply({ error: "Give a search in ?q=." }, 400);
    return reply({ query: q, results: cite.search(q.slice(0, 300), Number(url.searchParams.get("limit") ?? 5) || 5) });
  }
  if (path === "verify") {
    const passage = url.searchParams.get("passage");
    const quote = url.searchParams.get("quote");
    if (!passage || quote === null) return reply({ error: "Give ?passage= and ?quote=." }, 400);
    return reply(cite.verify(toKey(passage), quote.slice(0, 2000)));
  }
  return reply({ error: "No such endpoint. See /api/cite." }, 404);
}

const TOOLS = [
  { name: "search_passages", description: "Search the museum's text for spans that use the given words.", inputSchema: { type: "object", properties: { query: { type: "string" }, limit: { type: "number" } }, required: ["query"] } },
  { name: "get_passage", description: "Fetch one span by key ('record#passage' or 'plate:record') with its fingerprint, evidence and disagreements.", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "verify_quote", description: "Check whether a quotation really appears in a span. Verdicts: exact, close, not-found, unknown-passage. Use before attributing words to the museum.", inputSchema: { type: "object", properties: { passage: { type: "string" }, quote: { type: "string" } }, required: ["passage", "quote"] } },
];
const asText = (v: unknown, isError = false) => ({ content: [{ type: "text", text: JSON.stringify(v, null, 2) }], isError });

type Rpc = { id?: string | number | null; method?: string; params?: Record<string, unknown> };

export async function handleMcp(cite: Cited, request: Request): Promise<Response> {
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (request.method !== "POST") return reply({ error: "POST JSON-RPC messages here." }, 405, { allow: "POST, OPTIONS" });
  let body: unknown;
  try {
    const raw = await request.text();
    if (raw.length > 20_000) return reply({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Too large" } }, 413);
    body = JSON.parse(raw);
  } catch {
    return reply({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }, 400);
  }
  const call = (name: string, a: Record<string, unknown>) => {
    const s = (k: string) => (typeof a[k] === "string" ? (a[k] as string) : "");
    if (name === "search_passages") return s("query").trim() ? asText(cite.search(s("query").slice(0, 300), typeof a.limit === "number" ? a.limit : 5)) : asText({ error: "query is required" }, true);
    if (name === "get_passage") return (() => { const p = cite.get(toKey(s("id"))); return p ? asText(p) : asText({ error: "No such span." }, true); })();
    if (name === "verify_quote") return s("passage") && typeof a.quote === "string" ? asText(cite.verify(toKey(s("passage")), s("quote").slice(0, 2000))) : asText({ error: "passage and quote are required" }, true);
    return null;
  };
  const one = (m: Rpc) => {
    if (m.method === undefined) return { jsonrpc: "2.0", id: m.id ?? null, error: { code: -32600, message: "Invalid request" } };
    if (m.id === undefined) return null;
    const ok = (result: unknown) => ({ jsonrpc: "2.0", id: m.id, result });
    const err = (code: number, message: string) => ({ jsonrpc: "2.0", id: m.id, error: { code, message } });
    if (m.method === "initialize") return ok({ protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "museumwright-citations", version: "0.1.0" }, instructions: "Use verify_quote before quoting the museum. Keys look like 'r-0001#p3' or 'plate:r-0002'." });
    if (m.method === "ping") return ok({});
    if (m.method === "tools/list") return ok({ tools: TOOLS });
    if (m.method === "tools/call") {
      const name = String(m.params?.name ?? "");
      const r = call(name, (m.params?.arguments as Record<string, unknown>) ?? {});
      return r ? ok(r) : err(-32602, `Unknown tool: ${name}`);
    }
    return err(-32601, "Method not found");
  };
  const batch = Array.isArray(body);
  const replies = (batch ? (body as Rpc[]).slice(0, 20) : [body as Rpc]).map((m) => one(m && typeof m === "object" ? m : {})).filter((r) => r !== null);
  if (!replies.length) return new Response(null, { status: 202, headers: CORS });
  return reply(batch ? replies : replies[0]);
}
