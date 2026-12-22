/**
 * The template-file finding (Build, 2026-12-21; fixed in the notes PR on Andrew's word the same day). The shareable copy leaves out a text
 * file that mentions something private, but the program's own template files (its tool scripts, its README) were scanned as if the owner
 * had written them, so a private title that shared their words ("Kept 0") made the copy drop a tool script. A file byte-identical to the
 * template is the program's, not the owner's: it stays. A file the owner wrote, or changed, is still checked. Data: SYNTHETIC.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { STRUCTURE } from "../src/init.ts";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const v = { rights_holder: "unknown", held: true, status: "verified", credit: "" };
const TOOL = "scripts/build-public.ts";

describe("notes gate: a template file is the program's, not the owner's writing (Andrew, 2026-12-21)", () => {
  let b: Box;
  let out: string;
  let dir: string;
  before(async () => {
    dir = freshMuseum("notes-tmpl");
    write(dir, "src/model/records/r-0001.json", { ...v, id: "r-0001", kind: "document", title: "Open letter", passages: [{ id: "p1", text: "Open words." }] });
    // Private titles that share words with the program's tool script ("kept"), as the phone-count fixtures once did.
    for (let i = 0; i < 3; i++) write(dir, `src/model/records/r-000${2 + i}.json`, { ...v, id: `r-000${2 + i}`, kind: "document", title: `Kept ${i}`, visibility: "private", passages: [] });
    // The control: a note of the owner's own, as plain text, naming a private title.
    writeFileSync(join(dir, "NOTES.md"), "The Kept 0 box is in the attic, beside something kept private.\n");
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    g("init", "-q", "-b", "main"); g("add", "-A"); g("commit", "-qm", "fixture");
    b = await box(dir, tmp("notes-tmpl-state"));
    const owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    const r = await owner.req("export?shareable=1");
    assert.equal(r.status, 200);
    const at = tmp("notes-tmpl-copy");
    writeFileSync(join(at, "x.tar.gz"), Buffer.from(r.body as ArrayBuffer));
    mkdirSync(join(at, "out"));
    execFileSync("tar", ["-xzf", join(at, "x.tar.gz"), "-C", join(at, "out")]);
    out = join(at, "out");
  });
  after(() => b?.server.close());

  it("fixture: the tool script is the template's, byte for byte, and shares a word with the private titles", () => {
    assert.ok(readFileSync(join(dir, TOOL)).equals(readFileSync(join(STRUCTURE, TOOL))));
    assert.match(readFileSync(join(dir, TOOL), "utf8"), /\bkept\b/i);
  });
  it("attack: a template file that mentions a private title's word stays in the copy, unchanged", () => {
    assert.ok(existsSync(join(out, TOOL)), `${TOOL} was left out of the copy`);
    assert.ok(readFileSync(join(out, TOOL)).equals(readFileSync(join(STRUCTURE, TOOL))));
  });
  it("control: the owner's own text file naming a private title is still left out", () => {
    assert.ok(!existsSync(join(out, "NOTES.md")), "the owner's note naming a private record is in the copy");
  });
});
