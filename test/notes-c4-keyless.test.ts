/**
 * The notes gate fails closed without the key (Andrew, 2026-12-21, relayed by the designers; Build's map-pass finding C4). While a vault
 * exists, the sealed words (what was read off photographs, the names of people in them, the private register) open only with its key. A
 * session without it (the operator; a phone signed in with its passkey alone) can't be judged against them, so it gets no free text at
 * all: a record's notes, an entity's notes, a question, an evidence note, a Both Stand entry's history and its settling note. A session
 * holding the key is judged as before. Each attack is named. Data: SYNTHETIC (made-up names and words).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { writeState } from "../src/faces.ts";
import { passkey, passkeySignIn, pairPhone } from "./admin/authenticator.ts";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
/** A person in the photographs: a sealed word, which only the key opens. */
const FACE = "Thaddeus Wrenfield";
/** Free text that names nothing private: a session with the key is still sent it. */
const PLAIN = "Swept out the loft on a dry morning.";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });
const v = { rights_holder: "unknown", held: true, status: "verified", credit: "" };

describe("notes gate, no key: a session that can't open the sealed words gets no free text (Andrew, 2026-12-21)", () => {
  let b: Box;
  let owner: ReturnType<typeof client>;
  let dir: string;
  const texts = () => [FACE, PLAIN];

  before(async () => {
    dir = freshMuseum("notes-c4");
    // Every kind of free text, hand-written and committed, each naming the person in the photographs; and one plain note.
    write(dir, "src/model/records/r-0001.json", { ...v, id: "r-0001", kind: "document", title: "Mill ledger", passages: [{ id: "p1", text: "Wages paid in 1931." }], notes: [{ date: "2026-12-21", note: `${FACE} kept this ledger.` }] });
    write(dir, "src/model/records/r-0002.json", { ...v, id: "r-0002", kind: "document", title: "Mill photograph", passages: [{ id: "p1", text: "The mill in snow." }], notes: [{ date: "2026-12-21", note: PLAIN }] });
    write(dir, "src/model/entities/mill.json", { id: "5a3c00c4", slug: "mill", kind: "place", label: "The mill", anchors: ["r-0001"], notes: [{ date: "2026-12-21", note: `${FACE} ran it.` }] });
    write(dir, "src/model/questions/who-kept-it.json", { id: "who-kept-it", title: `Did ${FACE} keep the ledger?`, what_we_know: "x", what_we_dont: "x", what_might_answer_it: "x", evidence_needed: "x", last_known_source: ["r-0001"], status: "open", curator: "t", date: "2026-12-21" });
    write(dir, "src/model/evidence.json", [{ id: "ev-c4a", claim: { span: "r-0001#p1", quote: "Wages" }, record: "r-0002", type: "supports", note: `As ${FACE} said.`, curator: "t", date: "2026-12-21" }]);
    mkdirSync(join(dir, "src/model/both-stand"), { recursive: true });
    write(dir, "src/model/both-stand/bs-pub.json", { id: "bs-pub", title: "When the mill opened", claim_a: { span: "r-0001#p1", quote: "Wages" }, claim_b: { span: "r-0002#p1", quote: "snow" }, status: "settled", settled_note: `${FACE} settled it.`, opened_by: "A", opened_on: "2026-12-16", released: true, history: [{ on: "2026-12-16", by: "A", change: "opened", note: `Opened after ${FACE} wrote.` }] });
    git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "fixture");
    b = await box(dir, tmp("notes-c4-state"));
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    writeState(dir, { v: 1, threshold: 0.5, people: [{ id: "p-1", name: FACE }], assigned: {}, apart: [], dismissed: [], decisions: [], tunedAt: 0, log: [] });
    for (const t of ["family", "operator"]) assert.equal((await owner.req("tier-set", { tier: t, passcode: `${t} passcode ok` })).status, 200);
  });
  after(() => b?.server.close());

  it("control: the owner at the laptop is sent every note", async () => {
    const s = JSON.stringify((await owner.req("state")).body);
    for (const t of texts()) assert.ok(s.includes(t), `the owner's read lacks "${t}"`);
  });

  it("attack (operator, no key): no free text at all, the plain note included; the rows themselves stay", async () => {
    const c = client(b.url);
    assert.equal((await c.req("login", { passcode: "operator passcode ok", name: "O" })).status, 200);
    const body = (await c.req("state")).body;
    const s = JSON.stringify(body);
    for (const t of texts()) assert.ok(!s.includes(t), `the operator's read carries "${t}"`);
    assert.ok(!s.includes("settled it") && !s.includes("Opened after"), "a Both Stand settling note or history reaches the operator");
    assert.ok(body.records.length === 2 && body.bothStand.length === 1, "only the free text goes, not the rows");
  });

  it("attack (a phone signed in with its passkey alone, no key): no free text at all", async () => {
    const named = b.url.replace("127.0.0.1", "localhost");
    const w = (await owner.req("pair-open", {})).body;
    const key = passkey();
    assert.equal((await pairPhone(client(named), named, w.code, "Pixel", key)).status, 200);
    const phone = client(named);
    assert.equal((await passkeySignIn(phone, named, key)).status, 200);
    const s = JSON.stringify((await phone.req("state")).body);
    for (const t of texts()) assert.ok(!s.includes(t), `the phone's read carries "${t}"`);
    // The shareable copy it asks for: the same rule, every file.
    const r = await phone.req("export?shareable=1");
    assert.equal(r.status, 200, "the phone may take the shareable copy");
    const at = tmp("notes-c4-copy");
    writeFileSync(join(at, "x.tar.gz"), Buffer.from(r.body as ArrayBuffer));
    mkdirSync(join(at, "out"));
    execFileSync("tar", ["-xzf", join(at, "x.tar.gz"), "-C", join(at, "out")]);
    const g = spawnSync("grep", ["-rl", "-e", FACE, "-e", PLAIN, join(at, "out")], { encoding: "utf8" });
    assert.ok(g.status === 0 || g.status === 1, `grep failed: ${g.stderr}`);
    const all = g.stdout.trim();
    assert.equal(all, "", `the phone's copy carries free text: ${all}`);
  });

  it("control (the family, holding the key): judged as before: the sealed name is withheld, the plain note is sent", async () => {
    const c = client(b.url);
    assert.equal((await c.req("login", { passcode: "family passcode ok", name: "F" })).status, 200);
    const s = JSON.stringify((await c.req("state")).body);
    assert.ok(!s.includes(FACE), "the family's read carries the sealed name");
    assert.ok(s.includes(PLAIN), "the family, holding the key, should still get a plain note");
  });

  it("control: the files are untouched; the gate only decides what is sent", () => {
    assert.ok(readFileSync(join(dir, "src/model/records/r-0002.json"), "utf8").includes(PLAIN));
  });
});
