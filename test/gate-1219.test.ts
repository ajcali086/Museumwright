/**
 * The overseer's gate recheck of 2026-12-19 (PRs #59 to #70): each finding as the attack that proved it.
 * H1 a direct id; H2 the owner's passcode from another device; M8 a write through a stub; M3 guesses in parallel;
 * M5 an anchor with its signature removed; M6 a staged restore committed; M4 a torn audit line; M7 originals; L10 empty private/; L11 pipes and links.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, linkSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync, appendFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { Desk } from "../src/serve/auth.ts";
import { audit, auditAnchor, createVault, decodeAnchor, encodeAnchor, makeBackup, readAudit, restoreBackup, sealMedia, verifyAnchor, VaultError } from "../src/vault.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const write = (dir: string, path: string, data: unknown) => { mkdirSync(join(dir, path, ".."), { recursive: true }); writeFileSync(join(dir, path), typeof data === "string" ? data : JSON.stringify(data, null, 2) + "\n"); };

describe("a private record can't be reached by its id, or from anywhere but the laptop", () => {
  let b: Box;
  let dir: string;
  let atLaptop = true;
  let owner: ReturnType<typeof client>;
  const login = async (pass: string) => { const c = client(b.url); assert.equal((await c.req("login", { passcode: pass, name: "T" })).status, 200); return c; };

  before(async () => {
    dir = freshMuseum("gate-1219");
    write(dir, "src/model/records/r-0001.json", { id: "r-0001", kind: "document", title: "Public one", held: true, status: "verified", passages: [{ id: "p1", text: "Open words." }] });
    write(dir, "src/model/records/r-0002.json", { id: "r-0002", kind: "object", title: "ZXQ-HIDDEN-TITLE", held: true, status: "unverified", visibility: "private", media: ["private/media/r-0002-1.jpg"], passages: [] });
    write(dir, "src/data/corrections/c-0001.json", { id: "c-0001", target: "r-0002#p1", kind: "name", proposed_text: "Hidden", reason: "x", proposed_by: "machine", date: "2026-12-16", status: "proposed" });
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    g("init", "-q"); g("add", "-A"); g("commit", "-qm", "fixture");
    b = await box(dir, tmp("gate-1219-state"), { thisComputer: () => atLaptop });
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    mkdirSync(join(dir, "private/media"), { recursive: true });
    writeFileSync(join(dir, "private/media/r-0002-1.jpg"), sealMedia(dir, Buffer.from("PRIVATE-PHOTO")));
    for (const t of ["family", "operator"]) assert.equal((await owner.req("tier-set", { tier: t, passcode: `${t} passcode ok` })).status, 200);
  });
  after(() => b.server.close());

  it("control: the owner at the laptop opens it", async () => {
    assert.equal((await owner.req("register?id=r-0002")).status, 200);
    assert.equal((await owner.req("media?path=private/media/r-0002-1.jpg")).status, 200);
  });

  it("H1: with sharing off, the family's register, media and locations answer as if the record were never made", async () => {
    const fam = await login("family passcode ok");
    const real = await fam.req("register?id=r-0002");
    const never = await fam.req("register?id=r-0099");
    assert.equal(real.status, 404);
    assert.equal(real.status, never.status);
    assert.equal(String(real.body.refusal).replace("r-0002", "X"), String(never.body.refusal).replace("r-0099", "X"), "same words, so 404 against 200 tells nothing");
    const ph = await fam.req("media?path=private/media/r-0002-1.jpg");
    const none = await fam.req("media?path=private/media/r-0099-1.jpg");
    assert.equal(ph.status, 404);
    assert.equal(none.status, 404);
    assert.ok(!JSON.stringify((await fam.req("locations")).body).includes("r-0002"));
  });

  it("H1: the same family, allowed by the owner, opens it", async () => {
    assert.equal((await owner.req("register-private-share", { tier: "family", on: true, passcode: "owner passcode ok" })).status, 200);
    const fam = await login("family passcode ok");
    assert.equal((await fam.req("register?id=r-0002")).status, 200);
    assert.equal((await owner.req("register-private-share", { tier: "family", on: false })).status, 200);
  });

  it("M8: nobody who can't open a record can write to it by id: not the family, not a stub", async () => {
    const op = await login("operator passcode ok"); // the one who curates
    assert.equal((await op.req("status", { id: "r-0002", status: "verified", note: "x" })).status, 404);
    assert.equal((await op.req("decide", { ids: ["c-0001"], status: "rejected" })).status, 404);
    atLaptop = false;
    try {
      const away = await login(OWNER);
      assert.equal((await away.req("status", { id: "r-0002", status: "verified", note: "x" })).status, 404, "a stub is read-only");
    } finally { atLaptop = true; }
    assert.equal(JSON.parse(readFileSync(join(dir, "src/model/records/r-0002.json"), "utf8")).status, "unverified");
  });

  it("H2: the owner's passcode from another device gets the phone's stub view, not every private detail", async () => {
    atLaptop = false;
    try {
      const away = await login(OWNER);
      const st = (await away.req("state")).body;
      assert.ok(!JSON.stringify(st).includes("ZXQ-HIDDEN-TITLE"));
      assert.deepEqual(st.privateStub.records, [], "no private id or kind (the phone count finding, 2026-12-21)");
      assert.equal(st.privateStub.count, undefined);
      assert.deepEqual((await away.req("register?id=r-0002")).body.register.fields, {});
      assert.equal((await away.req("media?path=private/media/r-0002-1.jpg")).status, 404);
      for (const p of ["audit", "backup", "locations", "insurance.pdf"]) assert.equal((await away.req(p)).status, 403, p);
      assert.equal((await away.req("audit-anchor-now", {})).status, 403);
    } finally { atLaptop = true; }
  });
});

describe("sign-in guesses in parallel (M3)", () => {
  it("sixty at once from one client are taken in turn, and the queue is short", async () => {
    const desk = new Desk(tmp("gate-throttle"));
    desk.setUp(desk.setupCode, "the owner's passcode", "Owner");
    let slept = 0;
    desk.sleep = async () => void slept++;
    const results = await Promise.allSettled(Array.from({ length: 60 }, () => desk.signIn("not it at all", "X", undefined, "10.0.0.66")));
    const refused = results.filter((r) => r.status === "rejected" && (r.reason as { status?: number }).status === 429).length;
    assert.ok(refused >= 50, `${refused} of 60 were turned away at once`);
    assert.ok(await desk.signIn("the owner's passcode", "Owner", undefined, "somebody-else"), "the owner, from elsewhere, still gets in");
  });
});

describe("the backup, the restore and the log (M4 M5 M6 M7 L10 L11)", () => {
  const vault = () => { const dir = tmp("gate-vault"); const v = createVault(dir, "correct horse battery"); return { dir, ...v }; };

  it("M5: an anchor with its signature removed is refused while the vault can sign", () => {
    const { dir, key } = vault();
    audit(dir, { who: "A", tier: "owner", action: "x" });
    const a = auditAnchor(dir, key);
    const { mac: _m, ...bare } = a;
    assert.equal(verifyAnchor(dir, a, key).ok, true);
    const v = verifyAnchor(dir, bare, key);
    assert.equal(v.ok, false);
    assert.match(v.why, /isn't signed/);
    assert.equal(decodeAnchor(encodeAnchor(a)).mac, a.mac);
  });

  it("M4: a torn last line in the audit log doesn't lock anyone out; it is reported, and the next line is whole", () => {
    const { dir } = vault();
    audit(dir, { who: "A", tier: "owner", action: "one" });
    appendFileSync(join(dir, "private/audit.log"), '{"t":"2026-12-19T00:00:00Z","who":"A","tie'); // killed mid-write
    assert.doesNotThrow(() => audit(dir, { who: "A", tier: "owner", action: "two" }));
    const r = readAudit(dir);
    assert.equal(r.torn, 1);
    assert.equal(r.intact, true);
    assert.deepEqual(r.entries.map((e) => e.action), ["one", "two"]);
  });

  it("M7: the backup carries private/originals, and a restore brings them back", () => {
    const { dir, key } = vault();
    mkdirSync(join(dir, "private/originals"), { recursive: true });
    writeFileSync(join(dir, "private/originals/r-0001.jpg"), "THE-ORIGINAL");
    const into = tmp("gate-restore");
    restoreBackup(makeBackup(dir, key), into, { passcode: "correct horse battery" });
    assert.equal(readFileSync(join(into, "private/originals/r-0001.jpg"), "utf8"), "THE-ORIGINAL");
  });

  it("L10: restoring into a museum whose private/ exists and is empty works", () => {
    const { dir, key } = vault();
    const into = tmp("gate-restore-empty");
    mkdirSync(join(into, "private"));
    restoreBackup(makeBackup(dir, key), into, { passcode: "correct horse battery" });
    assert.ok(existsSync(join(into, "private/vault.json")));
  });

  it("M6: a restore killed part-way leaves a staging folder that git ignores, and the template says so", () => {
    const { dir, key } = vault();
    const into = tmp("gate-restore-git");
    execFileSync("git", ["init", "-q"], { cwd: into });
    const file = makeBackup(dir, key);
    // The staging folder, as a killed restore would leave it, ignores itself: nothing in it is ever added.
    mkdirSync(join(into, ".private.restoring-dead"));
    writeFileSync(join(into, ".private.restoring-dead/.gitignore"), "*\n");
    writeFileSync(join(into, ".private.restoring-dead/vault.json"), "WRAPPED-KEYS");
    execFileSync("git", ["add", "-A"], { cwd: into });
    assert.equal(execFileSync("git", ["status", "--porcelain"], { cwd: into, encoding: "utf8" }).includes("vault.json"), false);
    assert.match(readFileSync(new URL("../structure/gitignore", import.meta.url), "utf8"), /\.private\.restoring-\*/);
    restoreBackup(file, into, { passcode: "correct horse battery" });
    assert.ok(!readdirSync(into).some((f) => f.startsWith(".private.restoring") && f !== ".private.restoring-dead"), "a finished restore leaves no staging of its own");
  });

  it("L11: a pipe, a hard link, and a linked private/ each stop the backup, and none hangs it", () => {
    const a = vault();
    execFileSync("mkfifo", [join(a.dir, "private/media-fifo")]);
    mkdirSync(join(a.dir, "private/media"), { recursive: true });
    execFileSync("mkfifo", [join(a.dir, "private/media/pipe")]);
    assert.throws(() => makeBackup(a.dir, a.key), /plain file/);
    const b = vault();
    mkdirSync(join(b.dir, "private/media"), { recursive: true });
    const outside = join(tmp("gate-outside"), "x");
    writeFileSync(outside, "SOMEONE-ELSE");
    linkSync(outside, join(b.dir, "private/media/linked"));
    assert.throws(() => makeBackup(b.dir, b.key), /hard link/);
    const c = vault();
    const real = join(tmp("gate-real-private"), "private");
    execFileSync("cp", ["-r", join(c.dir, "private"), real]);
    execFileSync("rm", ["-rf", join(c.dir, "private")]);
    symlinkSync(real, join(c.dir, "private"));
    assert.throws(() => makeBackup(c.dir, c.key), VaultError);
  });
});
