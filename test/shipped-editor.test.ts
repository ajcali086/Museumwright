/** The build passes over the built-in editor's own scripts, by path and SHA-256, and nothing else (Andrew, 2026-12-30: the photo-save speed-up). */
import assert from "node:assert/strict";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";
import { asShipped, shippedPaths } from "../structure/scripts/lib/shipped.ts";
import { freshMuseum, run } from "./helpers.ts";

const STRUCTURE = new URL("../structure/", import.meta.url), EDITOR = shippedPaths[0], TITLE = "The Quill feather Letters";
const bytes = readFileSync(new URL(EDITOR, STRUCTURE));
const hidden = (dir: string, title: string) => writeFileSync(join(dir, "src/model/records/r-0009.json"), JSON.stringify({ id: "r-0009", kind: "image", title, status: "verified", visibility: "private", held: false }));

it("the list is the editor's scripts as they are shipped, and all of them", () => {
  for (const p of shippedPaths) assert.ok(asShipped(p, () => readFileSync(new URL(p, STRUCTURE))), p);
  const scripts = (readdirSync(new URL("public/admin/vendor/", STRUCTURE), { recursive: true }) as string[]).map((f) => f.replace(/\\/g, "/")).filter((f) => f.endsWith(".js"));
  assert.deepEqual(scripts.map((f) => `public/admin/vendor/${f}`).sort(), [...shippedPaths].sort());
  assert.match(readFileSync(new URL("public/admin/index.html", STRUCTURE), "utf8"), new RegExp(EDITOR.slice("public".length).replace(/\./g, "\\.")));
});

it("attack: one byte changed, another file's bytes, or the same bytes at any other path: not passed over, and only a listed file is read", () => {
  const one = Buffer.from(bytes); one[one.length >> 1] ^= 1;
  assert.equal(asShipped(EDITOR, () => one), false);
  assert.equal(asShipped(EDITOR, () => readFileSync(new URL(shippedPaths[1], STRUCTURE))), false);
  assert.equal(asShipped(EDITOR, () => bytes.subarray(0, -1)), false);
  for (const p of ["public/editor.js", `./${EDITOR}`, EDITOR.toUpperCase(), EDITOR.replace("vendor/", "vendor//"), "__proto__", "constructor"]) assert.equal(asShipped(p, () => assert.fail(`${p} was read`)), false, p);
});

it("attack: a private title written into the editor's script, at the same size or at its end, stops the build, as does one in a copy of it", () => {
  const dir = freshMuseum("shipped-editor"), at = join(dir, EDITOR);
  hidden(dir, TITLE);
  assert.equal(run(dir, "scripts/build-public.ts").code, 0, run(dir, "scripts/build-public.ts").out);
  const swapped = Buffer.from(bytes); swapped.write(`/* ${TITLE} */`, 1_000_000);
  assert.equal(swapped.length, bytes.length);
  for (const [how, put] of [
    ["same size", () => writeFileSync(at, swapped)],
    ["at its end", () => writeFileSync(at, Buffer.concat([bytes, Buffer.from(`\n// ${TITLE}`)]))],
    ["a copy beside it", () => { writeFileSync(at, bytes); writeFileSync(join(dir, "public/admin/vendor/editor.js"), swapped); }],
  ] as const) {
    put();
    const r = run(dir, "scripts/build-public.ts");
    assert.notEqual(r.code, 0, how);
    assert.match(r.out, /public\/admin\/vendor\/\S+ mentions something kept private/, how);
    assert.ok(!r.out.includes(TITLE), how);
  }
});

it("control: a private title that the editor's own words happen to hold doesn't stop the build; in a page it does", () => {
  const dir = freshMuseum("shipped-editor-words"), own = "Sign In Using Access Token";
  hidden(dir, own);
  assert.ok(bytes.toString("utf8").toLowerCase().includes("access token"));
  assert.equal(run(dir, "scripts/build-public.ts").code, 0, run(dir, "scripts/build-public.ts").out);
  writeFileSync(join(dir, "public/note.html"), `<p>${own}</p>`);
  assert.notEqual(run(dir, "scripts/build-public.ts").code, 0);
});
