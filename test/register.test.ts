/**
 * The private register at the desk, against the acceptance checks: wrong
 * passcode fails closed; the recovery code restores access on a copy; the
 * audit log never holds a value; each tier gets what it should and nothing
 * more; the desk locks when left; nothing private reaches the repository,
 * public/, or the slice in any visibility state, show-then-hide included.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { hashOf } from "../src/serve/auth.ts";
import { freshMuseum, MW, run, tmp, claimedIds } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const SECRETS = ["48000", "52000", "Fireproof safe", "Leave it to Anna", "Bought from Hal", "PSA-CERT-998877", "7321"];
/** A SHA-256 is exactly 64 hex characters standing alone: a secret never is one, but its digits can sit inside one by chance. (Only whole 64-character runs: a secret beside a run of digits is still seen.) */
const scrub = (t: string) => t.replace(/(?<![0-9a-z])[0-9a-f]{64}(?![0-9a-z])/gi, "");
const leaks = (t: string) => SECRETS.filter((s) => scrub(t).includes(s));
const fx = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/angie/${n}`, import.meta.url)));
const walk = (d: string): string[] => (existsSync(d) ? readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)])) : []);

describe("the private register", () => {
  let ITEM = ""; // the first item: its ID random (Shuck, 2026-12-21), so read from the claims
  let dir: string;
  let b: Box;
  let c: ReturnType<typeof client>;
  let recovery = "";
  let state = "";
  /** An appraiser passcode as an earlier version left it in the desk's own file. */
  const oldAppraiser = (passcode: string) => {
    const file = join(state, "desk.json"), before = readFileSync(file, "utf8"), was = JSON.parse(before), salt = "ab".repeat(16);
    writeFileSync(file, JSON.stringify({ ...was, tiers: { ...was.tiers, appraiser: { salt, hash: hashOf(passcode, salt) } } }));
    return { file, before };
  };
  const as = async (passcode: string, name = "T") => {
    const x = client(b.url);
    const r = await x.req("login", { passcode, name });
    return { x, r };
  };

  before(async () => {
    dir = freshMuseum("register");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_policy: "strip" }, null, 2) + "\n");
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    g("init", "-q");
    g("add", "-A");
    g("commit", "-qm", "a collector museum");
    state = tmp("register-state");
    b = await box(dir, state);
    c = client(b.url);
    const first = await c.req("setup", { code: b.setupCode, passcode: "owner passcode ok", name: "Owner" });
    recovery = first.body.recovery;
    const up = await c.upload("aaaaaaaaaaaa", "front.jpg", fx("plate-01.jpg"));
    assert.equal(up.status, 200);
    assert.equal((await c.req("ingest", { intake: "aaaaaaaaaaaa" })).body.ok, true);
    ITEM = claimedIds(dir)[0];
  });
  after(() => b.server.close());

  it("a collection's vault is made when the owner first signs in, and the recovery code is shown once, in the same breath", async () => {
    assert.match(recovery, /^([A-Z2-9]{4}-){5}[A-Z2-9]{4}$/);
    assert.equal((await c.req("vault-init", { passcode: "owner passcode ok" })).status, 409, "already on");
    assert.equal((await client(b.url).req(`register?id=${ITEM}`)).status, 401);
    const again = await as("owner passcode ok");
    assert.equal(again.r.body.recovery, undefined, "the code is never shown a second time");
  });

  it("the owner keeps private fields, provenance, condition and values, and only the pack's private fields", async () => {
    assert.equal((await c.req("register-set", { id: ITEM, name: "purchase_price", value: "48000" })).status, 200);
    assert.equal((await c.req("register-set", { id: ITEM, name: "player", value: "x" })).status, 422, "a public field isn't the register's");
    assert.equal((await c.req("register-set", { id: ITEM, name: "purchase_price", value: "lots" })).status >= 400, true);
    assert.equal((await c.req("register-set", { id: ITEM, name: "location", value: "L-0099" })).status, 422);
    assert.equal((await c.req("location-save", { name: "Fireproof safe", detail: "Study, left wall" })).status, 200);
    assert.equal((await c.req("register-set", { id: ITEM, name: "location", value: "L-0001" })).status, 200);
    assert.equal((await c.req("register-set", { id: ITEM, name: "estate_note", value: "Leave it to Anna" })).status, 200);
    assert.equal((await c.req("register-set", { id: ITEM, name: "never_sell", value: "true" })).status, 200);
    assert.equal((await c.req("register-add", { id: ITEM, list: "provenance", entry: { date: "1999-05-01", counterparty: "Bought from Hal", price: 7321 } })).status, 200);
    assert.equal((await c.req("register-add", { id: ITEM, list: "condition", entry: { date: "2026-01-02", note: "Corners sharp" } })).status, 200);
    assert.equal((await c.req("register-add", { id: ITEM, list: "values", entry: { date: "2026-02-01", amount: 52000, basis: "auction comps" } })).status, 200);
    assert.equal((await c.req("register-add", { id: ITEM, list: "values", entry: { date: "nope", amount: 1 } })).status, 400);
    const got = (await c.req(`register?id=${ITEM}`)).body;
    assert.equal(got.register.fields.current_value, 52000, "the newest value is the current one");
    assert.equal(got.register.fields.purchase_price, 48000);
    assert.equal(got.register.provenance[0].id, "t-0001");
    const places = (await c.req("locations")).body;
    assert.deepEqual(places.locations[0].items, [ITEM]);
  });

  it("nothing private is in the repository, on disk in the clear, or in the slice, in any visibility state, show-then-hide included", async () => {
    const leaks = () => {
      const files = [...walk(join(dir, "src")), ...walk(join(dir, "public")), ...walk(join(dir, "meta")), ...walk(join(dir, "private/register")), join(dir, "private/vault.json"), join(dir, "private/audit.log")];
      const tracked = execFileSync("git", ["ls-files"], { cwd: dir, encoding: "utf8" }).split("\n").filter(Boolean).map((f) => join(dir, f));
      const found: string[] = [];
      for (const f of new Set([...files, ...tracked])) {
        if (!existsSync(f) || /\.(jpe?g|png|webp)$/.test(f)) continue;
        const text = readFileSync(f, "utf8");
        for (const s of SECRETS) if (scrub(text).includes(s)) found.push(`${f.replace(dir, "")} has ${s}`);
      }
      return found;
    };
    assert.deepEqual(leaks(), [], "while private");
    for (const v of ["public", "public-no-value", "private"]) {
      assert.equal((await c.req("visibility", { id: ITEM, visibility: v })).status, 200);
      assert.deepEqual(leaks(), [], `after setting ${v}`);
    }
    assert.equal(run(dir, "scripts/check-model.ts").code, 0);
  });

  it("the audit log says who, when and what kind, and never a value; the chain is intact", async () => {
    const a = (await c.req("audit")).body;
    assert.equal(a.intact, true);
    const kinds = new Set(a.entries.map((e: { action: string }) => e.action));
    for (const k of ["vault-created", "register-set", "register-add", "read-register"]) assert.ok(kinds.has(k), k);
    assert.ok(a.entries.every((e: { who: string; t: string; tier: string }) => e.who && e.t && e.tier));
    const raw = readFileSync(join(dir, "private/audit.log"), "utf8");
    for (const s of SECRETS) assert.ok(!scrub(raw).includes(s), `the audit log has ${s}`);
  });

  it("tiers: the operator never reaches values; the family reads and never writes, and sees the estate note only once released; the appraiser's way in is off", async () => {
    for (const [tier, pass] of [["family", "family passcode ok"], ["operator", "operator passcode ok"]]) assert.equal((await c.req("tier-set", { tier, passcode: pass })).status, 200, tier);
    assert.equal((await c.req("tier-set", { tier: "operator", passcode: "family passcode ok" })).status, 409, "one passcode, one door");

    const op = await as("operator passcode ok", "Op");
    assert.equal(op.r.status, 200);
    assert.equal((await op.x.req("state")).status, 200);
    for (const p of [`register?id=${ITEM}`, "locations", "audit", "backup", "vault"]) assert.equal((await op.x.req(p)).status, 403, `operator ${p}`);
    for (const p of ["both-stand-release", "both-stand-migrate", "tools-update", "both-stand-agenda"]) assert.equal((await op.x.req(p, { id: "x", released: true })).status, 403, `the operator may not publish or change tools: ${p}`);
    assert.equal((await op.x.req("register-set", { id: ITEM, name: "purchase_price", value: "1" })).status, 403);
    assert.equal((await op.x.req("keep-confirmed", {})).status !== 403, true, "the operator still does the archive's work");

    // r-0001 ends the previous test private: the family reads its register only once the owner allows that (overseer gate recheck H1).
    assert.equal((await c.req("register-private-share", { tier: "family", on: true, passcode: "owner passcode ok" })).status, 200);
    const fam = await as("family passcode ok", "Anna");
    assert.equal(fam.r.status, 200);
    const seen = (await fam.x.req(`register?id=${ITEM}`)).body.register;
    assert.equal(seen.fields.purchase_price, 48000);
    assert.equal(seen.fields.estate_note, undefined, "the estate note is the owner's until released");
    assert.equal((await fam.x.req("register-set", { id: ITEM, name: "purchase_price", value: "1" })).status, 403);
    assert.equal((await fam.x.req("visibility", { id: ITEM, visibility: "public" })).status, 403);
    assert.equal((await fam.x.req("audit")).status, 403);
    assert.equal((await c.req("register-release", { id: ITEM })).status, 200);
    assert.equal((await fam.x.req(`register?id=${ITEM}`)).body.register.fields.estate_note, "Leave it to Anna");

    // The appraiser's way in gave the whole register (S1): none can be set, and one an earlier version set opens nothing.
    assert.equal((await c.req("tier-set", { tier: "appraiser", passcode: "appraiser passcode ok" })).status, 403);
    const { file, before } = oldAppraiser("appraiser passcode ok");
    const ap = await as("appraiser passcode ok", "Appraiser");
    assert.equal(ap.r.status, 403);
    assert.equal(ap.r.body.refusal, "Wrong passcode.", "nothing says it was ever right");
    for (const p of ["state", "insurance.pdf", `register?id=${ITEM}`, "locations", "audit"]) assert.equal((await ap.x.req(p)).status, 401, `appraiser ${p}`);
    writeFileSync(file, before);
  });

  it("the insurance report: the owner alone gets a real PDF with values; estate notes stay out; it is audited", async () => {
    const pdf = async (x: ReturnType<typeof client>) => x.req("insurance.pdf");
    const mine = await pdf(c);
    assert.equal(mine.status, 200);
    const bytes = Buffer.from(mine.body as ArrayBuffer);
    assert.equal(bytes.subarray(0, 5).toString(), "%PDF-");
    assert.match(bytes.subarray(-6).toString(), /%%EOF/);
    const text = bytes.toString("latin1");
    for (const w of ["Insured for", "$52,000.00", "Fireproof safe", "Bought from Hal"]) assert.ok(text.includes(w), `the report lacks ${w}`);
    assert.ok(!text.includes("Leave it to Anna"), "the estate note is not the insurer's business");
    assert.ok(!text.includes("never sell"), "nor is the never-sell flag");
    const info = spawnSync("pdfinfo", ["-"], { input: bytes, encoding: "utf8" });
    if (info.status === 0) assert.match(info.stdout, /Pages:\s+1/);
    for (const who of ["family passcode ok", "operator passcode ok"]) assert.equal((await pdf((await as(who)).x)).status, 403, who);
    assert.equal((await pdf(client(b.url))).status, 401);
    const log = (await c.req("audit")).body.entries.filter((e: { action: string }) => e.action === "insurance-report");
    assert.ok(log.length >= 1 && log.every((e: { tier: string }) => e.tier === "owner"));
  });

  it("attack: a report to hand to an appraiser has only the items picked, and no value, place, number, past owner or record ID", async () => {
    const got = await c.req(`insurance.pdf?items=${ITEM}`);
    assert.equal(got.status, 200);
    const text = Buffer.from(got.body as ArrayBuffer).toString("latin1");
    assert.ok(text.startsWith("%PDF-") && text.includes("Items for appraisal") && text.includes("1 item."), "a real report, of one item");
    for (const w of [...SECRETS, "Insured for", "Total insured", "Fireproof safe", "Study, left wall", "Bought from Hal", "Corners sharp", "Leave it to Anna", "Kept at", ITEM]) assert.ok(!text.includes(w), `the report to share has ${w}`);
    assert.doesNotMatch(text, /\([^()\n]*\$\d[^()\n]*\) Tj/, "no sum of money in its words");
    assert.equal((await c.req("insurance.pdf?items=")).status, 400, "nothing picked is not everything");
    assert.equal((await c.req("insurance.pdf?items=,")).status, 400);
    assert.equal((await c.req(`insurance.pdf?items=${ITEM},r-9999`)).status, 404);
    for (const who of ["family passcode ok", "operator passcode ok"]) assert.equal((await (await as(who)).x.req(`insurance.pdf?items=${ITEM}`)).status, 403, who);
    const log = (await c.req("audit")).body.entries.filter((e: { action: string }) => e.action === "report-shared");
    assert.deepEqual(log.map((e: { item: string }) => e.item), [ITEM], "each item shared is noted, once");
  });

  it("backup: the sealed file restores into a fresh clone and the collection opens with the passcode; without a way in it reveals nothing", async () => {
    const got = await c.req("backup");
    assert.equal(got.status, 200);
    const file = join(tmp("register-backup"), "mine.mwbackup");
    writeFileSync(file, Buffer.from(got.body as ArrayBuffer));
    const raw = readFileSync(file).toString("latin1");
    for (const w of [...SECRETS, "purchase_price"]) assert.ok(!scrub(raw).includes(w), `the backup shows ${w}`);
    assert.equal((await client(b.url).req("backup")).status, 401);
    assert.equal((await (await as("family passcode ok")).x.req("backup")).status, 403);

    const fresh = join(tmp("register-fresh"), "m");
    execFileSync("git", ["clone", "-q", dir, fresh]);
    assert.equal(existsSync(join(fresh, "private")), false, "a clone brings no private files");
    const mw = (env: Record<string, string>) => spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", MW, "restore", file, "--into", fresh], { env: { ...process.env, ...env }, encoding: "utf8" });
    const bad = mw({ MW_PASSCODE: "not the passcode" });
    assert.notEqual(bad.status, 0);
    assert.equal(existsSync(join(fresh, "private")), false, "a refused restore wrote nothing");
    assert.equal(mw({ MW_PASSCODE: "owner passcode ok" }).status, 0);

    const b4 = await box(fresh, tmp("register-fresh-state"));
    try {
      const x = client(b4.url);
      await x.req("setup", { code: b4.setupCode, passcode: "owner passcode ok", name: "Owner" });
      const reg = (await x.req(`register?id=${ITEM}`)).body.register;
      assert.equal(reg.fields.purchase_price, 48000);
      assert.equal((await x.req(`media?path=private/media/${ITEM}.jpg`)).status, 200, "the photographs came back too");
      assert.equal((await x.req("audit")).body.intact, true);
    } finally {
      b4.server.close();
    }
  });

  it("a wrong passcode fails closed: no session, no key", async () => {
    const bad = await as("owner passcode wrong");
    assert.equal(bad.r.status, 403);
    assert.equal((await bad.x.req(`register?id=${ITEM}`)).status, 401);
  });

  it("on a copy with a fresh desk, the recovery code restores access, and the old passcode is gone", async () => {
    const b2 = await box(dir, tmp("register-copy-state"));
    try {
      const c2 = client(b2.url);
      await c2.req("setup", { code: b2.setupCode, passcode: "a different passcode", name: "New" });
      assert.equal((await c2.req(`register?id=${ITEM}`)).status, 423, "a new desk passcode opens no vault");
      const x = client(b2.url);
      assert.equal((await x.req("recover", { code: "AAAA-AAAA-AAAA-AAAA-AAAA-AAAA", passcode: "recovered passcode", name: "R" })).status, 403);
      assert.equal((await x.req("recover", { code: recovery.toLowerCase(), passcode: "recovered passcode", name: "R" })).status, 200);
      assert.equal((await x.req(`register?id=${ITEM}`)).body.register.fields.purchase_price, 48000);
      const again = client(b2.url);
      assert.equal((await again.req("login", { passcode: "recovered passcode", name: "R" })).status, 200);
      assert.equal((await again.req(`register?id=${ITEM}`)).status, 200, "the new passcode opens the vault");
    } finally {
      b2.server.close();
    }
  });

  it("the desk locks when left alone, and a lock forgets the key", async () => {
    const b3 = await box(dir, tmp("register-idle"), { idleMs: 150 });
    try {
      const x = client(b3.url);
      await x.req("setup", { code: b3.setupCode, passcode: "idle passcode ok", name: "I" });
      assert.equal((await x.req("state")).status, 200);
      await new Promise((r) => setTimeout(r, 300));
      assert.equal((await x.req("state")).status, 401);
    } finally {
      b3.server.close();
    }
  });
});

describe("the leak check itself", () => {
  it("is not fooled by a hash that happens to contain a secret's digits, and still catches a real one", () => {
    const line = JSON.stringify({ action: "read-register", hash: "ab7321" + "c".repeat(58), prev: "7321" + "0".repeat(60) });
    assert.deepEqual(leaks(line), []);
    assert.deepEqual(leaks('{"note":"price 7321"}'), ["7321"]);
    assert.deepEqual(leaks(`${"a".repeat(40)} 48000`), ["48000"]);
    assert.deepEqual(leaks("0".repeat(40) + "7321"), ["7321"], "a secret at the end of a long run of digits is seen (it is not a 64-character hash)");
    assert.deepEqual(leaks(JSON.stringify({ input_hash: "d".repeat(5) + "7321" + "e".repeat(55), bytes_hashes: ["7321" + "1".repeat(60)] })), [], "other hash fields too");
  });
});
