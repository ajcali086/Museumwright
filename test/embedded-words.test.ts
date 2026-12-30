/** Words packed inside a hand-written page, a picture or a script reach the site and the shared copy as they are: they are opened and judged too (Duet's V2 of #138). Data: SYNTHETIC. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";
import { randomBytes } from "node:crypto";
import { crc32, deflateSync } from "node:zlib";
import { onlyPicture } from "../src/media.ts";
import { shownTexts } from "../src/notescan.ts";
import { breaches, museumIndex } from "../src/notegate.ts";
import { shareableArchive } from "../src/serve/shareable.ts";
import { createVault, emptyRegister, writeRegister } from "../src/vault.ts";
import { freshMuseum, run, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const SERIAL = "82746193", T = `Our slab, serial ${SERIAL}, paid 7321.`;
const jpg = readFileSync(new URL("./fixtures/angie/plate-01.jpg", import.meta.url));
const seg = (marker: number, data: string | Buffer) => { const b = Buffer.from(data), n = Buffer.alloc(2); n.writeUInt16BE(b.length + 2); return Buffer.concat([Buffer.from([0xff, marker]), n, b]); };
const inJpg = (...parts: Buffer[]) => Buffer.concat([jpg.subarray(0, 2), ...parts, jpg.subarray(2)]);
const chunk = (type: string, data: Buffer) => { const body = Buffer.concat([Buffer.from(type), data]), len = Buffer.alloc(4), crc = Buffer.alloc(4); len.writeUInt32BE(data.length); crc.writeUInt32BE(crc32(body)); return Buffer.concat([len, body, crc]); };
const png = (...extra: Buffer[]) => Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), chunk("IHDR", Buffer.from([0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0])), ...extra, chunk("IDAT", deflateSync(Buffer.from([0, 0]))), chunk("IEND", Buffer.alloc(0))]);
const gif = (...extra: Buffer[]) => Buffer.concat([Buffer.from("GIF89a"), Buffer.from([1, 0, 1, 0, 0x80, 0, 0, 0, 0, 0, 255, 255, 255]), ...extra, Buffer.from([0x2c, 0, 0, 0, 0, 1, 0, 1, 0, 0, 2, 2, 0x44, 1, 0, 0x3b])]);
const b64 = (x: Buffer | string) => Buffer.from(x).toString("base64");
const zt = chunk("zTXt", Buffer.concat([Buffer.from("Comment\0\0"), deflateSync(Buffer.from(SERIAL))]));
const uri = (b: Buffer, type = "image/png") => `data:${type};base64,${b64(b)}`;
const lines = (s: string) => s.replace(/(.{40})/g, "$1\n");

const git = (dir: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir });
const museum = (name: string, records: Record<string, object>, files: Record<string, string | Buffer>) => {
  const dir = freshMuseum(name);
  for (const d of ["media/uploads", "private/register"]) mkdirSync(join(dir, d), { recursive: true });
  for (const [id, r] of Object.entries(records)) writeFileSync(join(dir, `src/model/records/${id}.json`), JSON.stringify({ id, kind: "image", title: "A slab", status: "verified", visibility: "public", held: true, credit: "", rights_holder: "unknown", ...r }));
  for (const [f, b] of Object.entries(files)) writeFileSync(join(dir, f), b);
  git(dir, "init", "-q"); git(dir, "add", "-A", "-f"); git(dir, "commit", "-qm", "x");
  const { key } = createVault(dir, "owner passcode ok");
  writeRegister(dir, key, "r-0001", { ...emptyRegister(), fields: { cert_number: SERIAL } });
  const copy = () => {
    const at = tmp(`${name}-copy`);
    execFileSync("tar", ["-xzf", "-", "-C", at], { input: shareableArchive(dir, (into) => { execFileSync("sh", ["-c", `git archive HEAD | tar -x -C "${into}"`], { cwd: dir }); }, key) });
    return { at, list: execFileSync("find", [".", "-type", "f"], { cwd: at, encoding: "utf8" }).trim().split("\n").map((f) => f.slice(2)) };
  };
  return { dir, key, copy };
};

it("attack: words in a picture inside a page, in base64 a script opens, and in a picture put in public/; control: the same with nothing private", () => {
  const bad: Record<string, string | Buffer> = {
    "text.html": `<img src="${uri(png(chunk("tEXt", Buffer.from(`Comment\0${SERIAL}`))))}">`,
    "packed.html": `<img src="${uri(png(zt))}">`,
    "lines.html": `<img src="${lines(uri(png(chunk("tEXt", Buffer.from(`Comment\0${T}`)))))}">`,
    "jpeg.html": `<img src='${uri(inJpg(seg(0xfe, SERIAL)), "image/jpeg")}'>`,
    "percent.html": `<img src="data:image/png,${[...png(chunk("tEXt", Buffer.from(`Comment\0${SERIAL}`)))].map((c) => `%${c.toString(16).padStart(2, "0")}`).join("")}">`,
    "atob.html": `<p id=a></p><script>a.textContent = atob("${b64(T)}")</script>`,
    "atob.js": `const x = '${b64(T).replace(/=+$/, "")}'; show(atob(x));`,
    "joined.js": `show(atob("${b64(T).slice(0, 20)}" + "${b64(T).slice(20)}"));`,
    "urlsafe.js": `open("${b64(`${T}???>>>`).replace(/\+/g, "-").replace(/\//g, "_")}")`,
    "drawing.svg": `<svg xmlns="http://www.w3.org/2000/svg"><image href="${uri(png(zt))}"/></svg>`,
    "nested.html": `<iframe src="${uri(Buffer.from(`<img src="${uri(png(zt))}">`), "text/html")}"></iframe>`,
    "style.css": `a { background: url(${uri(png(zt))}) }`,
    "photo.jpg": inJpg(seg(0xfe, SERIAL)), "photo.png": png(zt),
  };
  const good: Record<string, string | Buffer> = {
    "fine.html": `<img src="${uri(png(chunk("tEXt", Buffer.from("Software\0A drawing program"))))}"><script>atob("${b64("Welcome to the museum.")}")</script>`,
    "fine.js": `const integrity = "sha384-${b64(jpg.subarray(0, 48))}";`, "fine.jpg": jpg, "fine.png": png(),
  };
  const m = museum("embedded-words", { "r-0001": { media: ["media/uploads/a.jpg"] } }, { "media/uploads/a.jpg": jpg, ...Object.fromEntries(Object.entries({ ...bad, ...good }).map(([f, b]) => [`public/${f}`, b])) });
  assert.deepEqual(breaches(m.dir, museumIndex(m.dir, m.key)).map((b) => b.id).sort(), Object.keys(bad).map((f) => `public/${f}`).sort());
  const { list, at } = m.copy();
  for (const f of Object.keys(good)) assert.ok(list.includes(`public/${f}`), f);
  for (const f of Object.keys(bad)) if (!f.startsWith("photo.")) assert.ok(!list.includes(`public/${f}`), f);
  for (const f of ["photo.jpg", "photo.png"]) assert.deepEqual(readFileSync(join(at, "public", f)), Buffer.from(onlyPicture(bad[f] as Buffer, f.slice(-3))!), "the picture alone");
});

it("attack: words left in a photograph's kept parts keep it out of a copy; a GIF and a photograph cut off before its end go as pictures", () => {
  const words = Buffer.from(` ${T} `), cut = jpg.subarray(0, jpg.length - 300);
  const files: Record<string, Buffer> = {
    "a.jpg": jpg, "reserved.jpg": inJpg(seg(0xf7, words)), "profile.jpg": inJpg(seg(0xe2, Buffer.concat([Buffer.from("ICC_PROFILE\0\x01\x01"), words]))), "inside.jpg": Buffer.concat([jpg.subarray(0, -40), words, jpg.subarray(-40)]),
    "profile.png": png(chunk("iCCP", Buffer.concat([Buffer.from("x\0\0"), deflateSync(words)]))),
    "cut.jpg": cut, "still.gif": gif(), "said.gif": gif(Buffer.concat([Buffer.from([0x21, 0xfe, SERIAL.length]), Buffer.from(SERIAL), Buffer.from([0])])),
  };
  const m = museum("words-in-pictures", Object.fromEntries(Object.keys(files).map((f, i) => [`r-000${i + 1}`, { media: [`media/uploads/${f}`] }])), Object.fromEntries(Object.entries(files).map(([f, b]) => [`media/uploads/${f}`, b])));
  const { list, at } = m.copy();
  assert.deepEqual(list.filter((f) => f.startsWith("media/uploads/") && !f.endsWith(".gitkeep")).map((f) => f.slice(14)).sort(), ["a.jpg", "cut.jpg", "said.gif", "still.gif"]);
  assert.deepEqual(readFileSync(join(at, "media/uploads/said.gif")), gif(), "its comment is gone");
  assert.deepEqual([...readFileSync(join(at, "media/uploads/cut.jpg")).subarray(-2)], [0xff, 0xd9]);
  assert.equal(run(at, "scripts/check-model.ts").code, 0, run(at, "scripts/check-model.ts").out);
  assert.equal(run(at, "scripts/build-public.ts").code, 0, run(at, "scripts/build-public.ts").out);
});

it("a page with large photographs written into it, or one long packed run, is judged soon (Duet's V2 of #139)", () => {
  const photo = () => Buffer.concat([Buffer.from([255, 216, 255, 224]), randomBytes(165 * 1024)]).toString("base64");
  const wrapped = photo().replace(/(.{76})/g, "$1\n"), secret = Buffer.from("the number is 82746193").toString("base64");
  for (const [what, page] of [
    ["one photograph", `<img src="data:image/jpeg;base64,${photo()}">`], ["wrapped over lines", `<img src="data:image/jpeg;base64,${wrapped}">`],
    ["a gallery", Array.from({ length: 10 }, () => `<img src="data:image/jpeg;base64,${photo()}">`).join("\n")],
    ["one long run in a script", `<script>var x="${photo()}"</script>`], ["many short pieces", `<script>var x="${`abcdefghij" + "`.repeat(20000)}"</script>`],
  ] as const) {
    const t = Date.now(), said = shownTexts(`${page}<script>atob("${secret}")</script>`), took = Date.now() - t;
    assert.ok(said.some((x) => x.includes("82746193")), `${what}: what stands after it is still read`);
    assert.ok(took < 5000, `${what} took ${took} ms`);
  }
});
