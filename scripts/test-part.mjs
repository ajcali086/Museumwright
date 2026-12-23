/**
 * The full test suite in parts, so CI can run them side by side (Shuck, 2026-12-23: "Every test still runs"). `npm test` still runs all of it.
 *
 *   node scripts/test-part.mjs run 2 3 <report folder>    runs part 2 of 3, and writes what ran to part-2.json
 *   node scripts/test-part.mjs check 3 <report folder>    fails unless the 3 reports together hold every test file, once each, all passed
 *
 * The check lists the test files from the checkout again, not from the reports, so a file that no part ran is named.
 * This file is also the reporter that writes the report.
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

/** Registers no test of its own unless a packaged program was built first (the "Start the packaged program" jobs do that). */
const MAY_BE_EMPTY = ["test/exe.test.ts"];
/** Every test file, in any folder under test/. */
export const testFiles = (root) => readdirSync(join(root, "test"), { recursive: true, encoding: "utf8" }).filter((f) => f.endsWith(".test.ts")).map((f) => `test/${f.split(sep).join("/")}`).sort();
export const partOf = (files, part, of) => files.filter((_, i) => i % of === part - 1);

/** What is wrong with the reports, one line each; empty when every test file ran once and passed. */
export function problems(files, reports, of) {
  const out = [];
  const ran = reports.flatMap((r) => r.files);
  for (let p = 1; p <= of; p++) if (reports.filter((r) => r.part === p && r.of === of).length !== 1) out.push(`part ${p} of ${of}: no single report`);
  for (const r of reports) if (r.exit !== 0) out.push(`part ${r.part}: ended with ${r.exit}`);
  for (const f of files) {
    const of1 = ran.filter((x) => x.file === f);
    if (of1.length !== 1) out.push(`${f}: ${of1.length ? `ran ${of1.length} times` : "no part ran it"}`);
    else if (of1[0].fail) out.push(`${f}: ${of1[0].fail} failed`);
    else if (!of1[0].pass && !MAY_BE_EMPTY.includes(f)) out.push(`${f}: ran no test`);
  }
  for (const x of ran) if (!files.includes(x.file)) out.push(`${x.file}: reported, but not a test file here`);
  return out;
}

/** The reporter: counts each file's tests as node tells them (a suite isn't a test, as in node's own totals). */
export default async function* report(source) {
  const by = {};
  for await (const { type, data } of source) {
    if ((type !== "test:pass" && type !== "test:fail") || !data.file) continue;
    const c = (by[data.file] ??= { pass: 0, fail: 0, skipped: 0 });
    if (type === "test:fail") c.fail++;
    else if (data.skip !== undefined) c.skipped++;
    else if (data.details?.type !== "suite") c.pass++;
  }
  yield JSON.stringify(by);
}

function main([what, ...a]) {
  const root = fileURLToPath(new URL("../", import.meta.url));
  const files = testFiles(root);
  if (what === "run") {
    const [part, of] = a.map(Number), dir = a[2];
    if (!(part >= 1 && part <= of) || !dir) throw new Error("run <part> <of> <report folder>");
    mkdirSync(dir, { recursive: true });
    const mine = partOf(files, part, of), raw = join(dir, `raw-${part}.json`);
    const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", "--test", "--test-concurrency=1",
      "--test-reporter=tap", "--test-reporter-destination=stdout", `--test-reporter=${import.meta.url}`, `--test-reporter-destination=${raw}`, ...mine], { cwd: root, stdio: "inherit" });
    const by = Object.fromEntries(Object.entries(JSON.parse(readFileSync(raw, "utf8") || "{}")).map(([f, c]) => [relative(root, f).split(sep).join("/"), c]));
    writeFileSync(join(dir, `part-${part}.json`), JSON.stringify({ part, of, exit: r.status ?? 1, files: mine.map((file) => ({ file, ...(by[file] ?? { pass: 0, fail: 0, skipped: 0 }) })) }, null, 1));
    return r.status ?? 1;
  }
  if (what === "check") {
    const of = Number(a[0]), dir = a[1];
    const reports = readdirSync(dir).filter((f) => /^part-\d+\.json$/.test(f)).map((f) => JSON.parse(readFileSync(join(dir, f), "utf8")));
    const bad = problems(files, reports, of), all = reports.flatMap((r) => r.files), sum = (k) => all.reduce((n, x) => n + x[k], 0);
    for (const r of reports) console.log(`part ${r.part} of ${r.of}: ${r.files.length} files, ${r.files.reduce((n, x) => n + x.pass, 0)} passed`);
    console.log(`all parts: ${all.length} of ${files.length} test files, ${sum("pass")} passed, ${sum("fail")} failed, ${sum("skipped")} skipped`);
    for (const x of all) if (x.skipped || !x.pass) console.log(`  ${x.file}: ${x.pass} passed, ${x.skipped} skipped`);
    if (bad.length) console.error(`Not every test ran and passed:\n  ${bad.join("\n  ")}`);
    return bad.length || !of ? 1 : 0;
  }
  throw new Error("run or check");
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main(process.argv.slice(2)));
