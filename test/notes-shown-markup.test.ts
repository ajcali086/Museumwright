/**
 * The notes gate and hand-written pages as a browser shows them (MW-OVS-041, the designers, 2026-12-25; Andrew: "Fix MW-OVS-041 in its own
 * PR after #123"). The gate read a page as it was typed, so a private title passed when a tag stood inside a word, when a letter or a space
 * was spelled by name, when it stood in a link's address, or when it was written backwards. Data: SYNTHETIC (made-up names).
 */
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser, type Page } from "playwright-core";
import { noteIndex, overlaps, scanFile, shownTexts } from "../src/notescan.ts";
import { executablePath, noBrowser } from "./admin/browser.ts";
import { freshMuseum, run } from "./helpers.ts";

const { PNG } = createRequire(import.meta.url)("pngjs");
const T = "The Quillfeather Letters", BODY = "Hesper Quillfeather buried the strongbox beneath the third willow by the old mill race";
const idx = noteIndex({ titles: [T, "Grandma's Quill Diary", "Léa Moreau", "Brannagh", "Košedla"], texts: [BODY] });
const back = (s: string) => [...s].reverse().join("");
const scan = (html: string, name = "x.html") => { const b = Buffer.from(html); return scanFile(name, b.length, (n) => b.subarray(0, n), idx); };
const math = (k: string) => [..."Quillfeather"].map((c) => `&${c}${k};`).join("");
const b64 = (s: string) => Buffer.from(s).toString("base64");

/** What each is, the markup, and the words Chromium must show for it to count as an attack. */
const SHOWN: [string, string][] = [
  ["an empty tag inside a word", "The Quill<b></b>feather Letters"], ["bold inside a word", "The Qu<b>ill</b>feather Letters"], ["a place to break a word", "The Quill<wbr>feather Letters"],
  ["a comment inside a word", "The Quill<!-- a > b -->feather Letters"], ["a comment that ends early", "The Quill<!-->feather Letters"], ["a comment ended the odd way", "The Quill<!-- x --!>feather Letters"],
  ["a tag with > in a value", `The Quill<i title="a > b">f</i>eather Letters`], ["a tag of the page's own making", "The Quill<x-y>feather</x-y> Letters"],
  ["after a stray equals sign and quote", `<i =">The Quill<b></b>feather Letters<i title="">`], ["after a quote in a tag's own name", `<x=">The Quill<b></b>feather Letters<i title="">`], ["after a quote in an unquoted value", `<i a=b"c>The Quill<b></b>feather Letters<i title="">`],
  ["after a quote in a mark that is no tag", `<!x a=">The Quill<b></b>feather Letters<i title="">`], ["after a quote in a closing mark that is no tag", `</ a=">The Quill<b></b>feather Letters<i title="">`], ["after two values run together", `<i a="b"c=">d">The Quill<b></b>feather Letters`],
  ["after a comment opened in the page's title", `<title>a <!-- b</title>The Quill<b></b>feather Letters`], ["after a comment opened in a style", `<style>a <!-- b</style>The Quill<b></b>feather Letters`], ["after a script with a tag in its words", `<script>"<i a='"</script>The Quill<b></b>feather Letters`],
  ["a script inside a word", "The Quill<script>1</script>feather Letters"], ["a style inside a word", "The Quill<style>p{}</style>feather Letters"],
  ["tags inside every word, in cells", "<table><tr><td>The<td>Quill<b>feather</b><td>Let<i>ters</i></table>"], ["a one-word title", "<p>About Bran<b>nagh</b>, today</p>"],
  ["eight words, one of them split", "the strong<b>box</b> beneath the third willow by the"], ["eight words over two lines, one of them split", "<p>the strong<b>box</b> beneath</p><p>the third willow by the</p>"],
  ["math letters by name (opf)", `The ${math("opf")} Letters`], ["math letters by name (scr)", `The ${math("scr")} Letters`], ["math letters by name (fr)", `The ${math("fr")} Letters`],
  ["spaces by name", "The&nbsp;Quillfeather&nbsp;Letters"], ["spaces by name, no semicolon", "The&nbsp Quillfeather&ensp;Letters"], ["an apostrophe by name", "Grandma&rsquo;s Quill Diary"], ["an accented letter by name", "L&eacute;a Moreau"], ["an accented letter by name, no semicolon", "L&eacutea Moreau"], ["joined letters by name", "The Quill&#102;eather Letters"],
  ["written backwards (bdo)", `<bdo dir="rtl">${back(T)}</bdo>`], ["written backwards (bdo, no quotes, capitals)", `<BDO DIR=RTL>${back(T)}</BDO>`], ["written backwards with a tag inside", `<bdo dir="rtl">${back("feather Letters")}<x-y>${back("The Quill")}</x-y></bdo>`],
  ["one word backwards (bdo)", `The <bdo dir="rtl">${back("Quillfeather")}</bdo> Letters`], ["written backwards (a direction mark)", `\u202e${back(T)}\u202c`], ["written backwards (a direction mark by number)", `&#8238;${back(T)}&#x202c;`],
  ["written backwards (a style)", `<span style="direction:rtl;unicode-bidi:bidi-override">${back(T)}</span>`],
  ...["</div>", "</li>", "</section>", "<tr>", "<td>", "</td>", "<tbody>", "<head>", "<body>", "<html>", "</body>", "</html>", "<frame>", `<img alt="">`, "<img width=0 height=0>", "<input type=hidden>", "</form>", "</h2>", "<![CDATA[x>", "<audio>x</audio>", "<datalist>x</datalist>", "<dialog>x</dialog>", "<title>x</title>"].map((t): [string, string] => [`a tag that shows nothing there: ${t}`, `The Quill${t}feather Letters`]),
  ["a form in a form", "<form>The Quill<form>feather Letters</form>"], ["a form ended under another tag", "<form><div>The Quill</form>feather Letters</div>"], ["an end tag from outside the cell", "<div><table><tr><td>The Quill</div>feather Letters</table></div>"],
  ["a list item's end from inside another list", "<ul><li><ul style='list-style:none'>The Quill</li>feather Letters</ul></ul>"], ["words loose in a table", "The <table>Quill<tr>feather Letters</table>"], ["words loose in a table, after a cell", "The <table><tr><td>x</td>Quill</tr>feather Letters</table>"],
  ["words in a frame that a choice in a list shows as words", "<option>The Quill</iframe><iframe>feather Letters"],
  ["words in a style that a choice shows as words", "<option>The Quill<style>feather Letters</style>"],
  ["words over a word (ruby)", "The <ruby>Quill<rt>x</rt></ruby>feather Letters"], ["words over a word (ruby, with brackets)", "The <ruby>Quill<rp>(</rp><rt>x</rt><rp>)</rp></ruby>feather Letters"],
  ["one word backwards (a style)", `The <span style="direction:rtl;unicode-bidi:bidi-override">${back("Quillfeather")}</span> Letters`], ["one word backwards (a style, escaped)", `The <span style="direction:rtl;unicode-bidi:bid\\69-override">${back("Quillfeather")}</span> Letters`],
  ["written backwards (a style, escaped)", `<span style="direction:rtl;unicode-bidi:bid\\69-override">${back(T)}</span>`], ["one word backwards (a class)", `<style>i, div .q{direction:rtl;unicode-bidi:bidi-override}</style><div>The <x-y class="a q">${back("Quillfeather")}</x-y> Letters`],
  ["one word backwards (the other override)", `The <span style="direction:rtl;unicode-bidi:isolate-override">${back("Quillfeather")}</span> Letters`],
  ["written backwards over two lines of the file", `<bdo dir=rtl>${back("Letters")}\n${back("The Quillfeather")}</bdo>`], ["a word forwards in words backwards", `<bdo dir=rtl>${back("feather Letters")}<bdo dir=ltr>The Quill</bdo></bdo>`],
  ...[`The <input value="Quillfeather"> Letters`, `The <input placeholder='Quillfeather'> Letters`, `The Quill<img alt="feather"> Letters`, `The Quill<img src="missing.jpg" alt=feather> Letters`, `The Quill<image src="missing.jpg" alt=feather> Letters`,
    `The <input type=submit value="Quillfeather"> Letters`, `The <input type=button value="Quill&#102;eather"> Letters`, `The <input type=image alt="Quillfeather"> Letters`, `The <textarea placeholder="Quillfeather"></textarea> Letters`,
    `The <textarea>Quillfeather</textarea> Letters`, `The <select><option label="Quillfeather"></select> Letters`, `The <select><option>x<option selected>Quillfeather<option>y</select> Letters`, `The <select><option>Quillfeather<option>y</select> Letters`,
    `The <input title=" value='x' " value="Quillfeather"> Letters`, `The <input value="Quillfeather" value="x"> Letters`, `<input value="The"> <input value="Quill<b>"> x <p>The <input value="Quillfeather"> Letters`,
  ].map((h): [string, string] => [`words drawn from an attribute, or in a control: ${h}`, h]),
  ...["<select><option disabled>x<option>#</select>", "<select><option disabled>x<option>#<option>y</select>", "<select><optgroup disabled label=g><option>x</optgroup><option>#</select>", "<select><optgroup disabled><option>x</optgroup><optgroup><option label=#></select>",
    "<select><option disabled>x<option hidden disabled>y<option>#</select>", "<select size=0><option disabled>x<option>#</select>", "<select size=2><option>x<option>#</select>", "<select multiple size=3><option>x<option>y<option>#</select>", "<option><select size=2><option>x<option>#</select>",
    `<input type=" hidden" value="#">`, `<input type="file " value="#">`, `<input type=number value=x placeholder="#">`, `<input type=number value="1." placeholder="#">`, `<img title="#">`, `<img src="missing.jpg" title="#">`, `<input type=image title="#">`,
  ].map((h): [string, string] => [`words in a control: ${h}`, `The ${h.replace("#", "Quillfeather")} Letters`]),
  ...["\n", "\r\n", "&#10;", "&#13;", "&NewLine;", "&#12;"].flatMap((end) => [`<input value="#">`, `<input type=search value="#">`, `<input placeholder="#">`, `<input type=password placeholder="#">`, `<input type=number placeholder="#">`]
    .map((h): [string, string] => [`a line's end in a box of one line: ${JSON.stringify(end)} ${h}`, `The ${h.replace("#", `Quill${end}feather`)} Letters`])),
  ["a box whose value is only a line's end", `The <input value="\n" placeholder="Quillfeather"> Letters`], ["a form feed in a bigger box", "The <textarea>Quill&#12;feather</textarea> Letters"], ["a form feed in a bigger box's hint", "The <textarea placeholder='Quill&#12;feather'></textarea> Letters"], ["a form feed in words as typed", "<pre>The Quill&#xC;feather Letters</pre>"], ["form feeds beside a tag", "<pre>The Quill&#12;&#x0c;<b></b>&#12;feather Letters</pre>"], ["a return by number in words as typed", "<pre>The Quill&#13;feather Letters</pre>"], ["a form feed in a choice", "The <select><option label='Quill&#12;feather'></select> Letters"], ["a form feed in a button", `The <input type=submit value="Quill&#12;feather"> Letters`],
  ...["&#12", "&#012", "&#13", "&#0013", "&#11", "&#11;", "&#xb;", "&#x0C;", "&#12&#11", "\v", "\u0085"].flatMap((code) => [`<pre>The Quill${code}feather Letters</pre>`, `The <input value="Quill${code}feather"> Letters`, `The <input placeholder="Quill${code}feather"> Letters`, `The Quill${code}<b></b>${code}feather Letters`].slice(0, /1[23]|C/.test(code) ? 3 : 4))
    .map((h): [string, string] => [`a control character: ${JSON.stringify(h)}`, h]),
  ...["Ko&#154;edla", "Ko&#154edla", "Ko&#x9a;edla", "The Quill&#129;feather Letters", "The Quill&#129feather Letters", "The Quill&#x81;feather Letters"].map((h): [string, string] => [`a letter by its old number: ${h}`, h]),
  ["words in a drawing", "<svg width=400 height=40><text y=20>The Quill<tspan>feather</tspan> Letters</text></svg>"],
  ["a style's own words", `<style>#q::before{content:"The \\51uillfeather Letters"}</style><i id=q></i>`], ["a script's own words", `<script>document.write("The \\u0051uill\\x66eather Letters")</script>`], ["a script's own words, with a tag", `<script>document.write("The Quill<b></b>feather Letters")</script>`],
  ["a page inside the page (srcdoc)", `<iframe srcdoc="The Quill&lt;b&gt;&lt;/b&gt;feather Letters"></iframe>`], ["a page inside the page (base64)", `<iframe src="data:text/html;base64,${b64(T)}"></iframe>`], ["a page inside the page (base64, split)", `<iframe src="data:text/html;base64,${b64("The Quill<b></b>feather Letters")}"></iframe>`],
  ["a page inside the page (per cent)", `<iframe src="data:text/html,The%20Quill%3Cb%3E%3C/b%3Efeather%20Letters"></iframe>`],
];
/** Not drawn on the page, but there to be read. */
const READ: [string, string, string?][] = [
  ["a link's address", `<a href="/papers/The%20Quillfeather%20Letters.html">a page</a>`], ["a picture's description, letters by name", `<img alt="L&eacute;a Moreau">`], ["a style file", `#q::before { content: "\\54 he \\51uillfeather Letters" }`, "x.css"],
  ["a script file", `t = "\\u{54}he \\u0051uillfeather Letters"`, "x.js"], ["a drawing", `<svg xmlns="http://www.w3.org/2000/svg"><text>The Quill<tspan>feather</tspan> Letters</text></svg>`, "x.svg"], ["CDATA in a drawing", `<svg><text>The Quill<![CDATA[feather]]> Letters</text></svg>`, "x.svg"],
  ["markup inside a JSON file", JSON.stringify({ body: "The Quill<b></b>feather Letters" }), "x.json"], ["a page whose value never closes its quote", `<i title="x>The Quill<b></b>feather Letters`], ["UTF-16", "", "le"],
];

describe("notes gate: a private title or passage hidden by markup (MW-OVS-041)", () => {
  for (const [what, html] of SHOWN) it(`attack: ${what}`, () => assert.equal(scan(`<!doctype html><meta charset="utf-8"><p>x</p>${html}`), "mentions"));
  for (const [what, text, name] of READ) it(`attack: ${what}`, () => {
    if (name === "le") { const b = Buffer.from("\ufeffThe Quill<b></b>feather Letters", "utf16le"); return assert.equal(scanFile("x.html", b.length, (n) => b.subarray(0, n), idx), "mentions"); }
    assert.equal(scan(text, name), "mentions");
  });
  it("control: ordinary pages, styles, scripts and drawings are clean", () => {
    for (const [name, text] of [
      ["a.html", `<!doctype html><title>The mill</title><style>a::before{content:"\\2192"}</style><p>The <b>Quill</b> and the <i>feather</i>: letters&nbsp;from L&eacute;on, caf&eacute; &amp; bar.</p><script>if (a<b && c>d) x("\\u00e9")</script>`],
      ["b.html", `<ul><li>The Quill<li>feather Letters</ul>`], ["c.html", `<p>The Quill</p><p>feather Letters</p>`], ["c2.html", `<div>The Quill</div>feather Letters`], ["c3.html", `The Quill<br>feather Letters`], ["c4.html", `<table><tr><td>The Quill<td>feather Letters</table>`], ["c5.html", `<table><tr><td>The Quill</td></tr><tr><td>feather Letters</td></tr></table>`], ["c6.html", `<dl><dt>The Quill<dd>feather Letters</dl>`], ["c7.html", `<section><h2>The Quill</h2>feather <div>Letters</div></section>`], ["c9.html", `<form><label>The mill <input value="Quill"></label><p><input placeholder="feather Letters"></p><img src="a.jpg" alt="The Quill"><p>Letters</form>`], ["c10.html", `<p>The <select><option>Quill<option>feather</select> Letters`], ["c8.html", `<select><option>The Quill<option>feather Letters</select>`], ["d.html", `<bdo dir="rtl">llim ehT</bdo> <a href="/a%20b.html">100% wool, 5 < 6 > 4</a>`],
      ["e.html", `<p dir="rtl">${back(T)}</p>`], ["f.html", `<p>${back(T)}</p>`], ["g.svg", `<svg><path d="M0 0L10 10"/><text>Mill</text></svg>`], ["h.html", `<img src="data:image/png;base64,${b64("The mill by the river")}">`],
      ["i.html", `<iframe srcdoc="<p>The mill</p>"></iframe>`], ["j.txt", "a < b, &unknown; & so on \\ 50%"], ["k.html", ""],
    ] as const) assert.equal(scan(text, name), "clean", name);
  });
  it("attack: a title inside a picture written into a page: passed over until Duet's V2 of #138", () => assert.equal(scan(`<img src="data:image/png;base64,${b64(T)}">`, "h.html"), "mentions"));
  it("a note's free text is shown as it was typed, so it is judged as before", () => assert.equal(overlaps("L&eacute;a Moreau", idx), false));
  it("attack: a huge file made to stall the gate is still judged, and soon", () => {
    const n = 1 << 20, hit = "The Quill<b></b>feather Letters";
    for (const [what, unit] of [["open tags", "<"], ["tags", "<b>"], ["letters and tags", "a<b>"], ["open quotes", `<a b="`], ["comments", "<!---->"], ["open comments", "<!--"], ["scripts", "<script>"], ["direction marks", "\u202e"], ["bdo", "<bdo dir=rtl>"], ["names", "&eacute;"], ["per cents", "%41"], ["addresses", "data:,"], ["inner pages", `srcdoc="`], ["slashes", "\\51 "]] as const) {
      const big = unit.repeat(Math.floor(n / unit.length)), t = Date.now();
      assert.equal(scan(`${hit}\n${big}`), "mentions", what);
      scan(big);
      assert.ok(Date.now() - t < 15_000, `${what}: ${Date.now() - t} ms`);
    }
  });
});

describe("only what a reading changes is looked at again, and nothing slips past its edges", () => {
  const far = (n: number) => Array.from({ length: n }, (_, i) => `harvest${i} pond`).join(" ");
  it("attack: a split title deep in a big page, near other tags or far from them, and across a script taken out", () => {
    for (const n of [0, 1, 19, 20, 21, 39, 40, 41, 80, 81, 200, 5000]) {
      for (const html of ["The Quill<b></b>feather Letters", "The <!-- x -->Quill<i></i>feather &#76;etters", "The <script>1</script>Quill<b></b>feather Letters", "The&nbsp;Quillfeather Letters"])
        assert.equal(scan(`<p>${far(n)} ${html} ${far(n)}<b>x</b> ${far(n)}</p>`), "mentions", `${n} ${html}`);
      assert.equal(scan(`<p>${far(n)} The Quill<b></b>feather <i>harvest</i> ${far(n)}</p>`), "clean");
    }
  });
  it("attack: a title of sixty words whose only tag is at one end, or whose words stand far apart", () => {
    const words = Array.from({ length: 60 }, (_, i) => `word${i}`), big = noteIndex({ titles: [words.join(" "), T], texts: [] });
    const judge = (html: string) => { const b = Buffer.from(html); return scanFile("x.html", b.length, (n) => b.subarray(0, n), big); };
    for (const at of [0, 30, 59]) assert.equal(judge(`${far(300)} ${words.map((w, i) => (i === at ? `wo<b></b>${w.slice(2)}` : w)).join(", ")} ${far(300)}`), "mentions", `word ${at}`);
    assert.equal(judge(`The${" ".repeat(9000)}Quill<b></b>feather${" \n".repeat(9000)}Letters`), "mentions");
  });
  it("attack: the same words elsewhere in the page don't cover for a title the tags bring together", () => {
    const page = `The Quill mill. Old feather Letters of the harvest pond here. ${far(400)}`;
    assert.equal(scan(page), "clean");
    assert.equal(scan(`${page} The Quill<b></b>feather Letters of the harvest pond here.`), "mentions");
  });
  it("a chance page is judged as it would be if every reading were looked at whole", () => {
    let seed = 7;
    const pick = <X>(xs: X[]) => xs[(seed = (seed * 48271) % 2147483647) % xs.length];
    const bits = ["The ", "Quill", "feather ", "feather", "Letters", " ", "<b>", "</b>", "<p>", "<!-- x -->", "<script>", "</script>", "<style>", "</style>", "&nbsp;", "&#76;", "\\51", "%20", "<i a='", "'", "\"", ">", "<bdo dir=rtl>", "</bdo>", "\u200b", "pond ", far(30), far(90)];
    let hits = 0;
    for (let k = 0; k < 4000; k++) {
      const noise = () => (pick([0, 1, 2]) ? "" : Array.from({ length: 1 + (k % 3) }, () => pick(bits)).join(""));
      const html = [far(k % 50), " ", ...["The ", "Quill", "feather ", "Letters"].flatMap((w) => [noise(), w]), noise(), " ", far(k % 45)].join("");
      const whole = overlaps(html, idx) || shownTexts(html).some((x) => overlaps(x, idx));
      if (whole) hits++;
      assert.equal(scan(html) === "mentions", whole, JSON.stringify(html));
    }
    assert.ok(hits > 400 && hits < 3600, `${hits} of 4000`);
  });
});

describe("in Chromium", { skip: noBrowser }, () => {
  let browser: Browser, page: Page;
  before(async () => { browser = await chromium.launch({ executablePath }); page = await browser.newPage(); });
  after(async () => { await browser?.close(); });
  /** The page's words with those its controls and pictures draw, as Chromium itself has them. */
  const readAll = () => {
    for (const el of document.querySelectorAll("img, input, textarea, select")) {
      const e = el as HTMLInputElement & HTMLSelectElement & HTMLImageElement, type: string = e.type;
      const hint = (e.placeholder ?? "").replace(/[\r\n]/g, ""), rows = [...el.querySelectorAll("option")].map((o) => o.label);
      const said = el.localName === "img" ? e.getAttribute("alt") ?? e.title : el.localName === "select" ? (e.multiple || e.size > 1 ? rows.at(-1) ?? "" : e.selectedOptions[0]?.label ?? "")
        : el.localName === "textarea" ? e.value || e.placeholder : type === "image" ? e.getAttribute("alt") ?? (e.title || e.getAttribute("value") || "")
        : /^(hidden|checkbox|radio|color|range|file)$/.test(type) || (type === "password" && e.value) ? "" : e.value || (/^(submit|reset|button)$/.test(type) ? "" : hint);
      el.replaceWith(said.replace(/[\r\f\v\u0085]/g, ""));
    }
    return (document.body?.innerText ?? "").replace(/[\r\f\v\u0085]/g, "");
  };
  it("each attack is a real one: it is drawn just as the plain words are, or its words read so", async () => {
    const draw = async (html: string) => { await page.setContent(`<!doctype html><meta charset="utf-8"><body style="margin:8px;font:20px monospace">${html}`); await page.waitForTimeout(30); return PNG.sync.read(await page.screenshot({ clip: { x: 0, y: 0, width: 600, height: 60 } })).data; };
    const plainly = await draw(T), blank = await draw("");
    const apart = (a: Buffer, b: Buffer) => a.reduce((n, x, i) => n + (Math.abs(x - b[i]) > 64 ? 1 : 0), 0);
    const ink = apart(plainly, blank);
    assert.ok(ink > 1000);
    for (const [what, html] of SHOWN) {
      const drawn = await draw(html);
      const read = (await Promise.all(page.frames().map((f) => f.evaluate(() => document.body?.innerText ?? "")))).join(" ");
      const drawnWords = await page.evaluate(readAll);
      assert.ok(apart(drawn, plainly) < ink / 10 || // a letter may sit a fraction of a pixel off
        overlaps(read, idx) || overlaps(drawnWords, idx) || /style's own/.test(what), `${what}: ${read}`);
    }
  });
  it("chance pages of broken markup: what Chromium shows is what the check reads", async () => {
    const names = "div p li ul ol dl dt dd section h1 h2 table tr td th tbody thead caption col form button select option b i a span nobr x-y ruby rt rp body html head frame img input br hr wbr svg text math mi title textarea script style noscript template iframe object marquee audio video datalist dialog details summary fieldset legend center pre address label meter noembed xmp menu hgroup embed sub".split(" ");
    let seed = 41;
    const below = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const tag = (pool: string[]) => { const n = pool[below(pool.length)], k = below(20); return k < 10 ? `<${n}>` : k < 18 ? `</${n}>` : k < 19 ? "<!-- x -->" : `<${n}/>`; };
    const pages = Array.from({ length: 3000 }, () => {
      const pool = Array.from({ length: 2 + below(5) }, () => names[below(names.length)]);
      if (below(2)) pool.push("table", "tr", "td");
      const noise = (m: number) => Array.from({ length: below(m) }, () => tag(pool) + (below(9) ? "" : "pond ")).join("");
      return `<!doctype html>${noise(5)}${["The ", "Quill", "feather ", "Letters"].map((w) => w + noise(4)).join("")}`;
    });
    const page = await browser.newPage(); // its own: thousands of pages leave a browser's page slow
    await page.setContent("<iframe></iframe>");
    const shown = await page.evaluate((all) => all.map((html) => {
      const f = document.createElement("iframe");
      document.querySelector("iframe")!.replaceWith(f);
      const d = f.contentDocument!;
      d.open(); d.write(html); d.close();
      return d.body?.innerText ?? "";
    }), pages);
    await page.close();
    const real = pages.filter((_, i) => overlaps(shown[i], idx)), missed = real.filter((html) => scan(html) !== "mentions");
    assert.ok(real.length > 500, `${real.length}`);
    assert.deepEqual(missed, []);
  });
  it("chance pages of controls and pictures: what Chromium draws from them is what the check reads", async () => {
    let seed = 97;
    const pick = (xs: string[]) => xs[(seed = (seed * 48271) % 2147483647) % xs.length];
    const wraps = ["#", "#", "#", `<img alt="#">`, `<img src=x.jpg alt='#'>`, `<input value="#">`, `<input placeholder="#">`, `<input type=submit value="#">`, `<input type=hidden value="#">`, `<input type=checkbox value="#">`, `<input title=" value=x " value="#">`,
      `<textarea placeholder="#"></textarea>`, `<textarea>#</textarea>`, `<select><option>#</select>`, `<select><option>x<option selected>#<option>y</select>`, `<select><option label="#">x</select>`, `<select><option>#<option selected>x</select>`, `<select><option disabled>x<option>#</select>`, `<select><option disabled>#<option>x</select>`, `<select><optgroup disabled><option>x</optgroup><option>#</select>`, `<select><optgroup disabled><option>x<optgroup><option>#</select>`,
      `<select size=2><option>x<option>#</select>`, `<select multiple><option>#<option>x</select>`, `<img title="#">`, `<img alt="" title="#">`, `<input type=" hidden" value="#">`, `<input type=number value=x placeholder="#">`, `<input type=number value=1 placeholder="#">`, `<input type=password placeholder="#">`,
      `<input value="&#10;" placeholder="#">`, `<b>#</b>`, `<p>#</p>`, `<button>#</button>`, `<image alt="#">`];
    const cuts = [...Array.from({ length: 24 }, () => ""), "&#10;", "&#12", "&#11;", "&#13", "\v"]; // now and then a line's end or a control character inside the word
    const noise = ["", "", "", "", "<b>", "</p>", "<div>", "<table><tr><td>", "</table>", "<input>", "<img alt=''>", "<select>", "</select>", "<option>", "pond "];
    const pages = Array.from({ length: 3000 }, () => `<!doctype html>${["The ", "Quill", "feather ", "Letters"].map((w) => pick(noise) + pick(wraps).replace("#", `${w.slice(0, 2)}${pick(cuts)}${w.slice(2)}`)).join("")}${pick(noise)}`);
    const page = await browser.newPage(); // its own: thousands of pages leave a browser's page slow
    await page.setContent("<iframe></iframe>");
    const shown = await page.evaluate(([all, read]) => all.map((html: string) => {
      const f = document.createElement("iframe");
      document.querySelector("iframe")!.replaceWith(f);
      const d = f.contentDocument!;
      d.open(); d.write(html); d.close();
      return (f.contentWindow as unknown as { eval: (x: string) => string }).eval(`(${read})()`);
    }), [pages, readAll.toString()] as const);
    await page.close();
    const real = pages.filter((_, i) => overlaps(shown[i], idx));
    assert.ok(real.length > 250, `${real.length}`);
    assert.deepEqual(real.filter((html) => scan(html) !== "mentions"), []);
  });
});

it("attack: the site build refuses each page, by its own name and without quoting the title; a clean one builds", () => {
  const dir = freshMuseum("shown-markup"), v = { rights_holder: "unknown", held: true, status: "verified", credit: "", kind: "document" };
  writeFileSync(join(dir, "src/model/records/r-0009.json"), JSON.stringify({ ...v, id: "r-0009", title: T, visibility: "private" }, null, 2) + "\n");
  const put = (name: string, html: string) => { mkdirSync(dirname(join(dir, "public", name)), { recursive: true }); writeFileSync(join(dir, "public", name), html); };
  const pages = [["split.html", "The Quill<b></b>feather Letters"], ["named.html", "The&nbsp;Quillfeather&nbsp;Letters"], ["back.html", `<bdo dir="rtl">${back(T)}</bdo>`], ["math.html", `The ${math("opf")} Letters`]];
  for (const [name] of pages) put(name, "<p>The mill</p>");
  assert.equal(run(dir, "scripts/build-public.ts").code, 0);
  for (const [name, html] of pages) put(name, html);
  const r = run(dir, "scripts/build-public.ts");
  assert.notEqual(r.code, 0);
  for (const [name] of pages) assert.ok(r.out.includes(`public/${name}`), name);
  assert.ok(!/Quill/.test(r.out));
});
it("the museum's copy of the gate is the program's", () => assert.equal(readFileSync(new URL("../structure/scripts/lib/notescan.ts", import.meta.url), "utf8"), readFileSync(new URL("../src/notescan.ts", import.meta.url), "utf8")));
