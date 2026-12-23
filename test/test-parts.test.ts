/** The suite in parts for CI (Shuck, 2026-12-23): no test may be left out, and the check must say so when one is. */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmp } from "./helpers.ts";

const root = fileURLToPath(new URL("../", import.meta.url));
const script = join(root, "scripts/test-part.mjs");
type Row = { file: string; pass: number; fail: number; skipped: number };
type Report = { part: number; of: number; exit: number; files: Row[] };
const { partOf, problems, testFiles } = (await import(pathToFileURL(script).href)) as {
  partOf: (f: string[], part: number, of: number) => string[]; problems: (f: string[], r: Report[], of: number) => string[]; testFiles: (root: string) => string[];
};
const ok = (file: string): Row => ({ file, pass: 1, fail: 0, skipped: 0 });
const files = testFiles(root);
const good = (): Report[] => [1, 2, 3].map((part) => ({ part, of: 3, exit: 0, files: partOf(files, part, 3).map(ok) }));

describe("the test suite in parts", () => {
  it("the parts hold every file `npm test` runs, once each, and CI runs every part and checks them", () => {
    const npm = readdirSync(join(root, "test")).filter((f) => f.endsWith(".test.ts")).map((f) => `test/${f}`).sort();
    assert.deepEqual(files, npm, "a test file in a folder of its own is run by the parts but not by `npm test`");
    assert.deepEqual([1, 2, 3].flatMap((p) => partOf(files, p, 3)).sort(), files);
    const ci = readFileSync(join(root, ".github/workflows/ci.yml"), "utf8");
    assert.match(ci, /part: \[1, 2, 3\]/);
    assert.match(ci, /test-part\.mjs run \$\{\{ matrix\.part \}\} 3 test-reports/);
    assert.match(ci, /\n  test:\n    name: Typecheck and test\n    needs: test-part\n    if: always\(\)\n/);
    assert.match(ci, /npm run typecheck\n[\s\S]*test-part\.mjs check 3 test-reports/);
  });
  it("control: complete reports pass", () => assert.deepEqual(problems(files, good(), 3), []));
  it("a file no part ran, one that ran twice, one that ran no test, a failure, a missing part, and a bad ending are each named", () => {
    const say = (change: (r: Report[]) => void) => { const r = good(); change(r); return problems(files, r, 3).join("\n"); };
    assert.equal(say((r) => void r[0].files.shift()), `${files[0]}: no part ran it`);
    assert.equal(say((r) => void r[1].files.push(ok(files[0]))), `${files[0]}: ran 2 times`);
    assert.equal(say((r) => void (r[0].files[0].pass = 0)), `${files[0]}: ran no test`);
    assert.equal(say((r) => void (r[0].files[0].fail = 2)), `${files[0]}: 2 failed`);
    assert.match(say((r) => void r.pop()), /^part 3 of 3: no single report\n/);
    assert.equal(say((r) => void (r[2].exit = 1)), "part 3: ended with 1");
    assert.equal(say((r) => void r[0].files.push(ok("test/gone.test.ts"))), "test/gone.test.ts: reported, but not a test file here");
  });
  it("from the command line: a missing report ends with an error, not a pass", () => {
    const dir = tmp("parts");
    mkdirSync(dir, { recursive: true });
    const check = () => spawnSync(process.execPath, [script, "check", "3", dir], { encoding: "utf8" });
    assert.equal(check().status, 1);
    for (const r of good()) writeFileSync(join(dir, `part-${r.part}.json`), JSON.stringify(r));
    assert.equal(check().status, 0);
    writeFileSync(join(dir, "part-2.json"), JSON.stringify({ ...good()[1], files: good()[1].files.slice(1) }));
    const r = check();
    assert.equal(r.status, 1);
    assert.ok(r.stderr.includes(`${good()[1].files[0].file}: no part ran it`));
  });
});
