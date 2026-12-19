/**
 * The backup/restore boundary (security audit, 2026-12-19): restore can't write outside the folder it was given,
 * through a link or a crafted name; it is all-or-nothing and a retry works; backup never follows a link out of private/.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { audit, auditAnchor, createVault, makeBackup, readAudit, restoreBackup, seal, verifyAnchor, VaultError } from "../src/vault.ts";
import { tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const PASS = "correct horse battery";
const good = () => {
  const dir = tmp("bb-src");
  const v = createVault(dir, PASS);
  mkdirSync(join(dir, "private/media"), { recursive: true });
  writeFileSync(join(dir, "private/media/r-0001.jpg"), "PHOTO");
  return { dir, ...v, file: makeBackup(dir, v.key) };
};
/** A backup with names of the attacker's choosing, sealed with the real key (what someone holding the passcode could make). */
function forge(src: { dir: string; key: Buffer }, entries: [string, string][]) {
  const parts: Buffer[] = [];
  for (const [rel, body] of entries) {
    const head = Buffer.alloc(12 + Buffer.byteLength(rel));
    head.writeUInt32BE(Buffer.byteLength(rel), 0);
    head.write(rel, 4);
    head.writeBigUInt64BE(BigInt(body.length), 4 + Buffer.byteLength(rel));
    parts.push(head, Buffer.from(body));
  }
  const vault = readFileSync(join(src.dir, "private/vault.json"));
  const v = Buffer.alloc(4);
  v.writeUInt32BE(vault.length, 0);
  return Buffer.concat([Buffer.from("MWBACKUP1\n"), v, vault, Buffer.from(JSON.stringify(seal(src.key, "mw-backup", Buffer.concat(parts))))]);
}
const leftovers = (d: string) => readdirSync(d).filter((f) => f.startsWith(".private.restoring"));

describe("restore stays inside the folder it was given", () => {
  for (const [what, rel] of [["a parent folder", "private/../../escaped.txt"], ["an absolute path", "/tmp/escaped.txt"], ["a backslash", "private\\..\\x"], ["a dot segment", "private/./media/a"], ["an empty segment", "private//media/a"], ["a drive letter", "C:/x"], ["a name outside the parts", "src/model/x.json"]] as const) {
    it(`refuses a backup naming ${what}, and writes nothing`, () => {
      const src = good();
      const into = tmp("bb-into");
      assert.throws(() => restoreBackup(forge(src, [[rel, "x"]]), into, { passcode: PASS }), VaultError);
      assert.deepEqual(readdirSync(into), []);
      assert.ok(!existsSync(join(into, "..", "escaped.txt")));
    });
  }
  it("refuses a name twice (one could overwrite the other)", () => {
    const src = good();
    const into = tmp("bb-into");
    assert.throws(() => restoreBackup(forge(src, [["private/media/a", "1"], ["private/media/a", "2"]]), into, { passcode: PASS }), VaultError);
    assert.deepEqual(readdirSync(into), []);
  });

  it("does not follow a link planted as private/: the files are not written to where it points", () => {
    const src = good();
    const into = tmp("bb-into");
    const elsewhere = tmp("bb-elsewhere");
    symlinkSync(elsewhere, join(into, "private"));
    assert.throws(() => restoreBackup(src.file, into, { passcode: PASS }), VaultError);
    assert.deepEqual(readdirSync(elsewhere), [], "nothing reached the folder the link points at");
  });
  it("does not restore into a folder that is itself a link", () => {
    const src = good();
    const real = tmp("bb-real");
    const link = join(tmp("bb-links"), "museum");
    symlinkSync(real, link);
    assert.throws(() => restoreBackup(src.file, link, { passcode: PASS }), VaultError);
    assert.deepEqual(readdirSync(real), []);
  });
  it("won't merge into a private/ that already holds something", () => {
    const src = good();
    const into = tmp("bb-into");
    mkdirSync(join(into, "private"));
    writeFileSync(join(into, "private/keep.txt"), "mine");
    assert.throws(() => restoreBackup(src.file, into, { passcode: PASS }), /empty folder/);
    assert.equal(readFileSync(join(into, "private/keep.txt"), "utf8"), "mine");
  });
});

describe("restore is all or nothing, and can be tried again", () => {
  it("a failure part-way leaves the folder as it was (no vault alone, no staging left), and the retry then works", () => {
    const src = good();
    const into = tmp("bb-into");
    // Injected failure: the second name needs a folder where the first made a file.
    const broken = forge(src, [["private/media/a", "file"], ["private/media/a/b", "x"]]);
    assert.throws(() => restoreBackup(broken, into, { passcode: PASS }), VaultError);
    assert.ok(!existsSync(join(into, "private")), "no private/ left behind, so no vault stranded without its data");
    assert.deepEqual(leftovers(into), [], "the staging folder is gone");
    const done = restoreBackup(src.file, into, { passcode: PASS });
    assert.equal(done.files, 1);
    assert.equal(readFileSync(join(into, "private/media/r-0001.jpg"), "utf8"), "PHOTO");
    assert.deepEqual(leftovers(into), []);
  });
  it("a truncated or lying length is refused before anything is written", () => {
    const src = good();
    const into = tmp("bb-into");
    const lie = forge(src, [["private/media/a", "abc"]]);
    // Claim the body is longer than it is: re-forge with a size field edited inside the sealed payload isn't possible without the key, so forge it with the key.
    const rel = "private/media/a";
    const head = Buffer.alloc(12 + rel.length);
    head.writeUInt32BE(rel.length, 0);
    head.write(rel, 4);
    head.writeBigUInt64BE(1000n, 4 + rel.length);
    const vault = readFileSync(join(src.dir, "private/vault.json"));
    const v = Buffer.alloc(4);
    v.writeUInt32BE(vault.length, 0);
    const bad = Buffer.concat([Buffer.from("MWBACKUP1\n"), v, vault, Buffer.from(JSON.stringify(seal(src.key, "mw-backup", Buffer.concat([head, Buffer.from("abc")]))))]);
    assert.ok(lie.length > 0);
    assert.throws(() => restoreBackup(bad, into, { passcode: PASS }), /cut short/);
    assert.deepEqual(readdirSync(into), []);
  });
});

describe("backup doesn't follow a link out of private/", () => {
  it("refuses, and says which, when something under private/ is a link to a file elsewhere", () => {
    const src = good();
    const secret = join(tmp("bb-secret"), "outside.txt");
    writeFileSync(secret, "NOT-PART-OF-THE-MUSEUM");
    symlinkSync(secret, join(src.dir, "private/media/leak.txt"));
    assert.throws(() => makeBackup(src.dir, src.key), /leak\.txt is a link/);
  });
  it("refuses a linked folder too, so a directory outside can't be swept in", () => {
    const src = good();
    const outside = tmp("bb-outside");
    writeFileSync(join(outside, "x.txt"), "OUTSIDE");
    symlinkSync(outside, join(src.dir, "private/faces"));
    assert.throws(() => makeBackup(src.dir, src.key), /faces is a link/);
  });
});

describe("the audit log against an anchor kept elsewhere", () => {
  const withLog = () => {
    const src = good();
    for (const a of ["one", "two", "three"]) audit(src.dir, { who: "A", tier: "owner", action: a });
    return src;
  };
  it("agrees when nothing was cut, and counts what was added since", () => {
    const src = withLog();
    const anchor = auditAnchor(src.dir, src.key);
    audit(src.dir, { who: "A", tier: "owner", action: "four" });
    const r = verifyAnchor(src.dir, anchor, src.key);
    assert.equal(r.ok, true);
    assert.match(r.why, /1 line since/);
  });
  it("catches the end of the log being cut off (the chain alone would still look intact)", () => {
    const src = withLog();
    const anchor = auditAnchor(src.dir, src.key);
    const f = join(src.dir, "private/audit.log");
    writeFileSync(f, readFileSync(f, "utf8").split("\n").filter(Boolean).slice(0, 2).join("\n") + "\n");
    assert.equal(readAudit(src.dir).intact, true, "the shortened log is still self-consistent");
    const r = verifyAnchor(src.dir, anchor, src.key);
    assert.equal(r.ok, false);
    assert.match(r.why, /cut off/);
  });
  it("catches a log rewritten from before the anchor, rebuilt to look consistent", () => {
    const src = withLog();
    const anchor = auditAnchor(src.dir, src.key);
    const f = join(src.dir, "private/audit.log");
    const first = readFileSync(f, "utf8").split("\n")[0];
    writeFileSync(f, first + "\n");
    audit(src.dir, { who: "Mallory", tier: "owner", action: "something-else" });
    audit(src.dir, { who: "Mallory", tier: "owner", action: "again" });
    audit(src.dir, { who: "Mallory", tier: "owner", action: "more" });
    assert.equal(readAudit(src.dir).intact, true);
    assert.equal(verifyAnchor(src.dir, anchor, src.key).ok, false);
  });
  it("catches an anchor that was edited to match", () => {
    const src = withLog();
    const anchor = auditAnchor(src.dir, src.key);
    const forged = { ...anchor, count: 2, hash: readAudit(src.dir).entries[1].hash };
    assert.equal(verifyAnchor(src.dir, forged, src.key).ok, false);
  });
});
