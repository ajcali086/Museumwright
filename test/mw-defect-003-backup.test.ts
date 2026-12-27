/**
 * MW-DEFECT-003: a museum with 384 MiB or more of private files could not be backed up (both buttons failed with the engine's own
 * "Cannot create a string longer than 0x1fffffe8 characters"), nothing showed progress, and the box stalled while it sealed.
 * Andrew, 2026-12-21: fix it, proven on synthetic data only.
 *
 * The third backup format seals 1 MiB pieces written as bytes. These tests hold it to:
 *   - both buttons succeed above 384 MiB (400 MiB of SYNTHETIC random files), and the backups restore byte for byte through `mw restore`;
 *   - the box keeps answering while it seals, and says how far it has got;
 *   - a failure says so in plain words (never the engine's message), saves nothing, leaves an earlier backup alone, and the
 *     last-backup date moves only on success;
 *   - the attacks on a piece-by-piece file (cut short, added to, a piece moved, swapped, marked last early, changed, a wrap from another
 *     backup, a name that climbs out) are each refused, and the folder restored into is left as it was.
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { createVault, makeBackup, makeBackupV2, open, restoreBackup, VaultError, writeBackup } from "../src/vault.ts";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, MW, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
process.env.MW_QUIET = "1";
const PASS = "correct horse battery";
const MiB = 1024 * 1024;
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const RAW = /0x1fffffe8|Cannot create a string|ENOENT|ENOTDIR|EACCES|ENOSPC|errno|at .*\.ts:\d+/;

/** A folder restored into must be left as it was by a refusal: no private/, no staging folder. */
const untouched = (into: string) => {
  assert.equal(existsSync(join(into, "private")), false, "a private/ was left behind");
  assert.deepEqual(readdirSync(into).filter((f) => f.startsWith(".private.restoring")), [], "a staging folder was left behind");
};

/** The third format, read apart: prefix (everything before the first piece) and the pieces, as the file lays them out. */
const pieces = (file: Buffer) => {
  let at = 10;
  at += 4 + file.readUInt32BE(at);
  const hn = file.readUInt32BE(at);
  const head = JSON.parse(file.subarray(at + 4, at + 4 + hn).toString()) as { id: string; wrap: any; chunk: number };
  at += 4 + hn;
  const prefix = file.subarray(0, at);
  const list: Buffer[] = [];
  while (at < file.length) {
    const len = file.readUInt32BE(at + 1);
    list.push(file.subarray(at, at + 5 + 12 + 16 + len));
    at += 5 + 12 + 16 + len;
  }
  return { prefix, head, list };
};

describe("MW-DEFECT-003 the third backup format", () => {
  const made = (bytes = 2.5 * MiB) => {
    const dir = tmp("d3-src");
    const v = createVault(dir, PASS);
    mkdirSync(join(dir, "private/media"), { recursive: true });
    writeFileSync(join(dir, "private/media/r-0001.jpg"), randomBytes(bytes));
    writeFileSync(join(dir, "private/media/r-0002.jpg"), "SMALL-PHOTO");
    return { dir, ...v };
  };

  it("is MWBACKUP3, in 1 MiB pieces, and opens with the passcode or the recovery code, from bytes or from a path", () => {
    const { dir, key, recovery } = made();
    const file = makeBackup(dir, key);
    assert.equal(file.subarray(0, 10).toString(), "MWBACKUP3\n");
    const { head, list } = pieces(file);
    assert.equal(head.chunk, MiB);
    assert.equal(list.length, 3, "2.5 MiB of photographs and the frame make three pieces");
    assert.deepEqual(list.map((p) => p[0]), [0, 0, 1], "only the last piece is marked last");
    const want = readFileSync(join(dir, "private/media/r-0001.jpg"));
    const one = tmp("d3-a");
    restoreBackup(file, one, { passcode: PASS });
    assert.ok(readFileSync(join(one, "private/media/r-0001.jpg")).equals(want));
    const path = join(tmp("d3-file"), "b.mwbackup");
    writeFileSync(path, file);
    const two = tmp("d3-b");
    assert.equal(restoreBackup(path, two, { recovery }).files, 2);
    assert.ok(readFileSync(join(two, "private/media/r-0001.jpg")).equals(want));
    assert.equal(readFileSync(join(two, "private/media/r-0002.jpg"), "utf8"), "SMALL-PHOTO");
    const three = tmp("d3-c");
    assert.throws(() => restoreBackup(path, three, { passcode: "not the passcode" }), VaultError);
    untouched(three);
  });

  it("keeps the rolling key: two backups share no id, no wrap and no ciphertext", () => {
    const { dir, key } = made(10);
    const [a, b] = [pieces(makeBackup(dir, key)), pieces(makeBackup(dir, key))];
    assert.notEqual(a.head.id, b.head.id);
    assert.notDeepEqual(a.head.wrap, b.head.wrap);
    assert.notEqual(sha(a.list[0]), sha(b.list[0]));
  });

  it("names its format's version: one from a newer Museumwright is refused in plain words, and the folder left as it was", () => {
    const { dir, key } = made(10);
    const file = Buffer.from(makeBackup(dir, key));
    file.write("MWBACKUP4\n", 0);
    const into = tmp("d3-newer");
    assert.throws(() => restoreBackup(file, into, { passcode: PASS }), /made by a newer version of Museumwright\. Update Museumwright/);
    untouched(into);
  });

  it("a backup in the second format (MWBACKUP2) still opens", () => {
    const { dir, key } = made(10);
    const into = tmp("d3-v2");
    restoreBackup(makeBackupV2(dir, key), into, { passcode: PASS });
    assert.equal(readFileSync(join(into, "private/media/r-0002.jpg"), "utf8"), "SMALL-PHOTO");
  });

  describe("attacks on a backup made a piece at a time: each refused, the folder left as it was", () => {
    const { dir, key } = made();
    const file = makeBackup(dir, key);
    const { prefix, head, list } = pieces(file);
    const refused = (label: string, bad: Buffer) => {
      const into = tmp("d3-attack");
      assert.throws(() => restoreBackup(bad, into, { passcode: PASS }), VaultError, label);
      untouched(into);
      const path = join(tmp("d3-attack-file"), "bad.mwbackup");
      writeFileSync(path, bad);
      const into2 = tmp("d3-attack-2");
      assert.throws(() => restoreBackup(path, into2, { passcode: PASS }), VaultError, `${label} (from a path)`);
      untouched(into2);
    };
    it("attack: the last piece cut off (a backup cut short)", () => refused("cut", Buffer.concat([prefix, ...list.slice(0, -1)])));
    it("attack: cut in the middle of a piece", () => refused("mid", file.subarray(0, file.length - 100)));
    it("attack: bytes added after the last piece", () => refused("added", Buffer.concat([file, Buffer.from([0])])));
    it("attack: a whole extra piece added after the last", () => refused("extra piece", Buffer.concat([file, list[0]])));
    it("attack: two pieces swapped", () => refused("swapped", Buffer.concat([prefix, list[1], list[0], list[2]])));
    it("attack: the last piece dropped and an earlier one marked last", () => {
      const early = Buffer.from(list[1]);
      early[0] = 1;
      refused("marked last early", Buffer.concat([prefix, list[0], early]));
    });
    it("attack: one byte of a piece changed", () => {
      const bad = Buffer.from(file);
      bad[prefix.length + 40] ^= 1;
      refused("changed", bad);
    });
    it("attack: a piece from another backup of the same museum", () => {
      const other = pieces(makeBackup(dir, key));
      refused("foreign piece", Buffer.concat([prefix, other.list[0], list[1], list[2]]));
    });
    it("attack: the wrap from another backup put in this one's head", () => {
      const other = pieces(makeBackup(dir, key));
      const n = file.readUInt32BE(10);
      const h = Buffer.from(JSON.stringify({ ...head, wrap: other.head.wrap }));
      const hl = Buffer.alloc(4);
      hl.writeUInt32BE(h.length, 0);
      refused("foreign wrap", Buffer.concat([file.subarray(0, 14 + n), hl, h, ...list]));
    });
    it("attack: a name that climbs out of private/, sealed properly with the backup's own key", () => {
      // Someone with the passcode can open the backup's own key and seal anything; the names inside are still held to private/.
      const dataKey = open(key, `mw-backup-key|${head.id}`, head.wrap);
      const rel = "private/media/../../escaped.txt";
      const frame = Buffer.alloc(12 + rel.length);
      frame.writeUInt32BE(rel.length, 0);
      frame.write(rel, 4);
      frame.writeBigUInt64BE(1n, 4 + rel.length);
      const plain = Buffer.concat([frame, Buffer.from("x")]);
      const iv = randomBytes(12);
      const c = createCipheriv("aes-256-gcm", dataKey, iv);
      c.setAAD(Buffer.from(`mw-backup3|${head.id}|0|1`));
      const ct = Buffer.concat([c.update(plain), c.final()]);
      const ph = Buffer.alloc(5);
      ph.writeUInt8(1, 0);
      ph.writeUInt32BE(ct.length, 1);
      const parent = tmp("d3-climb");
      const into = join(parent, "museum");
      mkdirSync(into);
      assert.throws(() => restoreBackup(Buffer.concat([prefix, ph, iv, c.getAuthTag(), ct]), into, { passcode: PASS }), /names a file it should not/);
      untouched(into);
      assert.equal(existsSync(join(parent, "escaped.txt")), false);
    });
  });

  describe("writing a backup to a file", () => {
    it("never writes over an earlier backup", async () => {
      const { dir, key } = made(10);
      const earlier = join(tmp("d3-earlier"), "b.mwbackup");
      writeFileSync(earlier, "THE EARLIER BACKUP");
      await assert.rejects(writeBackup(dir, key, earlier), VaultError);
      assert.equal(readFileSync(earlier, "utf8"), "THE EARLIER BACKUP");
      assert.deepEqual(readdirSync(join(earlier, "..")), ["b.mwbackup"], "no partial file left beside it");
    });
    it("a failure is told in plain words and leaves no partial file", async () => {
      const { dir, key } = made(10);
      const err = await writeBackup(dir, key, join(tmp("d3-gone"), "no-such-folder", "b.mwbackup")).catch((e) => e);
      assert.ok(err instanceof VaultError);
      assert.match(err.message, /The backup didn't finish\. .* Nothing was saved, and any earlier backup is untouched\./);
      assert.doesNotMatch(err.message, RAW);
    });
  });
});

describe("MW-DEFECT-003 both backup buttons above 384 MiB (SYNTHETIC: 400 MiB of random files)", () => {
  let b: Box;
  let c: ReturnType<typeof client>;
  let backups: string;
  const want: Record<string, string> = {};
  before(async () => {
    const root = tmp("d3-big");
    backups = join(root, "Backups");
    const dir = freshMuseum("d3-big");
    const hooks = {
      version: "9.9.9", build: "abc123", dataDir: dir, logFile: join(root, "log"), boxName: "box.local", setBoxName() {}, port: () => 0, phone: () => false,
      addresses: () => [], ocr: () => false, git: () => true, warnings: () => [], update: () => null, stop() {}, setPhone: async () => undefined,
      backupsDir: backups, startAtLogin: () => false, setStartAtLogin() {},
    };
    b = await box(dir, tmp("d3-big-state"), { app: hooks as never });
    c = client(b.url);
    assert.equal((await c.req("setup", { code: b.setupCode, passcode: PASS, name: "Owner" })).status, 200);
    assert.equal((await c.req("vault-init", { passcode: PASS })).status, 200);
    mkdirSync(join(dir, "private/media"), { recursive: true });
    for (let i = 0; i < 40; i++) {
      const bytes = randomBytes(10 * MiB);
      writeFileSync(join(dir, `private/media/synthetic-${i}.bin`), bytes);
      want[`synthetic-${i}.bin`] = sha(bytes);
    }
  });
  after(() => b?.server.close());

  const lastBackup = async () => (await c.req("state")).body.vault?.lastBackup ?? null;
  const sameFiles = (into: string) => {
    for (const [f, h] of Object.entries(want)) assert.equal(sha(readFileSync(join(into, "private/media", f))), h, `${f} came back changed`);
  };
  /** One request's time to answer, in ms. */
  const timed = (path: string) => new Promise<number>((ok) => {
    const t = performance.now();
    const u = new URL(b.url);
    const r = request({ host: "127.0.0.1", port: u.port, path, agent: false }, (res) => { res.resume(); res.on("end", () => ok(performance.now() - t)); });
    r.on("error", () => ok(Infinity));
    r.end();
  });

  it("the Desk's download succeeds, the box keeps answering and shows progress, and mw restore brings every file back", async () => {
    const before = await lastBackup();
    let going = true;
    const waits: number[] = [];
    let sawProgress = false;
    const watch = (async () => {
      while (going) {
        waits.push(await timed("/viewer.css"));
        const p = (await c.req("backup-progress")).body;
        if (p.working && p.done > 0 && p.total >= 400 * MiB) sawProgress = true;
        await new Promise((r) => setTimeout(r, 50));
      }
    })();
    const t = performance.now();
    const r = await c.req("backup");
    const took = performance.now() - t;
    going = false;
    await watch;
    assert.equal(r.status, 200, JSON.stringify(r.body).slice(0, 300));
    const file = Buffer.from(r.body as ArrayBuffer);
    assert.equal(file.subarray(0, 10).toString(), "MWBACKUP3\n");
    assert.ok(file.length > 400 * MiB);
    const worst = Math.max(...waits);
    console.log(`# SYNTHETIC 400 MiB, Desk download: ${Math.round(took)} ms; ${waits.length} requests while it sealed, slowest answer ${Math.round(worst)} ms`);
    assert.ok(waits.length >= 3, "the box was asked while it sealed");
    assert.ok(worst < 1500, `the box stalled ${Math.round(worst)} ms while sealing`);
    assert.ok(sawProgress, "how far it had got was shown while it sealed");
    // The date is noted once the last byte has gone out (the backup date gap fix), a moment after the client has it all.
    for (let i = 0; i < 20 && (await lastBackup()) === before; i++) await new Promise((r) => setTimeout(r, 100));
    assert.notEqual(await lastBackup(), before, "the last-backup date moved on success");
    const path = join(tmp("d3-dl"), "desk.mwbackup");
    writeFileSync(path, file);
    const into = join(tmp("d3-restore-desk"), "museum");
    const out = spawnSync(process.execPath, [MW, "restore", path, "--into", into], { env: { ...process.env, MW_PASSCODE: PASS }, encoding: "utf8" });
    assert.equal(out.status, 0, out.stderr);
    sameFiles(into);
  });

  it("the packaged app's button saves it to the backups folder, and it restores byte for byte", async () => {
    const r = await c.req("app-backup", {});
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    assert.ok(statSync(r.body.file).size > 400 * MiB);
    assert.deepEqual(readdirSync(backups).filter((f) => f.includes(".partial-")), [], "no partial file left");
    const into = tmp("d3-restore-app");
    restoreBackup(r.body.file, into, { passcode: PASS });
    sameFiles(into);
    const again = await c.req("app-backup", {});
    assert.equal(again.body.ok, true);
    assert.notEqual(again.body.file, r.body.file, "a second backup gets its own name");
    assert.ok(existsSync(r.body.file), "the earlier backup is still there");
  });

  it("a failure on either button is told in plain words, saves nothing, and leaves the last-backup date alone", async () => {
    const before = await lastBackup();
    const was = process.env.TMPDIR;
    process.env.TMPDIR = join(b.dir, "no-such-temporary-folder");
    let r;
    try {
      r = await c.req("backup");
    } finally {
      if (was === undefined) delete process.env.TMPDIR;
      else process.env.TMPDIR = was;
    }
    assert.equal(r.status, 500);
    assert.match(r.body.refusal, /The backup didn't finish\..*Nothing was saved, and any earlier backup is untouched\./);
    assert.doesNotMatch(r.body.refusal, RAW);
    const earlier = readdirSync(backups).sort();
    const sizes = earlier.map((f) => statSync(join(backups, f)).size);
    // The backups folder replaced by a file: the app's button can't write there.
    const moved = `${backups}.away`;
    spawnSync("mv", [backups, moved]);
    writeFileSync(backups, "not a folder");
    let a;
    try {
      a = await c.req("app-backup", {});
    } finally {
      spawnSync("rm", ["-f", backups]);
      spawnSync("mv", [moved, backups]);
    }
    assert.equal(a.body.ok, false);
    assert.match(a.body.refusal, /The backup didn't finish\. The folder for backups can't be written to\./);
    assert.doesNotMatch(a.body.refusal, RAW);
    assert.deepEqual(readdirSync(backups).sort(), earlier, "the earlier backups are all still there");
    assert.deepEqual(earlier.map((f) => statSync(join(backups, f)).size), sizes, "and unchanged");
    assert.equal(await lastBackup(), before, "the last-backup date did not move on failure");
  });
});
