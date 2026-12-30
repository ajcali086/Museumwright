/**
 * Chief's probes on #118 (2026-12-22), on every surface the notes gate guards: the site build, the box's page check, the desk's note, the
 * desk's push and the shareable copy. A: a look-alike private title beside one genuine Russian or Greek word. C: an unseen character
 * written as a page code without its semicolon, or by a less common name. Each attack is named. Data: SYNTHETIC (made-up names).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, run, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const v = { rights_holder: "unknown", held: true, status: "verified", credit: "", kind: "document" };
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });
const ATTACKS: [string, string][] = [
  ["A: a look-alike word and one genuine Russian word", "Pax \u0421\u043e\u0440\u0435 letter, \u0436\u0438\u0437\u043d\u044c"],
  ["A: a look-alike word and one genuine Greek word", "Pax \u0421\u043e\u0440\u0435 letter, \u03b6\u03c9\u03ae"],
  ["C: &shy without its semicolon", "Pax Co&shype letter"],
  ["C: &#8203 without its semicolon", "Pax Co&#8203pe letter"],
  ["C: &NegativeThinSpace;", "Pax Co&NegativeThinSpace;pe letter"],
];
const CLEAN = "\u0412\u0435\u0440\u0430 \u0436\u0438\u043b\u0430 \u0437\u0434\u0435\u0441\u044c. Soft&shyly, by the mill.";

describe("notes gate: Chief's probes A and C on every surface", () => {
  let dir: string, bare: string;
  let b: Box;
  let owner: ReturnType<typeof client>;
  const commit = (m: string) => { git(dir, "add", "-A"); git(dir, "commit", "-qm", m); };
  before(async () => {
    dir = freshMuseum("unseen-surfaces");
    writeFileSync(join(dir, "src/model/records/r-0001.json"), JSON.stringify({ ...v, id: "r-0001", title: "Mill ledger", passages: [{ id: "p1", text: "Wages paid." }] }, null, 2) + "\n");
    writeFileSync(join(dir, "src/model/records/r-0009.json"), JSON.stringify({ ...v, id: "r-0009", title: "Pax Cope letter", visibility: "private" }, null, 2) + "\n");
    mkdirSync(join(dir, "public"), { recursive: true });
    ATTACKS.forEach(([, t], i) => { writeFileSync(join(dir, `public/attack-${i}.html`), `<p>${t}</p>`); writeFileSync(join(dir, `ATTACK-${i}.md`), `# Mine\n\n${t}\n`); });
    writeFileSync(join(dir, "public/clean.html"), `<p>${CLEAN}</p>`);
    writeFileSync(join(dir, "CLEAN.md"), `${CLEAN}\n`);
    git(dir, "init", "-q", "-b", "main"); commit("fixture");
    bare = join(tmp("unseen-remote"), "r.git"); git(dir, "init", "-q", "--bare", bare);
    b = await box(dir, tmp("unseen-state"));
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    assert.equal((await owner.req("remote", { repo: bare })).body.ok, true);
  });
  after(() => b?.server.close());

  ATTACKS.forEach(([name, text], i) => {
    it(`attack at the box and the desk: ${name}`, async () => {
      assert.equal((await fetch(`${b.url}/attack-${i}.html`)).status, 404, "the page isn't served");
      assert.equal((await owner.req("note", { id: "r-0001", note: `Seen with ${text}.` })).status, 409, "the note is refused");
    });
  });
  it("attack: the build stops and names each page, not what it matched", () => {
    const r = run(dir, "scripts/build-public.ts");
    assert.notEqual(r.code, 0);
    ATTACKS.forEach(([name], i) => assert.ok(r.out.includes(`public/attack-${i}.html`), name));
    assert.ok(!r.out.includes("clean.html"));
    assert.ok(!/Cope/.test(r.out));
  });
  it("attack: the push is refused, and nothing reaches the remote", async () => {
    const r = await owner.req("sync", { action: "push" });
    assert.equal(r.status, 409, JSON.stringify(r.body));
    ATTACKS.forEach(([name], i) => assert.ok(r.body.refusal.includes(`public/attack-${i}.html`), name));
    assert.throws(() => git(bare, "rev-parse", "--verify", "main"));
  });
  it("attack: the shareable copy leaves each file out; the clean one stays", async () => {
    const at = tmp("unseen-x");
    writeFileSync(join(at, "x.tar.gz"), Buffer.from((await owner.req("export?shareable=1")).body as ArrayBuffer));
    execFileSync("tar", ["-xzf", join(at, "x.tar.gz"), "-C", at]);
    ATTACKS.forEach(([name], i) => { assert.equal(existsSync(join(at, `ATTACK-${i}.md`)), false, name); assert.equal(existsSync(join(at, `public/attack-${i}.html`)), false, name); });
    assert.equal(existsSync(join(at, "CLEAN.md")), false, "not on the site, so not in the copy");
    assert.ok(existsSync(join(at, "public/clean.html")));
  });
  it("control: genuine Russian and a page's own soft hyphens are served", async () => assert.equal((await fetch(`${b.url}/clean.html`)).status, 200));
});
