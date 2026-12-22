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
const NAME = "Quintavelle Orrimore";
const ALIAS = "Aunt Qvo";
const v = { rights_holder: "unknown", held: true, status: "verified", credit: "" };
const write = (dir: string, p: string, d: unknown) => writeFileSync(join(dir, p), JSON.stringify(d, null, 2) + "\n");

describe("MW-OVS-035 (draft) a person only a private record names stays out of limited Desk reads", () => {
  let b: Box;
  let owner: ReturnType<typeof client>;
  before(async () => {
    const dir = freshMuseum("ovs035");
    write(dir, "src/model/records/r-0001.json", { ...v, id: "r-0001", kind: "document", title: "Open letter", passages: [{ id: "p1", text: "Open words by Mara." }] });
    write(dir, "src/model/records/r-0002.json", { ...v, visibility: "private", id: "r-0002", kind: "document", title: "Diary", passages: [{ id: "p1", text: `${NAME}, called ${ALIAS}, kept the deed.` }] });
    write(dir, "src/model/entities/quintavelle.json", { id: "5a3c0009", slug: "quintavelle", kind: "person", label: NAME, anchors: ["r-0002"], aliases: [{ name: ALIAS, sources: ["r-0002"] }] });
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    g("init", "-q"); g("add", "-A"); g("commit", "-qm", "fixture");
    b = await box(dir, tmp("ovs035-state"));
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    for (const t of ["family", "operator"]) await owner.req("tier-set", { tier: t, passcode: `${t} passcode ok` });
  });
  after(() => b?.server.close());

  it("control: the owner at the laptop sees the person", async () => {
    assert.ok(JSON.stringify((await owner.req("state")).body).includes(NAME));
  });
  for (const t of ["family", "operator"]) {
    it(`${t}: neither the name nor the alias`, async () => {
      const c = client(b.url);
      assert.equal((await c.req("login", { passcode: `${t} passcode ok`, name: "T" })).status, 200);
      const s = JSON.stringify((await c.req("state")).body);
      assert.ok(!s.includes(NAME) && !s.includes(ALIAS), `${t} read carries the person`);
    });
  }
  it("paired phone: neither the name nor the alias", async () => {
    const named = b.url.replace("127.0.0.1", "localhost");
    const w = (await owner.req("pair-open", {})).body;
    const key = passkey();
    assert.equal((await pairPhone(client(named), named, w.code, "Pixel", key)).status, 200);
    const phone = client(named);
    assert.equal((await passkeySignIn(phone, named, key)).status, 200);
    const s = JSON.stringify((await phone.req("state")).body);
    assert.ok(!s.includes(NAME) && !s.includes(ALIAS), "the phone read carries the person");
  });
});

// Build's addition (the designers' assertions above are kept as sent): an entity with a shown anchor too keeps only what the shown
// records spell. Its label, which only the private record spells, gives way to an alias the shown record spells; an alias resting only
// on the private record goes. Data: SYNTHETIC.
describe("MW-OVS-035 (draft) attack: a person a shown record also names is sent only under the names the shown records spell", () => {
  let b: Box;
  let owner: ReturnType<typeof client>;
  const LABEL = "Severin Haldane-Oakes";
  const SHOWN_ALIAS = "Uncle Sev";
  const HIDDEN_ALIAS = "Sevvy Ironhand";
  before(async () => {
    const dir = freshMuseum("ovs035b");
    write(dir, "src/model/records/r-0001.json", { ...v, id: "r-0001", kind: "document", title: "Open letter", passages: [{ id: "p1", text: `${SHOWN_ALIAS} came by the mill.` }] });
    write(dir, "src/model/records/r-0002.json", { ...v, visibility: "private", id: "r-0002", kind: "document", title: "Diary", passages: [{ id: "p1", text: `${LABEL}, whom we called ${HIDDEN_ALIAS}.` }] });
    write(dir, "src/model/entities/severin.json", { id: "5a3c000a", slug: "severin", kind: "person", label: LABEL, anchors: ["r-0001", "r-0002"], aliases: [{ name: SHOWN_ALIAS, sources: ["r-0001"] }, { name: HIDDEN_ALIAS, sources: ["r-0002"] }] });
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    g("init", "-q"); g("add", "-A"); g("commit", "-qm", "fixture");
    b = await box(dir, tmp("ovs035b-state"));
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    await owner.req("tier-set", { tier: "family", passcode: "family passcode ok" });
  });
  after(() => b?.server.close());

  it("control: the owner at the laptop sees every name", async () => {
    const s = JSON.stringify((await owner.req("state")).body);
    assert.ok(s.includes(LABEL) && s.includes(SHOWN_ALIAS) && s.includes(HIDDEN_ALIAS));
  });
  it("family: the entity is there, named as the shown record spells it, and nothing only the private record holds", async () => {
    const c = client(b.url);
    assert.equal((await c.req("login", { passcode: "family passcode ok", name: "F" })).status, 200);
    const body = (await c.req("state")).body;
    const s = JSON.stringify(body);
    assert.ok(!s.includes(LABEL) && !s.includes(HIDDEN_ALIAS), "a name only the private record spells is in the family's read");
    const e = (body.entities as { label: string; aliases?: { name: string }[] }[]).find((x) => x.label === SHOWN_ALIAS);
    assert.ok(e, "the entity stays, under the name the shown record spells");
    assert.deepEqual(e!.aliases ?? [], []);
  });
});
