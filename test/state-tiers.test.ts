/**
 * Independent privacy attack, finding 1 (2026-12-18): /desk/api/state handed every
 * session everything. Each tier now sees only the Both Stand entries
 * visitors could see. Marker strings planted in an unreleased pair, a sealed
 * pair and a pair resting on a private record must not appear in a family,
 * operator or paired-phone read. (The appraiser's way in is off: register.test.ts.)
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { passkey, passkeySignIn, pairPhone } from "./admin/authenticator.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const M = { privRecord: "ZXQ-PRIVREC-5501", unreleased: "ZXQ-UNRELEASED-5502", sealed: "ZXQ-SEALEDPAIR-5503", history: "ZXQ-HISTORY-5504", citing: "ZXQ-CITING-5505", pubPair: "Public pair stays visible" };
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");

describe("every tier's read of the desk hides what the owner keeps private", () => {
  let b: Box;
  let dir: string;
  let owner: ReturnType<typeof client>;
  const read = async (c: ReturnType<typeof client>) => JSON.stringify((await c.req("state")).body);
  const login = async (pass: string) => { const c = client(b.url); assert.equal((await c.req("login", { passcode: pass, name: "T" })).status, 200); return c; };
  const sees = (t: string) => Object.entries(M).filter(([k, v]) => k !== "pubPair" && t.includes(v)).map(([k]) => k);

  before(async () => {
    dir = freshMuseum("state-tiers");
    write(dir, "src/model/records/r-0001.json", { id: "r-0001", kind: "document", title: "A public record", held: true, status: "verified", passages: [{ id: "p1", text: "Open words." }] });
    write(dir, "src/model/records/r-0002.json", { id: "r-0002", kind: "document", title: M.privRecord, held: true, status: "verified", visibility: "private", passages: [{ id: "p1", text: `Words of ${M.privRecord}.` }] });
    write(dir, "src/model/both-stand/pub.json", { id: "pub", title: M.pubPair, claim_a: { span: "r-0001#p1", quote: "Open" }, claim_b: { span: "r-0001#p1", quote: "words" }, status: "standing", opened_by: "A", opened_on: "2026-12-16", released: true });
    write(dir, "src/model/both-stand/unrel.json", { id: "unrel", title: M.unreleased, claim_a: { span: "r-0001#p1", quote: "Open" }, claim_b: { span: "r-0001#p1", quote: "words" }, status: "standing", opened_by: "A", opened_on: "2026-12-16", released: false, history: [{ on: "2026-12-16", by: "A", change: "opened", note: M.history }] });
    write(dir, "src/model/both-stand/seal.json", { id: "seal", title: M.sealed, claim_a: { span: "r-0001#p1", quote: "Open" }, claim_b: { span: "sealed:cr-abcdef123456" }, sealed_sides: ["b"], status: "standing", opened_by: "A", opened_on: "2026-12-16", released: false });
    write(dir, "src/model/both-stand/onpriv.json", { id: "onpriv", title: "On a private record", claim_a: { span: "r-0001#p1", quote: "Open" }, claim_b: { span: "r-0002#p1", quote: M.privRecord }, status: "standing", opened_by: "A", opened_on: "2026-12-16", released: true });
    write(dir, "src/data/corrections/c-0001.json", { id: "c-0001", target: "r-0002#p1", kind: "name", proposed_text: M.citing, reason: "x", proposed_by: "machine", date: "2026-12-16", status: "proposed" });
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    g("init", "-q"); g("add", "-A"); g("commit", "-qm", "fixture");
    b = await box(dir, tmp("state-tiers-state"));
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    for (const t of ["family", "operator"]) assert.equal((await owner.req("tier-set", { tier: t, passcode: `${t} passcode ok` })).status, 200);
  });
  after(() => b.server.close());

  it("control: the owner at the laptop sees everything", async () => {
    const t = await read(owner);
    assert.deepEqual(sees(t).sort(), ["citing", "history", "privRecord", "sealed", "unreleased"].sort());
    assert.ok(t.includes("onpriv"));
  });
  const PAIRS = ["unreleased", "sealed", "history"];
  for (const tier of ["family", "operator"]) {
    it(`${tier}: no unreleased or sealed pair, not even its sealed reference (state endpoint bypass)`, async () => {
      const t = await read(await login(`${tier} passcode ok`));
      assert.deepEqual(sees(t).filter((k) => PAIRS.includes(k)), [], `${tier} was shown ${sees(t).join(", ")}`);
      assert.ok(!t.includes("sealed:cr-abcdef123456"));
    });
  }
  it("private records are the owner's by default: family and operator get none of them, nor what cites them, until the owner allows that way in (private records to other tiers)", async () => {
    for (const tier of ["family", "operator"]) {
      const t = await read(await login(`${tier} passcode ok`));
      assert.deepEqual(sees(t), [], `${tier} was shown ${sees(t).join(", ")}`);
      assert.ok(!t.includes("onpriv"));
    }
  });
  it("the owner can allow a way in, which then sees the records (not the unreleased entries), and take it back; no one else can change it", async () => {
    assert.equal((await owner.req("register-private-share", { tier: "family", on: true, passcode: "owner passcode ok" })).status, 200);
    const fam = await login("family passcode ok");
    const t = await read(fam);
    assert.ok(t.includes(M.privRecord), "allowed: the family reads the private record");
    assert.deepEqual(sees(t).filter((k) => ["unreleased", "sealed", "history"].includes(k)), [], "but never an unreleased entry");
    assert.equal((await owner.req("register-private-share", { tier: "family", on: false })).status, 200);
    assert.ok(!(await read(fam)).includes(M.privRecord), "taken back");
    const op = await login("operator passcode ok");
    assert.ok((await op.req("register-private-share", { tier: "operator", on: true, passcode: "owner passcode ok" })).status >= 400, "an operator can't allow itself");
    assert.ok((await fam.req("register-private-share", { tier: "family", on: true, passcode: "owner passcode ok" })).status >= 400);
    assert.ok(!(await read(op)).includes(M.privRecord));
  });
  it("family and operator still see what is released and public", async () => {
    for (const tier of ["family", "operator"]) {
      const t = await read(await login(`${tier} passcode ok`));
      assert.ok(t.includes(M.pubPair), `${tier} sees the released pair`);
      assert.ok(t.includes("A public record"));
    }
  });
  it("a paired phone gets the same limited read, not the owner's (a device session)", async () => {
    const named = b.url.replace("127.0.0.1", "localhost");
    const w = (await owner.req("pair-open", {})).body;
    const phone = client(named);
    const key = passkey();
    const paired = await pairPhone(phone, named, w.code, "Pixel", key);
    assert.equal(paired.status, 200, JSON.stringify(paired.body));
    const again = client(named);
    assert.equal((await passkeySignIn(again, named, key)).status, 200);
    const s = (await again.req("state")).body;
    assert.equal(s.device, true);
    const t = JSON.stringify(s);
    assert.deepEqual(sees(t).filter((k) => PAIRS.includes(k)), [], `the phone was shown ${sees(t).join(", ")}`);
    assert.ok(t.includes(M.pubPair));
    assert.ok(!t.includes(M.privRecord) && !t.includes(M.citing), "a paired phone gets no private record, nor anything that cites one (Shuck, 2026-12-19)");
    assert.ok(!s.records.some((r: { id: string }) => r.id === "r-0002"), "a stub is not a record: it is not in the records, so it is counted nowhere");
    // The phone count finding (2026-12-21): no private count, ids or kinds reach a paired phone (Shuck, 2026-12-19).
    assert.deepEqual(s.privateStub.records, [], "it is told nothing of a private record it did not photograph itself");
    assert.equal(s.privateStub.count, undefined, "no private count");
    assert.ok(!t.includes("r-0002"), "the private record's id is nowhere in the phone's view");
    assert.ok(!(await owner.req("state")).body.privateStub, "the owner at the laptop has no stub: it sees the records");
    // Nothing private opens on the phone: not the register, not a private photograph, not a backup, not a report.
    const reg = await again.req("register?id=r-0002");
    assert.ok(reg.status === 403 || reg.body.stub === true, JSON.stringify(reg.body));
    assert.deepEqual(reg.body.register?.fields ?? {}, {});
    assert.equal((await again.req("media?path=private/media/r-0002.jpg")).status, 404);
    assert.equal((await again.req("backup")).status, 403);
    assert.equal((await again.req("insurance.pdf")).status, 403);
    assert.equal((await again.req("locations")).status, 403);
    assert.equal((await again.req("register-set", { id: "r-0002", name: "x", value: "y" })).status, 403);
    assert.equal((await again.req("audit-anchor-now", {})).status, 403, "a phone can't take an anchor");
    assert.equal((await again.req("audit-check", { anchor: "MWANCHOR1.x" })).status, 403, "nor check one");
  });
});
