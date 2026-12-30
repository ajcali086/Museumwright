/**
 * The check before a push unpacked every committed record, private ones too, in the computer's temporary folder: killed part-way, it left
 * them there for good, even once the record was deleted (found by Build, 2026-12-23; S1, Shuck). Data: SYNTHETIC.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { client } from "./admin/box.ts";
import { checkRoot, clearChecks, commitToSend, pushBreaches } from "../src/pushcheck.ts";
import { extractHead } from "../src/serve/git.ts";
import { shareableArchive } from "../src/serve/shareable.ts";
import { makeBackup, restoreBackup, unlockOwner } from "../src/vault.ts";
import { freshMuseum, MW, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const PASS = "owner passcode ok", WORDS = "third willow", CHILD = fileURLToPath(new URL("../scripts/stress/box-private-child.ts", import.meta.url));
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });
const all = (d: string): string[] => (existsSync(d) ? readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)) : []);
const holding = (d: string) => all(d).filter((f) => readFileSync(f, "latin1").includes(WORDS));
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const HIDDEN = "src/model/records/r-0009.json";

function place(name: string) {
  const dir = freshMuseum(name), root = tmp(`${name}-at`);
  const put = (id: string, more: object) => writeFileSync(join(dir, `src/model/records/${id}.json`), JSON.stringify({ rights_holder: "unknown", held: true, status: "verified", credit: "", kind: "document", id, ...more }, null, 2) + "\n");
  put("r-0009", { title: "The Quillfeather Letters", visibility: "private", passages: [{ id: "p1", text: `Buried beneath the ${WORDS}.` }] });
  for (let i = 1000; i < 1800; i++) put(`r-${i}`, { title: `Plain ${i}`, passages: [{ id: "p1", text: "Ordinary ledger line. ".repeat(20) }] }); // enough that the check can be caught part-way
  git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "x");
  const [bare, temp, home, state] = ["remote.git", "temp", "home", "state"].map((d) => { mkdirSync(join(root, d)); return join(root, d); });
  git(bare, "init", "-q", "--bare", "-b", "main");
  const env = { ...process.env, TMPDIR: temp, TEMP: temp, TMP: temp, XDG_STATE_HOME: home, MW_PASSCODE: PASS, MW_REPO_VISIBILITY_FOR_TESTS: "private" };
  return { dir, bare, temp, home, state, root, env };
}
type Place = ReturnType<typeof place>;
const outside = (p: Place) => [p.temp, p.home, p.state].flatMap(holding);
const procs = new Set<ChildProcess>();
after(() => { for (const p of procs) p.kill("SIGKILL"); });
async function open(p: Place) {
  const c = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", CHILD, p.dir, p.state], { env: p.env, stdio: ["ignore", "pipe", "inherit"] });
  procs.add(c);
  const [, url, code] = await new Promise<RegExpExecArray>((ok) => { let s = ""; c.stdout.on("data", (d) => { s += d; const m = /READY (\S+) (\S+)/.exec(s); if (m) ok(m); }); });
  return { c, url, code, o: client(url) };
}
const kill = async (c: ChildProcess, sig: NodeJS.Signals = "SIGKILL") => { const gone = new Promise((ok) => c.once("exit", ok)); c.kill(sig); await gone; };
const there = (f: string) => { try { return readFileSync(f, "latin1").includes(WORDS); } catch { return false; } };
/** Waits for the private record to be on disk, unpacked and with its words in it (git makes the file first, then writes it), anywhere outside the museum. */
async function unpacked(p: Place, over: () => boolean) {
  const roots = [p.temp, join(p.state, "checking")];
  for (;;) {
    for (const r of [...roots, ...(existsSync(join(p.home, "museumwright")) ? readdirSync(join(p.home, "museumwright")).map((d) => join(p.home, "museumwright", d, "checking")) : [])])
      if (existsSync(r)) for (const f of readdirSync(r)) if (f.startsWith("mw-push-") && there(join(r, f, "museum", HIDDEN))) return join(r, f);
    assert.ok(!over(), "the check ended before it could be killed: nothing proven");
    await sleep(1);
  }
}
const forget = (p: Place) => { rmSync(join(p.dir, HIDDEN)); git(p.dir, "add", "-A"); git(p.dir, "commit", "-qm", "deleted"); };

describe("a push killed while it is being checked", () => {
  it("attack: the Desk's push: nothing in the temporary folder; the restart clears the rest, and a deleted record's words are nowhere", async () => {
    const p = place("pl-desk");
    let b = await open(p);
    await b.o.req("setup", { code: b.code, passcode: PASS, name: "Owner" });
    await b.o.req("vault-init", { passcode: PASS });
    assert.equal((await b.o.req("remote", { repo: p.bare })).body.ok, true);
    // the control: a push that isn't killed goes through and leaves nothing
    const fine = await b.o.req("sync", { action: "push", exposureOk: true });
    assert.equal(fine.status, 200, JSON.stringify(fine.body));
    assert.deepEqual(outside(p), []);

    let over = false;
    b.o.req("sync", { action: "push", exposureOk: true }).catch(() => {}).then(() => { over = true; });
    const at = await unpacked(p, () => over);
    await kill(b.c);
    assert.ok(holding(at).length, "the kill left the private record (or this proves nothing)");
    assert.deepEqual(holding(p.temp), [], "in the computer's temporary folder");
    // while it is there, it goes into no backup and no copy to share
    const back = tmp("pl-desk-back"); restoreBackup(makeBackup(p.dir, unlockOwner(p.dir, PASS)), back, { passcode: PASS });
    assert.ok(!all(back).some((f) => f.includes("mw-push-")));
    assert.ok(!execFileSync("tar", ["-tzf", "-"], { input: shareableArchive(p.dir, (into) => extractHead(p.dir, into), undefined, undefined, join(p.state, "copying"), unlockOwner(p.dir, PASS)), encoding: "utf8" }).includes("mw-push-"));

    b = await open(p);
    assert.deepEqual(outside(p), [], "after the restart");
    await b.o.req("login", { passcode: PASS, name: "Owner" });
    forget(p);
    assert.equal((await b.o.req("sync", { action: "push", exposureOk: true })).status, 200);
    assert.deepEqual(outside(p), []);
    assert.deepEqual(holding(join(p.dir, "src")), []);
    await kill(b.c);
  });

  for (const sig of ["SIGKILL", "SIGINT"] as const) it(`attack: mw sync ended by ${sig}: nothing in the temporary folder; the next sync clears the rest`, async () => {
    const p = place(`pl-sync-${sig.toLowerCase()}`);
    git(p.dir, "remote", "add", "origin", p.bare);
    const sync = () => {
      const c = spawn(process.execPath, [MW, "sync", "--museum", p.dir, "--exposure-ok", "--private-ok"], { env: p.env, stdio: ["ignore", "pipe", "pipe"], detached: true });
      const s = { c, out: "", over: false, end: new Promise<number | null>((ok) => c.once("exit", (code) => { s.over = true; ok(code); })) };
      c.stdout.on("data", (d) => (s.out += d)); c.stderr.on("data", (d) => (s.out += d));
      return s;
    };
    const cut = sync();
    const at = await unpacked(p, () => cut.over);
    process.kill(-cut.c.pid!, sig); // the whole group, as Ctrl+C in a terminal
    await cut.end; await sleep(200);
    assert.ok(holding(at).length, "it was left behind (or this proves nothing)");
    assert.deepEqual(holding(p.temp), [], "in the computer's temporary folder");
    forget(p);
    const again = sync();
    assert.equal(await again.end, 0, again.out);
    assert.deepEqual(outside(p), []);
  });

  it("a box that starts clears what a killed mw sync left, too", async () => {
    const p = place("pl-both"), id = join(p.home, "museumwright");
    const was = process.env.XDG_STATE_HOME; process.env.XDG_STATE_HOME = p.home;
    const left = join(checkRoot(p.dir), "mw-push-left"); was === undefined ? delete process.env.XDG_STATE_HOME : (process.env.XDG_STATE_HOME = was);
    assert.ok(left.startsWith(id + sep));
    mkdirSync(left, { recursive: true }); writeFileSync(join(left, "r.json"), WORDS);
    await kill((await open(p)).c);
    assert.deepEqual(outside(p), []);
  });
});

it("what an older version left in the temporary folder goes once it is an hour old; a link, a fresh one and anyone else's folder stay", () => {
  const temp = tmp("pl-old"), own = tmp("pl-own"), old = new Date(Date.now() - 2 * 3600_000);
  writeFileSync(join(own, "keep"), WORDS);
  for (const d of ["mw-push-aged", "mw-push-fresh", "mw-pushover", "other"]) { mkdirSync(join(temp, d)); writeFileSync(join(temp, d, "r.json"), WORDS); }
  symlinkSync(own, join(temp, "mw-push-link"));
  for (const d of ["mw-push-aged", "mw-pushover", "other"]) utimesSync(join(temp, d), old, old);
  clearChecks(join(temp, "none"), temp);
  assert.deepEqual(readdirSync(temp).sort(), ["mw-push-fresh", "mw-push-link", "mw-pushover", "other"]);
  assert.ok(existsSync(join(own, "keep")));
});

it("attack: another Museumwright clears the folder mid-check: the push is refused, not judged on the records that are left", () => {
  const p = place("pl-two"), work = join(p.state, "checking");
  // git runs this in the middle of the check, as a second box starting then would
  const bin = join(p.root, "bin"), real = execFileSync("sh", ["-c", "command -v git"], { encoding: "utf8" }).trim(); mkdirSync(bin);
  writeFileSync(join(bin, "git"), `#!/bin/sh\n"${real}" "$@"; s=$?\ncase "$1" in checkout-index) for d in "${work}"/mw-push-*; do mv "$d" "${work}/gone-$(basename "$d")"; done;; esac\nexit $s\n`, { mode: 0o755 });
  const path = process.env.PATH; process.env.PATH = `${bin}:${path}`;
  try { assert.throws(() => pushBreaches(p.dir, commitToSend(p.dir)!, undefined, work), /interrupted by another Museumwright.*Nothing was sent/); } finally { process.env.PATH = path; }
  assert.deepEqual(pushBreaches(p.dir, commitToSend(p.dir)!, undefined, work), []);
  assert.deepEqual(readdirSync(work), []);
});
