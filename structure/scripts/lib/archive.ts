/**
 * archive.html: the collection as a visitor sees it, built from the public
 * slice and nothing else. Only items the owner has shown are in the slice,
 * so only they are here; a private field was never in the slice, so it
 * cannot be here. No script, one stylesheet, every word escaped.
 */
type Row = Record<string, unknown>;

const esc = (s: unknown) => String(s ?? "").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const label = (k: string) => k.replaceAll("_", " ").replace(/^./, (c) => c.toUpperCase());

export const ARCHIVE_CSS = `body{margin:0;font:16px/1.5 system-ui,sans-serif;background:#f7f5f0;color:#1d1c1a}
main{max-width:64rem;margin:0 auto;padding:2rem 1rem}
h1{font-weight:600;margin:0 0 .25rem}
.sub{color:#5f5c55;margin:0 0 2rem}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(16rem,1fr));gap:1.25rem}
.item{background:#fff;border:1px solid #dcd8cf;border-radius:8px;padding:.9rem}
.photos{display:flex;gap:.4rem;overflow-x:auto}
.photos img{height:14rem;width:auto;border-radius:4px}
.item h2{font-size:1.05rem;margin:.7rem 0 .3rem}
dl{margin:0;display:grid;grid-template-columns:auto 1fr;gap:.1rem .8rem;font-size:.95rem}
dt{color:#5f5c55}dd{margin:0}
`;

export function archiveHtml(slice: { museum: unknown; records: Row[] }): string | null {
  const items = slice.records.filter((r) => r.subtype !== undefined && typeof r.fields === "object");
  if (!items.length) return null;
  const title = (slice.museum as { title?: string } | null)?.title ?? "Collection";
  const cards = items
    .map((r) => {
      const fields = Object.entries(r.fields as Record<string, unknown>);
      const media = ((r.media as string[] | undefined) ?? []).map((p) => `<img src="/${esc(p.replace(/^public\//, "").replace(/^media\/uploads\//, "images/uploads/"))}" alt="Photograph of item ${esc(r.id)}" loading="lazy">`).join("");
      return `<article class="item" id="${esc(r.id)}"><div class="photos">${media}</div><h2>${esc(label(String(r.subtype)))}</h2>${fields.length ? `<dl>${fields.map(([k, v]) => `<dt>${esc(label(k))}</dt><dd>${esc(v)}</dd>`).join("")}</dl>` : ""}</article>`;
    })
    .join("\n");
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}: the collection</title><link rel="stylesheet" href="/archive.css"></head>
<body><main><h1>${esc(title)}</h1><p class="sub">${items.length} item${items.length === 1 ? "" : "s"} in the collection</p><div class="grid">
${cards}
</div></main></body></html>
`;
}
