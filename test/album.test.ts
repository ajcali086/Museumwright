/**
 * A memorial site's album: a page whose prose sits in one place and whose
 * 35 photographs sit in their own section beside it (section#photographs.album-section).
 * Every photograph is content. Re-pulling adds nothing. A picture that
 * can't be fetched is named, not hidden, and doesn't fail the pull. With no
 * model at all, the page's passages still yield name proposals.
 */
import assert from "node:assert/strict";
import { deflateSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, jsonIn, mw, serve, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";

/** A solid-colour PNG, 90×90: distinct bytes per colour, big enough not to be decoration. */
function png(n: number): Uint8Array {
  const w = 90;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: w * 3 }, (_, i) => (i % 3 === 0 ? n * 7 : i % 3 === 1 ? n * 3 : 255 - n)))]);
  const raw = Buffer.concat(Array.from({ length: w }, () => row));
  const crcTable = Array.from({ length: 256 }, (_, k) => {
    let c = k;
    for (let i = 0; i < 8; i++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (b: Buffer) => {
    let c = 0xffffffff;
    for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (t: string, d: Buffer) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(d.length);
    const td = Buffer.concat([Buffer.from(t), d]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(w, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return new Uint8Array(Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]));
}

const PASSAGES = [
  "Saverio Calicura was born in Martinez, California, and worked for the Martinez Daily Standard for thirty years before he retired.",
  "He married Virginia Sullivan at St. Catherine Church, and the Calicura family lived on Ferry Street for most of their lives.",
  "Friends remember Sam's laughter at the Watts Towers, where he took the whole family one summer, and the photographs below keep that day.",
];

/** 35 photographs: 20 in figures with captions, 10 with a useful alt, 5 with neither; written the ways real albums are. */
function albumHtml() {
  const imgs: string[] = [];
  for (let i = 1; i <= 35; i++) {
    const src = `/img/p${i}.png`;
    if (i <= 20) imgs.push(`<figure><img src="${i % 2 ? src : `../..${src}`}" alt=""><figcaption>Caption number ${i}</figcaption></figure>`);
    else if (i <= 30) imgs.push(`<div class="photo"><img data-src="${src}" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=" alt="Sam at the ferry, photo ${i}"></div>`);
    else if (i <= 33) imgs.push(`<a href="${src}"><img src="/thumb/t${i}.png" alt="IMG_00${i}.jpg"></a>`);
    else imgs.push(`<div class="photo"><img srcset="${src} 90w, /big/none.png 4000w" sizes="90px" alt="DSC_${i}"></div>`);
  }
  // One that is named by the page but isn't there, and one tracking pixel.
  imgs.push(`<div class="photo"><img src="/img/missing.png" alt="A photograph that failed to load"></div>`);
  imgs.push(`<img src="/img/pixel.png" alt="">`);
  return `<!doctype html><html><head><title>In memory of Sam</title></head><body>
<header class="site-header"><img src="/img/logo.png" alt="logo"><nav><a href="/">Home</a><a href="/about">About</a></nav></header>
<main><article><h1>In memory of Sam</h1>${PASSAGES.map((p) => `<p>${p}</p>`).join("\n")}</article>
<section id="photographs" class="album-section"><h2>Photographs</h2>${imgs.join("\n")}</section></main>
<footer><p>© The family</p></footer></body></html>`;
}

describe("an album section is content", () => {
  let site: Awaited<ReturnType<typeof serve>>;
  let dir: string;
  let first: { code: number | null; out: string };
  before(async () => {
    const routes = new Map<string, { type: string; body: Uint8Array | string }>([["/post/sam", { type: "text/html; charset=utf-8", body: albumHtml() }]]);
    for (let i = 1; i <= 35; i++) routes.set(`/img/p${i}.png`, { type: "image/png", body: png(i) });
    for (let i = 31; i <= 33; i++) routes.set(`/thumb/t${i}.png`, { type: "image/png", body: png(100 + i) });
    routes.set("/img/pixel.png", { type: "image/png", body: new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64")) });
    routes.set("/img/logo.png", { type: "image/png", body: png(200) });
    site = await serve(routes);
    dir = freshMuseum("album");
    first = await mw(["pull", `${site.url}/post/sam`, "--museum", dir]);
  });
  after(() => site.server.close());

  it("1. imports all 35 photographs as plates, with a caption wherever the page gave one, and drops none of the section silently", () => {
    assert.equal(first.code, 0, first.out);
    assert.match(first.out, /5 passages, 35 plates/);
    const plates = jsonIn(join(dir, "src/model/records")).filter((r) => r.kind === "image");
    assert.equal(plates.length, 35);
    assert.equal(plates.filter((p) => p.caption).length, 30, "20 figcaptions + 10 useful alts; a file-name alt is not a caption");
    assert.ok(plates.some((p) => p.caption === "Caption number 3"));
    assert.ok(plates.some((p) => p.caption === "Sam at the ferry, photo 25"));
    const log = jsonIn(join(dir, "src/model/records")).find((r) => r.title?.startsWith("What the pull skipped"));
    const lines: string = JSON.stringify(log);
    assert.ok(!/section#photographs|album-section/.test(lines), "the photographs section is never in the skipped list");
    assert.match(lines, /logo/, "the header logo is page furniture, and named");
  });

  it("the report names what it left out, in plain words, per kind", () => {
    assert.match(first.out, /skipped \d+: left out as page furniture/);
    assert.match(first.out, /skipped 1: a picture the page names but that could not be downloaded/);
    assert.match(first.out, /skipped 1: a tiny picture/);
    assert.match(first.out, /could not fetch .*missing\.png/);
  });

  it("3. relative, lazy (data-src), srcset and linked-full-size pictures all resolve; one that fails does not fail the pull", () => {
    assert.equal(first.code, 0);
    const hit = (p: string) => site.hits.includes(p);
    assert.ok(hit("/img/p1.png") && hit("/img/p2.png") && hit("/img/p25.png") && hit("/img/p31.png") && hit("/img/p34.png"));
    assert.ok(!site.hits.includes("/thumb/t31.png"), "a thumbnail linked to its full-size picture is not fetched when the full-size one is");
  });

  it("4. each plate says where it came from and when, and starts unverified", () => {
    const plate = jsonIn(join(dir, "src/model/records")).find((r) => r.kind === "image");
    assert.equal(plate.status, "unverified");
    assert.match(JSON.stringify(plate.source), new RegExp(`${site.url.replace(/[.]/g, "\\.")}/post/sam`));
    assert.match(JSON.stringify(plate.source), /file_url|extracted_at/);
    assert.match(first.out, /check passes/);
  });

  it("2. pulling the same page again adds nothing, and says what was already here", async () => {
    const before = readdirSync(join(dir, "src/model/records")).sort();
    const again = await mw(["pull", `${site.url}/post/sam`, "--museum", dir]);
    assert.equal(again.code, 0, again.out);
    assert.match(again.out, /0 new, \d+ already here/);
    assert.deepEqual(readdirSync(join(dir, "src/model/records")).sort(), before);
  });

  it("5. with no model at all, passages still yield name proposals, each citing its passage", async () => {
    const other = freshMuseum("album-names");
    const r = await mw(["pull", `${site.url}/post/sam`, "--propose", "--model-url", "http://127.0.0.1:9", "--museum", other]);
    assert.equal(r.code, 0, r.out);
    assert.ok(!/no model reachable|the pile is empty/.test(r.out), "the dead-end message is gone");
    assert.match(r.out, /no suggestion model is connected \(optional.*names found by pattern, no model needed/);
    const names = jsonIn(join(other, "src/data/corrections")).filter((c) => c.kind === "name");
    const got = names.map((c) => c.proposed_text);
    for (const want of ["Saverio Calicura", "Virginia Sullivan", "Martinez, California", "Watts Towers", "Calicura family"]) assert.ok(got.includes(want), `${want} in ${got.join(" | ")}`);
    const doc = jsonIn(join(other, "src/model/records")).find((x) => x.kind === "document");
    for (const c of names) {
      assert.match(c.target, /^[a-z0-9-]+#p\d+$/, "cites its passage");
      assert.ok(doc.passages.some((p: { id: string; text: string }) => c.target.endsWith(`#${p.id}`) && p.text.includes(c.proposed_text)), `${c.proposed_text} stands in its passage`);
      assert.match(c.reason, /built-in name patterns/);
    }
    assert.ok(!got.some((n) => /^(In|The|He|Friends)\b/.test(n)), "sentence openers are not names");
  });
});

describe("dismissed names stay dismissed on a re-pull (at the desk, no model)", () => {
  let site: Awaited<ReturnType<typeof serve>>;
  let b: Box;
  let dir: string;
  before(async () => {
    const routes = new Map<string, { type: string; body: Uint8Array | string }>([["/post/sam", { type: "text/html; charset=utf-8", body: albumHtml() }]]);
    for (let i = 1; i <= 35; i++) routes.set(`/img/p${i}.png`, { type: "image/png", body: png(i) });
    site = await serve(routes);
    dir = freshMuseum("album-desk");
    const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "m");
    b = await box(dir, tmp("album-state"));
  });
  after(() => {
    site.server.close();
    b.server.close();
  });
  it("pull with no model, dismiss a name, pull again: it stays dismissed and nothing doubles", async () => {
    const c = client(b.url);
    assert.equal((await c.req("setup", { code: b.setupCode, passcode: "owner passcode ok", name: "Owner" })).status, 200);
    const p1 = await c.req("pull", { url: `${site.url}/post/sam`, propose: true, modelUrl: "http://127.0.0.1:9" });
    assert.equal(p1.body.ok, true, JSON.stringify(p1.body));
    assert.ok(!JSON.stringify(p1.body.log).includes("no model reachable"));
    let st = (await c.req("state")).body;
    const watts = st.queue.find((q: any) => q.kind === "name" && q.proposed_text === "Watts Towers");
    assert.ok(watts, "proposed with no model");
    assert.equal((await c.req("decide", { ids: [watts.id], status: "rejected" })).status, 200);
    const total = st.queue.length;
    const p2 = await c.req("pull", { url: `${site.url}/post/sam`, propose: true, modelUrl: "http://127.0.0.1:9" });
    assert.equal(p2.body.ok, true, JSON.stringify(p2.body));
    st = (await c.req("state")).body;
    assert.equal(st.queue.length, total, "no duplicate proposals");
    assert.equal(st.queue.find((q: any) => q.id === watts.id).status, "rejected");
    assert.ok(JSON.stringify(p2.body.log).includes("already here"));
  });
});
