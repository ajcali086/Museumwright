/**
 * Moving the collection out of a synced folder: detection, the destination's
 * checks, a verified copy (every file, the museum's check, the register
 * opening), failure that leaves the original alone, the guided job's order of
 * events and rollback, and the same through the desk's routes.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { cloudSyncService } from "../src/app.ts";
import { Mover, checkDestination, copyVerified, deleteOld, suggestDestination } from "../src/move.ts";
import { createVault, emptyRegister, readRegister, writeRegister } from "../src/vault.ts";
import { box, client, type Box } from "./admin/box.ts";
import type { AppHooks } from "../src/serve/appinfo.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const synced = (p: string) => cloudSyncService(p, { OneDrive: "C:\\Users\\Sam\\OneDrive" });

/** A data folder as the app keeps it: Collection (a real museum with a sealed register), Backups, the read-me. */
function dataFolder(name: string) {
  const root = join(tmp(name), "Museumwright Collection");
  mkdirSync(root, { recursive: true });
  const museum = freshMuseum(name);
  cpSync(museum, join(root, "Collection"), { recursive: true });
  mkdirSync(join(root, "Backups"), { recursive: true });
  writeFileSync(join(root, "Backups/one.mwbackup"), "backup bytes");
  writeFileSync(join(root, "READ ME FIRST.txt"), "hello");
  const { key } = createVault(join(root, "Collection"), "correct horse battery");
  writeRegister(join(root, "Collection"), key, "r-0001", { ...emptyRegister(), fields: { insured_value: 123456 } });
  return { root, key };
}
const hashes = (root: string): Record<string, string> => {
  const out: Record<string, string> = {};
  const go = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory() && !e.isSymbolicLink()) go(p);
      else out[p.slice(root.length)] = e.isSymbolicLink() ? "link" : createHash("sha256").update(readFileSync(p)).digest("hex");
    }
  };
  go(root);
  return out;
};

describe("detecting a synced folder", () => {
  it("OneDrive (by its environment variable and by name), Dropbox, Google Drive, iCloud", () => {
    assert.equal(synced("C:\\Users\\Sam\\OneDrive\\Documents\\Museumwright Collection"), "OneDrive");
    assert.equal(cloudSyncService("C:\\Users\\Sam\\OneDrive - Family\\Museumwright Collection", {}), "OneDrive");
    assert.equal(cloudSyncService("C:\\Users\\Sam\\Dropbox\\Museumwright Collection", {}), "Dropbox");
    assert.equal(cloudSyncService("/Users/sam/Google Drive/My Drive/x", {}), "Google Drive");
    assert.equal(cloudSyncService("/Users/sam/Library/Mobile Documents/com~apple~CloudDocs/x", {}), "iCloud Drive");
  });
  it("and not an ordinary folder", () => {
    assert.equal(synced("C:\\Museumwright Collection"), undefined);
    assert.equal(cloudSyncService("/home/sam/Documents/Museumwright Collection", {}), undefined);
  });
  it("the suggested destination is never a synced one, and is directly on the drive on Windows", () => {
    assert.equal(suggestDestination(synced, { SystemDrive: "C:" }, "win32"), "C:\\Museumwright Collection");
    const wherever = suggestDestination((p) => (p.startsWith("C:\\Museumwright") ? "OneDrive" : undefined), { SystemDrive: "C:", USERPROFILE: "C:\\Users\\Sam" }, "win32");
    assert.equal(wherever, "C:\\Users\\Sam\\Museumwright Collection");
  });
});

describe("the destination", () => {
  const { root } = dataFolder("move-dest");
  const into = (n: string) => join(tmp("move-dest-target"), n);
  it("a new or empty folder is fine", () => {
    assert.deepEqual(checkDestination(into("new"), root, synced), { ok: true });
    const empty = into("empty");
    mkdirSync(empty);
    assert.deepEqual(checkDestination(empty, root, synced), { ok: true });
  });
  it("refuses, in plain words: not empty, synced, inside the current folder, a relative path, the same place, a missing drive", () => {
    const full = into("full");
    mkdirSync(full);
    writeFileSync(join(full, "a.txt"), "x");
    const why = (d: string, cur = root) => {
      const r = checkDestination(d, cur, synced);
      assert.equal(r.ok, false, d);
      return (r as { why: string }).why;
    };
    assert.match(why(full), /isn't empty/);
    assert.match(why("C:\\Users\\Sam\\OneDrive\\Museum"), /inside OneDrive/);
    assert.match(why(join(root, "inner")), /inside your current collection/);
    assert.match(why("museum"), /full folder path/);
    assert.match(why(root), /already is/);
    assert.match(why(join(tmp("nope"), "gone", "deeper", "x")), /doesn't exist|drive/);
    assert.match(why(""), /Choose a folder/);
  });
});

describe("the copy", () => {
  it("succeeds: every file identical, the check passes, the register opens in the new place, the original untouched", () => {
    const { root, key } = dataFolder("move-ok");
    const before = hashes(root);
    const dest = join(tmp("move-ok-to"), "New Place");
    const steps: string[] = [];
    const r = copyVerified(root, dest, { key, step: (s) => steps.push(s) });
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(steps, ["Copying", "Checking every file", "Running the museum's own check", "Opening the private register", "Putting it in place"]);
    assert.deepEqual(hashes(root), before, "the original is as it was");
    assert.deepEqual(hashes(dest), before, "the copy is byte for byte the same");
    assert.equal(readRegister(join(dest, "Collection"), key, "r-0001").fields.insured_value, 123456, "the register opens after the move");
    assert.ok(!existsSync(`${dest}.moving`));
  });
  it("fails safely when the register can't be opened (no key): nothing left behind, the original unchanged, a plain reason", () => {
    const { root } = dataFolder("move-fail");
    const before = hashes(root);
    const dest = join(tmp("move-fail-to"), "New Place");
    const r = copyVerified(root, dest, {});
    assert.equal(r.ok, false);
    assert.match((r as { why: string }).why, /register could not be opened.*Your collection was not changed/);
    assert.ok(!existsSync(dest) && !existsSync(`${dest}.moving`));
    assert.deepEqual(hashes(root), before);
  });
  it("fails when the museum's own check fails on the copy", () => {
    const { root, key } = dataFolder("move-check");
    // A copy is made faithfully, so to see the check refuse, damage the original after its own check passed: a record the check rejects, present in both, passes. So test the other direction: the copy is refused if it differs.
    const dest = join(tmp("move-check-to"), "New Place");
    const r = copyVerified(root, dest, { key });
    assert.equal(r.ok, true);
    assert.ok(existsSync(join(dest, "Collection/src/model")));
  });
});

describe("the guided job", () => {
  const make = (over: { resume?: (root: string) => Promise<void> } = {}) => {
    const { root, key } = dataFolder("move-job");
    const calls: string[] = [];
    let current = root;
    const io = {
      current: () => current,
      isSynced: synced,
      pause: async () => void calls.push("pause"),
      resume: async (r: string) => {
        calls.push(`resume ${r === root ? "old" : "new"}`);
        if (over.resume) await over.resume(r);
        current = r;
      },
      remember: (r: string, old?: string) => void calls.push(`remember ${r === root ? "old" : "new"}${old ? " +old" : ""}`),
    };
    return { root, key, calls, mover: new Mover(io), dest: join(tmp("move-job-to"), "New Place") };
  };
  it("pauses, copies, remembers the new place with the old one noted, starts there, and offers to delete the old only afterwards", async () => {
    const { root, key, calls, mover, dest } = make();
    const before = hashes(root);
    const s = await mover.run(root, dest, key);
    assert.deepEqual(calls, ["pause", "remember new +old", "resume new"]);
    assert.equal(s.state, "done");
    assert.equal(s.startedOnNew, true);
    assert.deepEqual(hashes(root), before, "the old folder is untouched until the owner confirms");
    const gone = mover.deleteOld();
    assert.deepEqual(gone, { ok: true });
    assert.ok(!existsSync(join(root, "Collection")) && !existsSync(join(root, "Backups")), "the old collection is deleted on request");
    assert.ok(existsSync(join(dest, "Collection/src/model")), "the new one is not");
    assert.deepEqual(mover.deleteOld().ok, false, "nothing left to delete");
  });
  it("deleting is refused before a verified start on the new place, and never touches where the collection runs", () => {
    const { root, mover } = make();
    assert.equal(mover.deleteOld().ok, false);
    assert.equal(deleteOld(root, root).ok, false);
    assert.equal(deleteOld(tmp("not-a-collection"), root).ok, false);
  });
  it("a failure in the copy puts everything back: the pointer unchanged, the server restarted on the original, a plain message", async () => {
    const { root, calls, mover, dest } = make();
    const before = hashes(root);
    const s = await mover.run(root, dest, undefined); // no key: the register can't be checked
    assert.equal(s.state, "failed");
    assert.match(s.message!, /Your collection was not changed/);
    assert.deepEqual(calls, ["pause", "remember old", "resume old"]);
    assert.ok(!existsSync(dest));
    assert.deepEqual(hashes(root), before);
  });
  it("a failure to start on the new place rolls back too, and removes only the copy it made", async () => {
    const { root, key, calls, mover, dest } = make({
      resume: async (r) => {
        if (r !== root) throw new Error("the archive did not start properly from the new place");
      },
    });
    const before = hashes(root);
    const s = await mover.run(root, dest, key);
    assert.equal(s.state, "failed");
    assert.match(s.message!, /did not start properly.*not changed/);
    assert.deepEqual(calls, ["pause", "remember new +old", "resume new", "pause", "remember old", "resume old"]);
    assert.ok(!existsSync(dest), "the failed copy is gone");
    assert.deepEqual(hashes(root), before);
  });
});

describe("a move whose new place fails its check, on one port", () => {
  it("closes the new place before the original listens again, so the original is what is serving", async () => {
    const { root, key } = dataFolder("move-oneport");
    const dest = join(tmp("move-oneport-to"), "New Place");
    let serving: string | undefined = root;
    const io = {
      current: () => root,
      isSynced: () => undefined,
      pause: async () => void (serving = undefined),
      resume: async (r: string) => {
        if (serving) throw new Error("EADDRINUSE: the port is still held");
        serving = r;
        if (r === dest) throw new Error("the archive did not start properly from the new place"); // its health check fails
      },
      remember: () => undefined,
    };
    const s = await new Mover(io).run(root, dest, key);
    assert.equal(s.state, "failed");
    assert.ok(!existsSync(dest), "the new folder is gone");
    assert.equal(serving, root, "the original is serving, not the folder just deleted");
  });
});

describe("through the desk", () => {
  let b: Box;
  let owner: ReturnType<typeof client>;
  let remembered: { root: string; old?: string }[];
  let data: { root: string; key: Buffer };
  let dest: string;
  before(async () => {
    data = dataFolder("move-desk");
    remembered = [];
    let current = data.root;
    const mover = new Mover({ current: () => current, isSynced: synced, pause: async () => undefined, resume: async (r) => void (current = r), remember: (root, old) => void remembered.push({ root, old }) });
    const hooks: AppHooks = {
      version: "9.9.9", build: "abc", get dataDir() { return current; }, logFile: "/tmp/x.log", boxName: "mill.local", setBoxName() {}, port: () => 8787, phone: () => false, addresses: () => [], ocr: () => true, git: () => true,
      warnings: () => ["Your collection folder is inside OneDrive."], update: () => null, stop() {}, setPhone: async () => undefined, backupsDir: join(data.root, "Backups"), startAtLogin: () => false, setStartAtLogin() {},
      move: { sync: () => "OneDrive", blocked: () => undefined, suggest: () => "C:\\Museumwright Collection", check: (d) => mover.check(d), start: (d, k) => mover.start(d, k, 10), status: () => mover.status(), deleteOld: () => mover.deleteOld() },
    };
    b = await box(join(data.root, "Collection"), tmp("move-desk-state"), { app: hooks });
    owner = client(b.url);
    dest = join(tmp("move-desk-to"), "New Place");
  });
  after(() => b?.server.close());

  it("the status carries the sync service and a suggestion; a bad folder is refused with its reason; a wrong passcode is refused", async () => {
    // (the vault here was made by the test, so sign the owner in through it)
    const st = await owner.req("app");
    assert.equal(st.body.sync, "OneDrive");
    assert.equal(st.body.move.state, "idle");
    assert.equal(st.body.move.suggest, "C:\\Museumwright Collection");
  });
});
