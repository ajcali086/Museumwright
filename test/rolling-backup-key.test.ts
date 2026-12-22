/**
 * A rolling key: each backup is sealed under a key made for it alone, so one backup's key opens that backup and nothing else.
 * The layout checks here are of the second format (MWBACKUP2), which still opens; the third format's are in test/mw-defect-003-backup.test.ts.
 */
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { createVault, makeBackup, makeBackupV1, makeBackupV2, open, restoreBackup, VaultError } from "../src/vault.ts";
import { tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const PASS = "correct horse battery";
const made = () => {
  const dir = tmp("rk-src");
  const v = createVault(dir, PASS);
  mkdirSync(join(dir, "private/media"), { recursive: true });
  writeFileSync(join(dir, "private/media/r-0001.jpg"), "PHOTOBYTES-12345");
  return { dir, ...v };
};
const parse = (file: Buffer) => {
  const n = file.readUInt32BE(10);
  return JSON.parse(file.subarray(14 + n).toString("utf8")) as { id: string; wrap: any; data: any };
};

describe("a rolling backup key", () => {
  it("two backups of the same things share no key, no id and no ciphertext", () => {
    const { dir, key } = made();
    const a = makeBackupV2(dir, key);
    const b = makeBackupV2(dir, key);
    assert.equal(a.subarray(0, 10).toString(), "MWBACKUP2\n");
    const [pa, pb] = [parse(a), parse(b)];
    assert.notEqual(pa.id, pb.id);
    assert.notDeepEqual(pa.wrap, pb.wrap);
    assert.notEqual(pa.data.ct ?? JSON.stringify(pa.data), pb.data.ct ?? JSON.stringify(pb.data));
  });

  it("each opens with the passcode or the recovery code, and brings the same things back", () => {
    const { dir, key, recovery } = made();
    const file = makeBackup(dir, key);
    const one = tmp("rk-a");
    restoreBackup(file, one, { passcode: PASS });
    assert.equal(readFileSync(join(one, "private/media/r-0001.jpg"), "utf8"), "PHOTOBYTES-12345");
    const two = tmp("rk-b");
    restoreBackup(file, two, { recovery });
    assert.equal(readFileSync(join(two, "private/media/r-0001.jpg"), "utf8"), "PHOTOBYTES-12345");
    assert.throws(() => restoreBackup(file, tmp("rk-c"), { passcode: "not the passcode" }), VaultError);
  });

  it("one backup's own key opens that backup and not another's", () => {
    const { dir, key } = made();
    const a = makeBackupV2(dir, key);
    const b = makeBackupV2(dir, key);
    const [pa, pb] = [parse(a), parse(b)];
    const keyA = open(key, `mw-backup-key|${pa.id}`, pa.wrap);
    assert.ok(open(keyA, `mw-backup|${pa.id}`, pa.data).length > 0, "its own key opens it");
    assert.throws(() => open(keyA, `mw-backup|${pb.id}`, pb.data), "but not another backup");
  });

  it("a wrap from one backup can't be paired with another's contents", () => {
    const { dir, key } = made();
    const a = makeBackupV2(dir, key);
    const b = makeBackupV2(dir, key);
    const n = a.readUInt32BE(10);
    const head = a.subarray(0, 14 + n);
    const swapped = Buffer.concat([head, Buffer.from(JSON.stringify({ ...parse(b), wrap: parse(a).wrap }))]);
    assert.throws(() => restoreBackup(swapped, tmp("rk-swap"), { passcode: PASS }), VaultError);
    const renamed = Buffer.concat([head, Buffer.from(JSON.stringify({ ...parse(a), id: parse(b).id }))]);
    assert.throws(() => restoreBackup(renamed, tmp("rk-rename"), { passcode: PASS }), VaultError);
  });

  it("a backup made in the first format still opens", () => {
    const { dir, key } = made();
    const old = makeBackupV1(dir, key);
    assert.equal(old.subarray(0, 10).toString(), "MWBACKUP1\n");
    const into = tmp("rk-old");
    restoreBackup(old, into, { passcode: PASS });
    assert.equal(readFileSync(join(into, "private/media/r-0001.jpg"), "utf8"), "PHOTOBYTES-12345");
  });
});
