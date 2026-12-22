/**
 * The four findings of the independent retest of main (2026-12-20): links list, a back added to a private item by its id,
 * the guess limit (see passcode-throttle.test.ts), and the audit log's notice. Each test names the attack.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, handleIn, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";
import { readAudit, audit } from "../src/vault.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");

describe("retest findings 1, 2 and 4", () => {
  let b: Box;
  let dir: string;
  let atLaptop = true;
  let owner: ReturnType<typeof client>;
  before(async () => {
    dir = freshMuseum("retest-1220");
    write(dir, "src/model/records/r-0001.json", { id: "r-0001", kind: "document", title: "Public one", held: true, status: "verified", passages: [{ id: "p1", text: "Open words." }] });
    write(dir, "src/model/records/r-0002.json", { id: "r-0002", kind: "object", title: "ZXQ-HIDDEN-TITLE", held: true, status: "verified", visibility: "private", passages: [{ id: "p1", text: "Hidden." }] });
    write(dir, "src/model/records/r-0003.json", { id: "r-0003", kind: "document", title: "Public two", held: true, status: "verified", passages: [{ id: "p1", text: "More open words." }] });
    write(dir, "src/model/links.json", [
      { id: "ln-001", from: "r-0001", to: "r-0003", basis: "same hand", cites: [], curator: "A", date: "2026-12-16" },
      { id: "ln-002", from: "r-0001", to: "r-0002", basis: "ZXQ-LINK-BASIS", cites: [], curator: "A", date: "2026-12-16" },
    ]);
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    g("init", "-q", "-b", "main"); g("add", "-A"); g("commit", "-qm", "fixture");
    b = await box(dir, tmp("retest-1220-state"), { thisComputer: () => atLaptop });
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    await owner.req("tier-set", { tier: "family", passcode: "family passcode ok" });
  });
  after(() => b.server.close());

  it("control: the owner at the laptop sees both links", async () => {
    assert.deepEqual((await owner.req("state")).body.links.map((l: { id: string }) => l.id), ["ln-001", "ln-002"]);
  });

  it("1: the links list gives no link to a private record to the family with sharing off, or to the owner away from the laptop", async () => {
    const fam = client(b.url);
    await fam.req("login", { passcode: "family passcode ok", name: "F" });
    const famLinks = JSON.stringify((await fam.req("state")).body.links);
    assert.ok(!famLinks.includes("ZXQ-LINK-BASIS") && !famLinks.includes("r-0002"), famLinks);
    atLaptop = false;
    try {
      const away = JSON.stringify((await owner.req("state")).body.links);
      assert.ok(!away.includes("ZXQ-LINK-BASIS") && !away.includes("r-0002"), away);
      // Away from the laptop a link is named by its handle, not its ID (Andrew, 2026-12-21: evidence and links too).
      assert.ok(away.includes(await handleIn(b, "ln-001")) && !away.includes("ln-001"), "the public link is still there, by its handle");
    } finally { atLaptop = true; }
  });

  it("2: the owner away from the laptop can't add a back to a private item by naming its id", async () => {
    atLaptop = false;
    try {
      const hidden = await owner.req("ingest", { intake: "abcdef123", attach: "r-0002" });
      const open = await owner.req("ingest", { intake: "abcdef123", attach: "r-0001" });
      assert.equal(hidden.status, 404);
      assert.match(hidden.body.refusal, /No item r-0002/);
      assert.match(open.body.refusal, /No such intake/, "a public id gets past that check, to the intake lookup");
    } finally { atLaptop = true; }
  });

  it("4: a damaged line in the middle of the audit log is counted, so the desk does not say 'intact'", () => {
    const d = freshMuseum("retest-audit");
    audit(d, { who: "A", tier: "owner", action: "one" });
    appendFileSync(join(d, "private/audit.log"), '{"t":"2026-12-19","who":"A","tie\n');
    audit(d, { who: "A", tier: "owner", action: "two" });
    const r = readAudit(d);
    assert.equal(r.torn, 1);
    assert.deepEqual(r.entries.map((e) => e.action), ["one", "two"]);
  });
});
