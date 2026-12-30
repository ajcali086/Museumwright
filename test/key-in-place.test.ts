/** Nothing is sealed under a key file that isn't the museum's own, and a change of key leaves nothing sealed behind. Data: SYNTHETIC. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { it } from "node:test";
import { box, client } from "./admin/box.ts";
import { createVault, ensureMediaKeys, keyInPlace, makeBackup, OTHER_KEY, readMedia, restoreBackup, rotateVault, sealMedia, unlockOwner, writeMedia } from "../src/vault.ts";
import { claimedIds, freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const fresh = () => mkdtempSync(join(tmpdir(), "key-"));
const vault = (d: string) => join(d, "private/vault.json"), id = (d: string) => join(d, "private/key-id");
const bytes = Buffer.from("a photograph, say");

it("attack: another museum's key file in place, even with the same passcode; the right one back, all goes on", () => {
  const ours = fresh(), other = fresh();
  const { key } = createVault(ours, OWNER);
  createVault(other, OWNER);
  writeMedia(ours, "private/media/a.jpg", bytes);
  const own = readFileSync(vault(ours));
  copyFileSync(vault(other), vault(ours));
  const wrong = unlockOwner(ours, OWNER);
  ensureMediaKeys(ours, wrong);
  assert.equal(keyInPlace(ours), "other");
  assert.throws(() => writeMedia(ours, "private/media/b.jpg", bytes), (e: Error) => e.message === OTHER_KEY);
  assert.throws(() => rotateVault(ours, wrong), (e: Error) => e.message === OTHER_KEY);
  assert.deepEqual(readdirSync(join(ours, "private/media")), ["a.jpg"], "nothing half kept");
  writeFileSync(vault(ours), own);
  writeMedia(ours, "private/media/b.jpg", bytes);
  assert.deepEqual(readMedia(ours, key, "private/media/b.jpg"), bytes);
});

it("a museum from before: nothing more is sealed until a sign-in opens what is there, and another museum's key never counts", () => {
  const ours = fresh(), other = fresh();
  const { key } = createVault(ours, OWNER);
  createVault(other, OWNER);
  writeMedia(ours, "private/media/a.jpg", bytes);
  rmSync(id(ours));
  assert.throws(() => sealMedia(ours, bytes), /signs in once/);
  const own = readFileSync(vault(ours));
  copyFileSync(vault(other), vault(ours));
  ensureMediaKeys(ours, unlockOwner(ours, OWNER));
  assert.equal(keyInPlace(ours), "unknown");
  assert.throws(() => sealMedia(ours, bytes));
  writeFileSync(vault(ours), own);
  ensureMediaKeys(ours, key);
  assert.equal(keyInPlace(ours), "ours");
  sealMedia(ours, bytes);
});

it("a change of key takes every folder of sealed files with it, and a restore can be added to", () => {
  const dir = fresh();
  const { key } = createVault(dir, OWNER);
  const all = ["private/media/a.jpg", "private/ocr/a.ocr.sealed", "private/faces/a.sealed", "private/both-stand/bs-1.json", "private/originals/a.jpg"];
  for (const f of all) writeMedia(dir, f, bytes);
  writeFileSync(join(dir, "private/originals/plain.jpg"), bytes);
  const next = rotateVault(dir, key);
  for (const f of all) assert.deepEqual(readMedia(dir, next, f), bytes, f);
  assert.deepEqual(readFileSync(join(dir, "private/originals/plain.jpg")), bytes, "one kept in the clear stays as it was");
  assert.equal(keyInPlace(dir), "ours");
  const into = fresh();
  restoreBackup(makeBackup(dir, next), into, { passcode: OWNER });
  assert.equal(keyInPlace(into), "ours");
  writeMedia(into, "private/media/c.jpg", bytes);
});

it("attack: a photograph dropped at the desk with another museum's key file in place is refused, and the owner is told at sign-in; put right, it goes in and opens", async () => {
  const dir = freshMuseum("key-in-place"), f = join(dir, "src/model/museum.json");
  mkdirSync(join(dir, "packs"), { recursive: true });
  copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
  writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_policy: "strip" }, null, 2) + "\n");
  for (const a of [["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-qm", "x"]]) execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir });
  const b = await box(dir, tmp("key-in-place-state"));
  try {
    assert.equal((await client(b.url).req("setup", { code: b.setupCode, passcode: OWNER, name: "O" })).status, 200);
    const other = fresh(), own = readFileSync(vault(dir)), photo = new Uint8Array(readFileSync(new URL("./fixtures/angie/plate-01.jpg", import.meta.url)));
    createVault(other, "another passcode");
    copyFileSync(vault(other), vault(dir));
    const c = client(b.url), r = await c.req("login", { passcode: OWNER, name: "O" });
    assert.equal(r.status, 200);
    assert.equal(r.body.warning, OTHER_KEY);
    await c.upload("abcdef123456", "p.jpg", photo);
    const no = await c.req("ingest", { intake: "abcdef123456" });
    assert.ok(no.body.ok !== true && JSON.stringify(no.body).includes("isn't this museum's"), JSON.stringify(no.body));
    assert.deepEqual(claimedIds(dir), [], "no record, and no ID used up");
    writeFileSync(vault(dir), own);
    const well = client(b.url);
    assert.equal((await well.req("login", { passcode: OWNER, name: "O" })).body.warning, undefined);
    await well.upload("abcdef123457", "p.jpg", photo);
    assert.equal((await well.req("ingest", { intake: "abcdef123457" })).body.ok, true);
    const [kept] = readdirSync(join(dir, "private/media"));
    assert.deepEqual(new Uint8Array(readMedia(dir, unlockOwner(dir, OWNER), `private/media/${kept}`)), photo);
  } finally { b.server.close(); }
});
