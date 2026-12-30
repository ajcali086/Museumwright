/**
 * MW-OVS-052: a private file that can't be read stops everything from being published, rather than dropping out of the check (Andrew, 2026-12-29).
 * MW-OVS-053: a private sum said short or in words, and what a register's lists hold (sums, who it came from), are held back too. Data: SYNTHETIC.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { museumIndex, needKeyFile, Unreadable } from "../src/notegate.ts";
import { noteIndex, overlaps, scanFile } from "../src/notescan.ts";
import { createVault, emptyRegister, ensureMediaKeys, unlockOwner, writeMedia, writeRegister } from "../src/vault.ts";
import { claimedIds, freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const page = (t: string, idx: ReturnType<typeof noteIndex>) => scanFile("a.html", t.length, () => new TextEncoder().encode(t), idx) !== "clean";

describe("a private sum, said short or in words", () => {
  it("attack: said in pairs, as prices are", () => {
    const some = noteIndex({ titles: ["1250", "4850", "2375"], texts: [] });
    for (const t of ["He paid twelve fifty for it", "forty-eight fifty", "Twenty three seventy five"]) assert.ok(overlaps(t, some), t);
    for (const t of ["twelve and three", "fifty twelve-year-olds", "twelve forty", "nineteen fifty two"]) assert.ok(!overlaps(t, some), t);
  });
  const idx = noteIndex({ titles: ["48000", "7321", "1250000", "350", "50", "48250"], texts: [] });
  it("attack", () => {
    for (const t of ["Paid 48k", "$48K", "48 k", "48 thousand", "Forty-eight thousand dollars", "forty eight thousand", "FORTYEIGHT THOUSAND", "48.0k", "48.25k", "48 grand", "７.3k", "seven thousand three hundred and twenty-one", "7,321", "1.25 million", "1.25M", "one million two hundred fifty thousand", "three hundred and fifty", "fifty dollars", "4\u200b8k", "٤٨ thousand"]) {
      assert.ok(overlaps(t, idx), `note: ${t}`);
      assert.ok(page(`<p>${t}</p>`, idx), `page: ${t}`);
    }
    for (const t of ["<b>48</b>k", "forty-<i>eight</i> thousand", "<!-- 48k -->"]) assert.ok(page(t, idx), `page: ${t}`);
  });
  it("attack: a range, its cents left off, run into the currency, a half or a quarter", () => {
    const more = noteIndex({ titles: ["48000", "$350.00", "1250000", "500000"], texts: [] });
    for (const t of ["48-50k", "48k–50k", "45k to 48k", "48kUSD", "1,250k", "350 bucks", "half a million", "one and a quarter million"]) assert.ok(overlaps(t, more), t);
    for (const t of ["half the people", "a quarter past nine", "10k-12k steps", "20 thousand leagues", "a thousand came"]) assert.ok(!overlaps(t, more), t);
  });
  it("control: other sums, and numbers in ordinary words", () => {
    for (const t of ["Paid 52k", "12 thousand", "fifty years ago", "nine hundred", "two million", "forty-nine thousand", "one of a kind", "K is a letter", "m m m", "and a thousand", "In 1952 two boys", "3.5 million", "8k"]) assert.ok(!overlaps(t, idx), t);
  });
  it("many sums and a long text of numbers: read quickly", () => {
    const many = noteIndex({ titles: Array.from({ length: 3000 }, (_, i) => String(1_000_003 + 7001 * i)), texts: [] });
    const at = performance.now();
    for (const u of ["one ", "k ", "1 ", "hundred ", "1 1k ", "thousand and "]) overlaps(u.repeat(100_000), many);
    assert.ok(performance.now() - at < 40_000, "seconds, not minutes");
  });
});

describe("a register's lists", () => {
  it("attack: each price and value, and who it came from; control: a name visitors already know, and a shop's plain words", () => {
    const dir = freshMuseum("register-lists");
    for (const d of ["private/register", "src/model/entities"]) mkdirSync(join(dir, d), { recursive: true });
    writeFileSync(join(dir, "src/model/records/r-0001.json"), JSON.stringify({ id: "r-0001", kind: "object", title: "A slab", status: "verified" }));
    writeFileSync(join(dir, "src/model/entities/known.json"), JSON.stringify({ id: "0a1b2c3d", slug: "known", kind: "person", label: "Teodora Vell", anchors: ["r-0001"] }));
    const { key } = createVault(dir, OWNER);
    const party = (id: string, counterparty: string, price?: number) => ({ id, date: "2001-01-01", counterparty, ...(price ? { price } : {}) });
    writeRegister(dir, key, "r-0001", { ...emptyRegister(), provenance: [party("p1", "Ostrand Hallery", 7321), party("p2", "Marcus Vell"), party("p3", "Quillon Auctions")], values: [{ date: "2002-01-01", amount: 52000 }] });
    const idx = museumIndex(dir, key);
    for (const t of ["Bought for 7,321", "Worth 52k then", "Bought from Ostrand Hallery", "It came from Ostrand.", "Mr. Hallery's card", "Marcus had it", "Won at Quillon Auctions"]) assert.ok(overlaps(t, idx), t);
    for (const t of ["Teodora Vell, 1931", "The Vell family", "Seen at two auctions", "Bought in 2001"]) assert.ok(!overlaps(t, idx), t);
  });
});

describe("a private file that can't be read", () => {
  let dir: string, b: Box, owner: ReturnType<typeof client>, item = "", remote = "";
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" }).toString().trim();
  const BAD = JSON.stringify({ v: 1, iv: "AAAAAAAAAAAAAAAA", tag: "AAAAAAAAAAAAAAAAAAAAAA==", ct: "AAAA" });
  const said = (r: { body: Record<string, unknown> }) => String(r.body.refusal ?? r.body.error ?? "");
  const wait = () => new Promise((r) => setTimeout(r, 1100)); // the box looks at the files again once a second

  before(async () => {
    dir = freshMuseum("damaged");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_policy: "strip" }, null, 2) + "\n");
    git("init", "-q", "-b", "main"); git("add", "-A"); git("commit", "-qm", "x");
    remote = join(tmp("damaged-remote"), "r.git");
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", remote]);
    b = await box(dir, tmp("damaged-state"), { repoVisibility: async () => "private" });
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.upload("abcdef123456", "p.jpg", new Uint8Array(readFileSync(new URL("./fixtures/angie/plate-01.jpg", import.meta.url))));
    assert.equal((await owner.req("ingest", { intake: "abcdef123456" })).body.ok, true);
    item = claimedIds(dir)[0];
    assert.equal((await owner.req("register-set", { id: item, name: "cert_number", value: "ZR4418" })).status, 200);
    assert.equal((await owner.req("visibility", { id: item, visibility: "public" })).status, 200);
    await owner.req("tier-set", { tier: "family", passcode: "family passcode ok" });
    assert.equal((await owner.req("remote", { repo: remote })).body.ok, true);
  });
  after(() => b.server.close());

  it("attack: each kind, damaged, stops the check, by a name for the owner; mended, it goes on", async () => {
    const key = unlockOwner(dir, OWNER);
    museumIndex(dir, key);
    const hash = String(JSON.parse(readFileSync(join(dir, `src/model/records/${item}.json`), "utf8")).source.input_hash).replace(/^sha256:/, "");
    const files: [string, RegExp][] = [[`private/register/${item}.enc`, /the private details of/], ["private/register/_locations.enc", /the list of places/], ["private/both-stand/bs-0123456789ab.json", /private Both Stand entry/], [`private/ocr/${hash}.ocr-9.sealed`, /words read off the photographs/], [`src/model/records/r-abcd2349.json`, /r-abcd2349\.json/], ["private/faces/_state.sealed", /names of the people/], ["src/model/both-stand/broken.json", /broken\.json/]];
    for (const [f, name] of files) {
      const at = join(dir, f), was = existsSync(at) ? readFileSync(at) : undefined;
      mkdirSync(join(at, ".."), { recursive: true });
      writeFileSync(at, f.startsWith("src/") ? "{ cut off" : BAD);
      assert.throws(() => museumIndex(dir, key), (e) => e instanceof Unreadable && name.test(e.message) && /Restore it from a backup/.test(e.message), f);
      if (was) writeFileSync(at, was); else rmSync(at);
      museumIndex(dir, key);
    }
  });

  it("attack: with an item's private details damaged, no push, no shareable copy, no hand-written page and no note goes out; hiding still works, and only the owner at the laptop is told which", async () => {
    const reg = join(dir, "private/register", `${item}.enc`), was = readFileSync(reg);
    writeFileSync(join(dir, "public/zz-page.html"), "<p>Our slab, serial ZR-4418.</p>");
    writeFileSync(join(dir, "public/zz-clean.html"), "<p>Welcome.</p>");
    git("add", "-A"); git("commit", "-qm", "pages");
    await wait();
    assert.equal((await fetch(`${b.url}/zz-page.html`)).status, 404, "control: held while the details can be read");
    assert.equal((await fetch(`${b.url}/zz-clean.html`)).status, 200);

    writeFileSync(reg, BAD);
    await wait();
    for (const p of ["zz-page.html", "zz-clean.html"]) assert.equal((await fetch(`${b.url}/${p}`)).status, 404, p);
    const copy = await owner.req("export?shareable=1");
    assert.equal(copy.status, 409);
    assert.ok(said(copy).includes(item));
    const push = await owner.req("sync", { action: "push", exposureOk: true, confirmPrivate: true });
    assert.equal(push.status, 409, JSON.stringify(push.body));
    assert.match(said(push), /can't be read.*Restore it from a backup\. Nothing was sent/);
    assert.equal(execFileSync("git", ["--git-dir", remote, "for-each-ref"]).toString(), "", "nothing reached the other side");
    const note = await owner.req("note", { id: item, note: "An ordinary note." });
    assert.notEqual(note.body.ok, true);
    const fam = client(b.url);
    assert.equal((await fam.req("login", { passcode: "family passcode ok", name: "F" })).status, 200);
    const st = await fam.req("state");
    assert.equal(st.status, 200, "the family's desk still opens");
    const theirs = await fam.req("export");
    assert.notEqual(theirs.status, 200);
    assert.ok(!said(theirs).includes(item) && !/register|private details/.test(said(theirs)), said(theirs));
    assert.equal(git("status", "--porcelain", "--untracked-files=no"), "");
    const hid = await owner.req("visibility", { id: item, visibility: "private" });
    assert.equal(hid.body.ok, true, JSON.stringify(hid.body));

    writeFileSync(reg, was);
    // The key file itself, gone or damaged: what is sealed is still here, so this isn't a museum that keeps nothing private.
    const vault = join(dir, "private/vault.json"), keys = readFileSync(vault);
    for (const how of ["gone", "{ cut off", "{}"]) {
      if (how === "gone") rmSync(vault); else writeFileSync(vault, how);
      assert.equal((await owner.req("login", { passcode: OWNER, name: "Owner" })).status, 200, "signing in again changes nothing");
      assert.equal(existsSync(vault), how !== "gone", "no new key in place of the lost one");
      if (how === "gone") assert.throws(() => createVault(dir, OWNER), /Restore that file from a backup/);
      await wait();
      for (const p of ["zz-page.html", "zz-clean.html"]) assert.equal((await fetch(`${b.url}/${p}`)).status, 404, `${p}, key file ${how}`);
      for (const r of [await owner.req("sync", { action: "push", exposureOk: true, confirmPrivate: true }), await owner.req("export?shareable=1")]) {
        assert.equal(r.status, 409, `key file ${how}: ${JSON.stringify(r.body)}`);
        assert.match(said(r), /private\/vault\.json.*Restore it from a backup/);
      }
      assert.equal(execFileSync("git", ["--git-dir", remote, "for-each-ref"]).toString(), "");
      assert.throws(() => museumIndex(dir), Unreadable);
      assert.equal((await owner.req("state")).status, 200, "the desk still opens");
      writeFileSync(vault, keys);
    }
    assert.equal((await owner.req("login", { passcode: OWNER, name: "Owner" })).status, 200);
    await wait();
    assert.equal((await fetch(`${b.url}/zz-clean.html`)).status, 200, "mended, it goes on");
  });
});

it("attack: a museum whose only sealed files are photographs, its key file gone: no new key is made over them, and nothing is published", async () => {
  const dir = freshMuseum("only-photos");
  const { key } = createVault(dir, OWNER);
  ensureMediaKeys(dir, key);
  mkdirSync(join(dir, "private/media"), { recursive: true });
  writeMedia(dir, "private/media/r-0001-1.jpg", Buffer.from([0xff, 0xd8, 0xff, 0xd9]));
  rmSync(join(dir, "private/vault.json"));
  assert.throws(() => createVault(dir, OWNER), /Restore that file from a backup/);
  assert.throws(() => needKeyFile(dir), Unreadable);
  assert.ok(!existsSync(join(dir, "private/vault.json")));
  writeFileSync(join(dir, "private/media/r-0001-1.jpg"), Buffer.from([0xff, 0xd8, 0xff, 0xd9])); // a plain one has no key to lose
  needKeyFile(dir);
});
