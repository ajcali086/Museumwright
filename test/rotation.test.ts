/**
 * Data-key rotation: a new vault key seals everything again, every way in
 * still opens it, and a copy of the old key opens nothing.
 */
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { createVault, keyOpensVault, makeBackup, openMedia, readAudit, readLocations, readRegister, recoverRotation, restoreBackup, rotateVault, setTier, unlockOwner, unlockRecovery, unlockTier, VaultError, writeLocations, writeMedia, writeRegister, emptyRegister, readMedia } from "../src/vault.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const PHOTO = Buffer.from("not really a jpeg but opaque bytes ".repeat(40));

function vaultWithData(name: string) {
  const dir = tmp(name);
  const { key, recovery } = createVault(dir, "owner passcode ok");
  setTier(dir, key, "family", "family passcode ok");
  setTier(dir, key, "appraiser", "appraiser passcode ok");
  writeRegister(dir, key, "r-0001", { ...emptyRegister(), fields: { cert_number: "1234" }, values: [{ date: "2026-01-01", amount: 900 }] });
  writeLocations(dir, key, [{ id: "l-1", name: "Safe" }]);
  writeMedia(dir, "private/media/r-0001.jpg", PHOTO);
  return { dir, key, recovery };
}

describe("rotating the vault key", () => {
  it("(1) everything opens with the new key, nothing with the old", () => {
    const { dir, key: old } = vaultWithData("rot-a");
    const next = rotateVault(dir, old);
    assert.notDeepEqual(next, old);
    assert.equal(readRegister(dir, next, "r-0001").values[0].amount, 900);
    assert.equal(readLocations(dir, next)[0].name, "Safe");
    assert.deepEqual(readMedia(dir, next, "private/media/r-0001.jpg"), PHOTO);
    // the stale key: refused by the vault, the register, the locations and every photograph
    assert.equal(keyOpensVault(dir, old), false);
    assert.equal(keyOpensVault(dir, next), true);
    assert.throws(() => readRegister(dir, old, "r-0001"), VaultError);
    assert.throws(() => readLocations(dir, old), VaultError);
    assert.throws(() => readMedia(dir, old, "private/media/r-0001.jpg"), VaultError);
    assert.throws(() => openMedia(dir, old, readFileSync(join(dir, "private/media/r-0001.jpg"))), VaultError);
  });

  it("(2) passcode, recovery code and tier passcodes all still sign in, and reach the new key", () => {
    const { dir, key: old, recovery } = vaultWithData("rot-b");
    const next = rotateVault(dir, old);
    assert.deepEqual(unlockOwner(dir, "owner passcode ok"), next);
    assert.deepEqual(unlockRecovery(dir, recovery), next);
    assert.deepEqual(unlockTier(dir, "family", "family passcode ok"), next);
    assert.throws(() => unlockTier(dir, "appraiser", "appraiser passcode ok"), VaultError, "the appraiser's way in is off, and its wrap is not carried over");
    assert.throws(() => unlockOwner(dir, "wrong passcode"), VaultError);
  });

  it("(3) a wrong key rotates nothing", () => {
    const { dir } = vaultWithData("rot-c");
    const before = readFileSync(join(dir, "private/vault.json"), "utf8");
    assert.throws(() => rotateVault(dir, Buffer.alloc(32, 7)), VaultError);
    assert.equal(readFileSync(join(dir, "private/vault.json"), "utf8"), before);
  });

  it("(4) interrupted before the marker: the old state is whole, strays are removed", () => {
    const { dir, key: old } = vaultWithData("rot-d");
    assert.throws(() => rotateVault(dir, old, { stopAfter: "staged" }), /interrupted/);
    assert.ok(readdirSync(join(dir, "private/register")).some((f) => f.endsWith(".next")));
    assert.equal(keyOpensVault(dir, old), true); // readVault rolls the strays back
    assert.equal(readRegister(dir, old, "r-0001").values[0].amount, 900);
    for (const d of ["private/register", "private/media"]) assert.ok(!readdirSync(join(dir, d)).some((f) => f.endsWith(".next")));
    assert.equal(existsSync(join(dir, "private/vault.json.next")), false);
  });

  it("(5) interrupted mid-renames: the next read rolls forward and loses nothing", () => {
    for (const n of [1, 2, 3]) {
      const m = vaultWithData(`rot-e${n}`);
      assert.throws(() => rotateVault(m.dir, m.key, { stopAfter: n }), /interrupted/);
      recoverRotation(m.dir);
      const key = unlockOwner(m.dir, "owner passcode ok");
      assert.notDeepEqual(key, m.key);
      assert.equal(readRegister(m.dir, key, "r-0001").values[0].amount, 900);
      assert.deepEqual(readMedia(m.dir, key, "private/media/r-0001.jpg"), PHOTO);
      assert.equal(existsSync(join(m.dir, "private/rotation.pending")), false);
    }
  });

  it("(6) a backup made after rotation restores; one made before still restores with its own wraps", () => {
    const { dir, key: old, recovery } = vaultWithData("rot-f");
    const prior = makeBackup(dir, old);
    const next = rotateVault(dir, old);
    const after = makeBackup(dir, next);
    const a = tmp("rot-f-a");
    restoreBackup(after, a, { recovery });
    assert.equal(readRegister(a, unlockOwner(a, "owner passcode ok"), "r-0001").values[0].amount, 900);
    // the earlier backup is sealed by the old key and carries the old wraps: that is the "leaked backup" case, and it stays as sealed as it was
    const b = tmp("rot-f-b");
    assert.equal(restoreBackup(prior, b, { recovery }).files > 0, true);
  });
});

describe("rotating from the desk", () => {
  let dir: string;
  let b: Box;
  let c: ReturnType<typeof client>;
  before(async () => {
    dir = freshMuseum("rot-desk");
    b = await box(dir, tmp("rot-desk-state"));
    c = client(b.url);
    await c.req("setup", { code: b.setupCode, passcode: "owner passcode ok", name: "Owner" });
    await c.req("vault-init", { passcode: "owner passcode ok" });
  });
  after(() => b.server.close());

  it("(7) the owner rotates with the passcode; the audit says so and holds no values; others must sign in again", async () => {
    const other = client(b.url);
    const login = await other.req("login", { passcode: "owner passcode ok", name: "Second" });
    assert.equal(login.status, 200);
    assert.equal((await c.req("vault-rotate", { passcode: "not it" })).status, 403);
    assert.equal((await c.req("vault-rotate", { passcode: "owner passcode ok" })).status, 200);
    // this session still works on the new key; the other sign-in is ended
    assert.equal((await c.req("vault")).body.unlocked, true);
    assert.equal((await other.req("vault")).status, 401);
    const log = readAudit(dir);
    assert.equal(log.intact, true);
    assert.ok(log.entries.some((e) => e.action === "key-rotated"));
    assert.doesNotMatch(readFileSync(join(dir, "private/audit.log"), "utf8"), /owner passcode|Safe/);
    // passcode sign-in still works afterwards
    const again = client(b.url);
    assert.equal((await again.req("login", { passcode: "owner passcode ok", name: "Owner" })).status, 200);
  });
});
