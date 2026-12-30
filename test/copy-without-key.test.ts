/** A copy is judged against what is sealed before it is made: with nothing to open that, there is no copy, and an operator's is judged while the owner is signed in. Data: SYNTHETIC. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "node:test";
import { box, client } from "./admin/box.ts";
import { Locked, shareableArchive } from "../src/serve/shareable.ts";
import { createVault, emptyRegister, unlockOwner, writeRegister } from "../src/vault.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const row = { kind: "object", status: "verified", visibility: "public", held: false, credit: "", rights_holder: "unknown" };
const git = (dir: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir });
const committed = (dir: string) => (into: string) => { execFileSync("sh", ["-c", `git archive HEAD | tar -x -C "${into}"`], { cwd: dir }); };

it("attack: a private price, name and serial in a shown record's own words, a page and a text, with the vault locked: no copy; control: with it open only the clean ones go, and with no vault it is as the site", () => {
  const dir = freshMuseum("copy-without-key");
  for (const d of ["private/register", "media/uploads", "docs"]) mkdirSync(join(dir, d), { recursive: true });
  const rec = (id: string, o: object) => writeFileSync(join(dir, `src/model/records/${id}.json`), JSON.stringify({ id, ...row, title: "A slab", ...o }));
  rec("r-0001", { media: ["media/uploads/porch.jpg"] });
  rec("r-0002", { title: "Serial QX-7731KZ" }); rec("r-0003", { caption: "Bought for 7,321" }); rec("r-0004", { caption: "From Zebulon Quartermaine." });
  writeFileSync(join(dir, "public/zz-page.html"), "Our slab, serial QX-7731KZ.");
  for (const f of ["public/zz-clean.html", "docs/plain.txt"]) writeFileSync(join(dir, f), "Welcome.");
  copyFileSync(new URL("./fixtures/angie/plate-01.jpg", import.meta.url), join(dir, "media/uploads/porch.jpg"));
  git(dir, "init", "-q"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "x");
  const copy = (key?: Buffer) => execFileSync("tar", ["-tzf", "-"], { input: shareableArchive(dir, committed(dir), key) }).toString();
  const before = copy();
  for (const f of ["r-0002.json", "zz-page.html", "zz-clean.html"]) assert.ok(before.includes(f), `no vault, nothing sealed: ${f}`);
  assert.ok(!before.includes("docs/plain.txt"), "never on the site");
  const { key } = createVault(dir, "owner passcode ok");
  writeRegister(dir, key, "r-0001", { ...emptyRegister(), fields: { cert_number: "QX7731KZ", purchase_price: "7321" }, provenance: [{ id: "p1", date: "2001-01-01", counterparty: "Zebulon Quartermaine" }] });
  assert.throws(() => copy(), Locked);
  const open = copy(key);
  for (const f of ["r-0002.json", "r-0003.json", "r-0004.json", "zz-page.html", "docs/plain.txt"]) assert.ok(!open.includes(f), f);
  for (const f of ["r-0001.json", "media/uploads/porch.jpg", "zz-clean.html", "scripts/build-public.ts", "package.json", "src/model/museum.json"]) assert.ok(open.includes(f), f);
});

it("an operator's copy: refused in plain words while the owner is away, made and judged while the owner is signed in", async () => {
  const dir = freshMuseum("copy-operator");
  const rec = (id: string, o: object) => writeFileSync(join(dir, `src/model/records/${id}.json`), JSON.stringify({ id, ...row, ...o }));
  rec("r-0001", { title: "Plainly shown" }); rec("r-0002", { title: "Serial QX-7731KZ" });
  git(dir, "init", "-q"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "x");
  const b = await box(dir, tmp("copy-operator-state"));
  try {
    const owner = client(b.url), op = client(b.url), PASS = "owner passcode ok";
    await owner.req("setup", { code: b.setupCode, passcode: PASS, name: "O" });
    await owner.req("vault-init", { passcode: PASS });
    writeRegister(dir, unlockOwner(dir, PASS), "r-0001", { ...emptyRegister(), fields: { cert_number: "QX7731KZ" } });
    await owner.req("tier-set", { tier: "operator", passcode: "operator passcode ok" });
    assert.equal((await op.req("login", { passcode: "operator passcode ok", name: "P" })).status, 200);
    const yes = await op.req("export?shareable=1");
    assert.equal(yes.status, 200);
    const text = execFileSync("sh", ["-c", "tar -xzOf - ./src/model"], { input: Buffer.from(yes.body as ArrayBuffer) }).toString();
    assert.ok(text.includes("Plainly shown") && !text.includes("7731"), text);
    await owner.req("logout", {});
    const no = await op.req("export?shareable=1");
    assert.equal(no.status, 423, JSON.stringify(no.body));
    assert.match(no.body.refusal, /Ask them to sign in with their passcode/);
  } finally { b.server.close(); }
});
