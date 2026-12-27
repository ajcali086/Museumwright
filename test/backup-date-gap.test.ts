/**
 * The backup date gap (designers' V2 of #113, 2026-12-21; Andrew authorized the fix the same evening): a Desk download abandoned partway
 * still moved the last-backup date, because the backup was noted before a byte was sent. The date must change only on a completed,
 * successful backup, and an earlier backup must be left untouched.
 *
 * Data: SYNTHETIC (24 MiB of random files, enough that a download can be cut off partway).
 */
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const PASS = "correct horse battery";
const MiB = 1 << 20;
const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");

describe("the backup date gap: the last-backup date moves only on a completed backup", () => {
  let b: Box;
  let c: ReturnType<typeof client>;
  let backups: string;
  let cookie = "";
  before(async () => {
    const root = tmp("date-gap");
    backups = join(root, "Backups");
    const dir = freshMuseum("date-gap");
    const hooks = {
      version: "9.9.9", build: "abc123", dataDir: dir, logFile: join(root, "log"), boxName: "box.local", setBoxName() {}, port: () => 0, phone: () => false,
      addresses: () => [], ocr: () => false, git: () => true, warnings: () => [], update: () => null, stop() {}, setPhone: async () => undefined,
      backupsDir: backups, startAtLogin: () => false, setStartAtLogin() {},
    };
    b = await box(dir, tmp("date-gap-state"), { app: hooks as never });
    c = client(b.url);
    const s = await fetch(`${b.url}/desk/api/setup`, { method: "POST", headers: { "content-type": "application/json", "x-mw-desk": "1" }, body: JSON.stringify({ code: b.setupCode, passcode: PASS, name: "Owner" }) });
    assert.equal(s.status, 200);
    cookie = (s.headers.get("set-cookie") ?? "").split(";")[0];
    const v = await fetch(`${b.url}/desk/api/vault-init`, { method: "POST", headers: { "content-type": "application/json", "x-mw-desk": "1", cookie }, body: JSON.stringify({ passcode: PASS }) });
    assert.equal(v.status, 200);
    mkdirSync(join(dir, "private/media"), { recursive: true });
    for (let i = 0; i < 3; i++) writeFileSync(join(dir, `private/media/synthetic-${i}.bin`), randomBytes(8 * MiB));
  });
  after(() => b?.server.close());

  const state = async () => (await (await fetch(`${b.url}/desk/api/state`, { headers: { cookie } })).json()) as { vault: { lastBackup: string | null } };
  const audit = async () => ((await (await fetch(`${b.url}/desk/api/audit`, { headers: { cookie } })).json()) as { entries: { action: string }[] }).entries.map((e) => e.action);

  /** A download the client walks away from after the first piece. */
  const abandon = () => new Promise<number>((ok, fail) => {
    const u = new URL(b.url);
    const r = request({ host: "127.0.0.1", port: u.port, path: "/desk/api/backup", headers: { cookie }, agent: false }, (res) => {
      if (res.statusCode !== 200) return fail(new Error(`status ${res.statusCode}`));
      let got = 0;
      res.on("data", (d: Buffer) => {
        got += d.length;
        if (got > 64 * 1024) { res.destroy(); r.destroy(); ok(got); }
      });
    });
    r.on("error", () => undefined);
    r.end();
  });
  const settle = () => new Promise((r) => setTimeout(r, 400));

  it("control: an earlier backup made with the app's button sets the date", async () => {
    const r = await (await fetch(`${b.url}/desk/api/app-backup`, { method: "POST", headers: { "content-type": "application/json", "x-mw-desk": "1", cookie }, body: "{}" })).json() as { ok: boolean; file: string };
    assert.equal(r.ok, true);
    assert.ok((await state()).vault.lastBackup);
  });

  it("attack: a Desk download abandoned partway leaves the last-backup date and the earlier backup exactly as they were, and is noted as abandoned", async () => {
    const before = (await state()).vault.lastBackup;
    const earlier = readdirSync(backups).sort();
    const hashes = earlier.map((f) => sha(readFileSync(join(backups, f))));
    await new Promise((r) => setTimeout(r, 1100)); // so a moved date would read differently, to the second
    const got = await abandon();
    assert.ok(got < 24 * MiB, "it was cut off partway");
    await settle();
    assert.equal((await state()).vault.lastBackup, before, "the last-backup date did not move");
    assert.deepEqual(readdirSync(backups).sort(), earlier, "the earlier backup is still there");
    assert.deepEqual(earlier.map((f) => sha(readFileSync(join(backups, f)))), hashes, "and unchanged, byte for byte");
    const log = await audit();
    assert.deepEqual(log.slice(-2), ["backup-sealed", "backup-abandoned"], "the attempt is noted, as abandoned");
  });

  it("a Desk download taken to the end moves the date", async () => {
    const before = (await state()).vault.lastBackup;
    await new Promise((r) => setTimeout(r, 1100));
    const r = await c.req("backup", undefined, { cookie });
    assert.equal(r.status, 200);
    assert.ok(Buffer.from(r.body as ArrayBuffer).length > 24 * MiB);
    await settle();
    const after = (await state()).vault.lastBackup;
    assert.ok(after && after !== before, "the date moved on a completed download");
    assert.deepEqual((await audit()).slice(-2), ["backup-sealed", "backup"]);
  });
});
