/** The vault: fails closed, detects tampering, opens with the recovery code, logs acts but never values, backs up sealed. */
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { audit, createVault, emptyRegister, makeBackup, readAudit, readLocations, readRegister, restoreBackup, resetOwner, setTier, unlockOwner, unlockRecovery, unlockTier, VaultError, writeLocations, writeRegister } from "../src/vault.ts";
import { tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const dirWithVault = () => {
  const dir = tmp("vault");
  const v = createVault(dir, "correct horse battery");
  return { dir, ...v };
};
const everything = (dir: string, rel = "private"): string[] => readdirSync(join(dir, rel), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? everything(dir, `${rel}/${e.name}`) : [`${rel}/${e.name}`]));

describe("the vault", () => {
  it("a wrong passcode fails closed: it throws, and returns no key", () => {
    const { dir } = dirWithVault();
    assert.throws(() => unlockOwner(dir, "wrong horse battery"), VaultError);
    assert.throws(() => unlockOwner(dir, ""), VaultError);
    assert.ok(unlockOwner(dir, "correct horse battery").length === 32);
  });

  it("the register is sealed: its file holds none of its words, and the wrong key reads nothing", () => {
    const { dir, key } = dirWithVault();
    const r = emptyRegister();
    r.fields = { purchase_price: 48000, location: "Safe deposit box 114", estate_note: "Leave to Anna" };
    writeRegister(dir, key, "r-0001", r);
    const raw = readFileSync(join(dir, "private/register/r-0001.enc"), "utf8");
    for (const w of ["48000", "Safe deposit", "Anna", "purchase_price"]) assert.ok(!raw.includes(w), `the file shows ${w}`);
    assert.deepEqual(readRegister(dir, key, "r-0001").fields.purchase_price, 48000);
    assert.throws(() => readRegister(dir, Buffer.alloc(32, 1), "r-0001"), VaultError);
  });

  it("tampered ciphertext is detected, never silently read; so is a file moved to another item", () => {
    const { dir, key } = dirWithVault();
    writeRegister(dir, key, "r-0001", { ...emptyRegister(), fields: { current_value: 10 } });
    const f = join(dir, "private/register/r-0001.enc");
    const good = readFileSync(f, "utf8");
    const s = JSON.parse(good);
    s.ct = Buffer.from(Buffer.from(s.ct, "base64").map((b, i) => (i === 0 ? b ^ 1 : b))).toString("base64");
    writeFileSync(f, JSON.stringify(s));
    assert.throws(() => readRegister(dir, key, "r-0001"), VaultError);
    writeFileSync(f, good);
    copyFileSync(f, join(dir, "private/register/r-0002.enc"));
    assert.throws(() => readRegister(dir, key, "r-0002"), VaultError, "a register can't be passed off as another item's");
  });

  it("the recovery code opens it on a copy, and resets the passcode; the old passcode stops working", () => {
    const { dir, key, recovery } = dirWithVault();
    writeRegister(dir, key, "r-0001", { ...emptyRegister(), fields: { current_value: 7 } });
    const copy = tmp("vault-copy");
    mkdirSync(join(copy, "private"), { recursive: true });
    for (const f of everything(dir)) {
      mkdirSync(join(copy, f, ".."), { recursive: true });
      copyFileSync(join(dir, f), join(copy, f));
    }
    const k = unlockRecovery(copy, recovery.toLowerCase());
    assert.equal(readRegister(copy, k, "r-0001").fields.current_value, 7);
    assert.throws(() => unlockRecovery(copy, "AAAA-AAAA-AAAA-AAAA-AAAA-AAAA"), VaultError);
    resetOwner(copy, k, "a brand new passcode");
    assert.throws(() => unlockOwner(copy, "correct horse battery"), VaultError);
    assert.deepEqual(unlockOwner(copy, "a brand new passcode"), k);
  });

  it("tiers: a keyed tier opens with its own passcode; a passcode for none does not", () => {
    const { dir, key } = dirWithVault();
    setTier(dir, key, "family", "family passcode here");
    assert.deepEqual(unlockTier(dir, "family", "family passcode here"), key);
    assert.throws(() => unlockTier(dir, "family", "correct horse battery"), VaultError);
    assert.throws(() => unlockTier(dir, "appraiser", "family passcode here"), VaultError);
  });

  it("the audit log keeps who, when and what kind, never a value, and notices an edit", () => {
    const { dir } = dirWithVault();
    audit(dir, { who: "Anna", tier: "owner", action: "register-set", item: "r-0001", field: "purchase_price" });
    audit(dir, { who: "Anna", tier: "owner", action: "read", item: "r-0001" });
    const log = readFileSync(join(dir, "private/audit.log"), "utf8");
    assert.ok(!/\d{4,}/.test(log.replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "").replace(/r-\d+/g, "").replace(/[0-9a-f]{64}/g, "")), "a number that could be a value");
    assert.equal(readAudit(dir).intact, true);
    writeFileSync(join(dir, "private/audit.log"), log.replace("Anna", "Bob"));
    assert.equal(readAudit(dir).intact, false);
  });

  it("an encrypted backup restores into a fresh directory with the passcode or the code, and reveals nothing without them", () => {
    const { dir, key, recovery } = dirWithVault();
    writeRegister(dir, key, "r-0001", { ...emptyRegister(), fields: { insured_value: 123456 } });
    writeLocations(dir, key, [{ id: "L-0001", name: "Fireproof safe, study" }]);
    mkdirSync(join(dir, "private/media"), { recursive: true });
    writeFileSync(join(dir, "private/media/r-0001.jpg"), Buffer.from("PHOTOBYTES-12345"));
    audit(dir, { who: "A", tier: "owner", action: "x" });
    const file = makeBackup(dir, key);
    assert.ok(!file.includes("PHOTOBYTES") && !file.includes("123456") && !file.includes("Fireproof"), "the backup shows its contents");
    const fresh = tmp("vault-restore");
    assert.throws(() => restoreBackup(file, fresh, { passcode: "nope nope nope" }), VaultError);
    assert.throws(() => restoreBackup(file, fresh, { recovery: "AAAA-AAAA-AAAA-AAAA-AAAA-AAAA" }), VaultError);
    assert.throws(() => readdirSync(join(fresh, "private")), "a refused restore wrote nothing");
    const done = restoreBackup(file, fresh, { passcode: "correct horse battery" });
    assert.equal(readRegister(fresh, done.key, "r-0001").fields.insured_value, 123456);
    assert.equal(readLocations(fresh, done.key)[0].name, "Fireproof safe, study");
    assert.equal(readFileSync(join(fresh, "private/media/r-0001.jpg"), "utf8"), "PHOTOBYTES-12345");
    const viaCode = tmp("vault-restore2");
    restoreBackup(file, viaCode, { recovery: recovery });
    assert.equal(readAudit(viaCode).intact, true);
    const bad = Buffer.from(file);
    bad[bad.length - 20] ^= 1;
    assert.throws(() => restoreBackup(bad, tmp("vault-restore3"), { passcode: "correct horse battery" }), VaultError);
  });
});
