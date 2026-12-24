/**
 * Two ways private words left through the shareable copy (found by the Gate 1 harness, 2026-12-23; both S1, Shuck):
 *  - the keyword library, src/data/lexicon.json, went out as it was, with values typed on private items;
 *  - a box killed while making a copy left every private record, unsealed, in the computer's temporary folder, and no restart cleared it.
 * Data: SYNTHETIC.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { gunzipSync } from "node:zlib";
import { fileURLToPath, pathToFileURL } from "node:url";
import { emptyLibrary, learn, libraryBody } from "../src/lexicon.ts";
import { extractHead } from "../src/serve/git.ts";
import { createMuseumServer } from "../src/serve/server.ts";
import { shareableArchive } from "../src/serve/shareable.ts";
import { clearUnfinished } from "../src/unfinished.ts";
import { freshMuseum, tmp } from "./helpers.ts";

const VALUE = "Zebulon Quillfeather";
const v = { rights_holder: "unknown", held: true, status: "verified", credit: "", kind: "document" };
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });
function museum(name: string, hidden = true) {
  const dir = freshMuseum(name);
  const put = (f: string, d: unknown) => writeFileSync(join(dir, f), typeof d === "string" ? d : JSON.stringify(d, null, 2) + "\n");
  put("src/model/records/r-0001.json", { ...v, id: "r-0001", title: "Mill ledger" });
  if (hidden) put("src/model/records/r-0009.json", { ...v, id: "r-0009", title: "A card", visibility: "private", fields: { player: { value: VALUE } } });
  const lib = emptyLibrary();
  learn(lib, { type: "kept", field: "player", value: VALUE });
  learn(lib, { type: "corrected", field: "player", from: "Zebulon Quilfeather", to: VALUE });
  learn(lib, { type: "word-dismissed", word: "Quillfeather" });
  mkdirSync(join(dir, "src/data"), { recursive: true });
  put("src/data/lexicon.json", libraryBody(lib));
  git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "x");
  return dir;
}
const names = (tgz: Buffer) => execFileSync("tar", ["-tzf", "-"], { input: tgz, encoding: "utf8" });
const words = (dir: string): string[] => existsSync(dir) ? readdirSync(dir, { recursive: true, encoding: "utf8" }).filter((f) => statSync(join(dir, f)).isFile() && /quillfeather/i.test(readFileSync(join(dir, f), "utf8"))) : [];
const open = (dir: string, state: string) => { const s = createMuseumServer({ museum: dir, state, quiet: true }); s.server.close(); };

describe("the shareable copy carries no keyword library", () => {
  it("attack: a value typed on a private item is nowhere in the copy, and the copy is still a museum", () => {
    const dir = museum("sp-lex");
    const tgz = shareableArchive(dir, (into) => extractHead(dir, into));
    assert.ok(!/quillfeather/i.test(gunzipSync(tgz).toString("latin1")));
    assert.ok(!names(tgz).includes("lexicon"));
    assert.ok(names(tgz).includes("src/model/records/r-0001.json") && names(tgz).includes("meta/sequences.json"));
    assert.ok(/Quillfeather/.test(readFileSync(join(dir, "src/data/lexicon.json"), "utf8")), "the owner's own library is untouched");
  });
  it("nor when nothing is private: its absence would otherwise say whether something is", () => {
    const dir = museum("sp-lex-open", false);
    assert.ok(!names(shareableArchive(dir, (into) => extractHead(dir, into))).includes("lexicon"));
  });
});

describe("a copy the box was killed in the middle of", () => {
  it("attack: killed once everything is unpacked: nothing is in the computer's temporary folder, and the next start clears the rest", () => {
    const dir = museum("sp-kill"), state = tmp("sp-kill-state"), temp = tmp("sp-kill-temp");
    const code = `const { shareableArchive } = await import(${JSON.stringify(pathToFileURL(fileURLToPath(new URL("../src/serve/shareable.ts", import.meta.url))).href)});
      const { extractHead } = await import(${JSON.stringify(pathToFileURL(fileURLToPath(new URL("../src/serve/git.ts", import.meta.url))).href)});
      shareableArchive(${JSON.stringify(dir)}, (into) => { extractHead(${JSON.stringify(dir)}, into); process.kill(process.pid, "SIGKILL"); Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 5000); }, undefined, undefined, ${JSON.stringify(join(state, "copying"))});`;
    spawnSync(process.execPath, ["--experimental-strip-types", "--input-type=module", "-e", code], { env: { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp } });
    assert.ok(words(join(state, "copying")).length > 0, "the kill left the private record (or this proves nothing)");
    assert.deepEqual(words(temp), []);
    open(dir, state);
    assert.deepEqual(readdirSync(join(state, "copying")), []);
  });
  it("the box itself unpacks in its own folder, and a new copy clears what an earlier one left", () => {
    const dir = museum("sp-next"), work = join(tmp("sp-next-state"), "copying");
    mkdirSync(join(work, "mw-share-old/src"), { recursive: true }); writeFileSync(join(work, "mw-share-old/src/x.json"), VALUE);
    mkdirSync(join(work, "gone-mw-share-older"));
    let seen = "";
    shareableArchive(dir, (into) => { seen = into; return extractHead(dir, into); }, undefined, undefined, work);
    assert.ok(seen.startsWith(work));
    assert.deepEqual(readdirSync(work), []);
    const src = readFileSync(new URL("../src/serve/server.ts", import.meta.url), "utf8");
    assert.match(src, /shareableArchive\(dir, .*copyRoot\)/);
  });
  it("an older version's leftover in the temporary folder goes; a fresh one, a link and other files stay", () => {
    const temp = tmp("sp-temp"), own = tmp("sp-own");
    writeFileSync(join(own, "mine.txt"), "mine");
    for (const d of ["mw-share-aged", "mw-share-fresh", "other-aged"]) { mkdirSync(join(temp, d)); writeFileSync(join(temp, d, "r.json"), VALUE); }
    symlinkSync(own, join(temp, "mw-share-link"));
    const old = new Date(Date.now() - 2 * 3600_000);
    for (const d of ["mw-share-aged", "other-aged"]) utimesSync(join(temp, d), old, old);
    clearUnfinished(join(temp, "none"), temp);
    assert.deepEqual(readdirSync(temp).sort(), ["mw-share-fresh", "mw-share-link", "other-aged"]);
    assert.ok(existsSync(join(own, "mine.txt")));
  });
  it("attack: the folder is cleared by a second box in the middle of a copy: no copy, rather than one judged with records missing", () => {
    const dir = museum("sp-two"), work = join(tmp("sp-two-state"), "copying");
    assert.throws(() => shareableArchive(dir, (into) => { extractHead(dir, into); clearUnfinished(work, mkdtempSync(join(tmpdir(), "sp-none-"))); }, undefined, undefined, work));
  });
});
