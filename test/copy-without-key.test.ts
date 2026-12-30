/** A copy taken without the passcode (an operator, or before the box is unlocked) can't be checked against what is sealed: the owner's own pages and texts stay out of it. Data: SYNTHETIC. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";
import { shareableArchive } from "../src/serve/shareable.ts";
import { createVault, emptyRegister, writeRegister } from "../src/vault.ts";
import { freshMuseum } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
it("attack: a hand-written page and a text that give a sealed serial number; control: with the key only those go, and with no vault none do", () => {
  const dir = freshMuseum("copy-without-key");
  for (const d of ["private/register", "media/uploads", "docs"]) mkdirSync(join(dir, d), { recursive: true });
  writeFileSync(join(dir, "src/model/records/r-0001.json"), JSON.stringify({ id: "r-0001", kind: "object", title: "A slab", status: "verified", visibility: "public", held: false, credit: "", rights_holder: "unknown", media: ["media/uploads/porch.jpg"] }));
  const says = ["public/zz-page.html", "docs/notes.md", "docs/list.csv", "docs/own.json"], plain = ["public/zz-clean.html", "docs/plain.txt"];
  for (const f of says) writeFileSync(join(dir, f), f.endsWith("json") ? '{"serial":"ZR-4418"}' : "Our slab, serial ZR-4418.");
  for (const f of plain) writeFileSync(join(dir, f), "Welcome.");
  copyFileSync(new URL("./fixtures/angie/plate-01.jpg", import.meta.url), join(dir, "media/uploads/porch.jpg"));
  for (const a of [["init", "-q"], ["add", "-A"], ["commit", "-qm", "x"]]) execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir });
  const copy = (key?: Buffer) => execFileSync("tar", ["-tzf", "-"], { input: shareableArchive(dir, (into) => { execFileSync("sh", ["-c", `git archive HEAD | tar -x -C "${into}"`], { cwd: dir }); }, key) }).toString();
  const has = (list: string, f: string) => list.includes(f);
  const before = copy();
  for (const f of [...says, ...plain]) assert.ok(has(before, f), `no vault, nothing sealed: ${f}`);
  const { key } = createVault(dir, "owner passcode ok");
  writeRegister(dir, key, "r-0001", { ...emptyRegister(), fields: { cert_number: "ZR4418" } });
  const locked = copy(), open = copy(key);
  for (const f of says) { assert.ok(!has(locked, f), `without the key: ${f}`); assert.ok(!has(open, f), `with it: ${f}`); }
  for (const f of plain) { assert.ok(!has(locked, f), `can't be told apart without the key: ${f}`); assert.ok(has(open, f), f); }
  for (const f of ["src/model/records/r-0001.json", "media/uploads/porch.jpg", "scripts/build-public.ts", "package.json", "src/model/museum.json"]) assert.ok(has(locked, f), `still in the copy: ${f}`);
});
