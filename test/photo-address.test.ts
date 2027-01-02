/** A picture's address, for a session away from the owner's computer: whose it opens for, and what it says. Data: SYNTHETIC. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";
import { createVault, writeMedia } from "../src/vault.ts";

process.env.MW_VAULT_FAST = "1";
const PASS = "owner passcode ok", FAM = "family passcode ok";
const JPEG = (n: number) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xdb]), Buffer.alloc(40, n), Buffer.from([0xff, 0xd9])]);
const HID = "private/media/r-0003-a.jpg", OPEN = "public/images/uploads/plate.jpg", BESIDE = "media/uploads/aside.jpg", NUMBER = /(?<![0-9A-Za-z])r-\d{3,}/;

describe("a picture's address", () => {
  let b: Box, owner: ReturnType<typeof client>, away: ReturnType<typeof client>, family: ReturnType<typeof client>, here = true;
  const dir = freshMuseum("paddr"), w = (p: string, x: unknown) => writeFileSync(join(dir, p), JSON.stringify(x, null, 2) + "\n"), r = { rights_holder: "unknown", held: true, status: "verified", credit: "" };
  before(async () => {
    w("src/model/records/r-0002.json", { ...r, id: "r-0002", kind: "image", title: "A public plate", media: [OPEN] });
    w("src/model/records/r-0003.json", { ...r, id: "r-0003", kind: "image", title: "Quorrelwick", visibility: "private", media: [HID] });
    // Nothing marks this one private: it is held back because its own words name one that is.
    w("src/model/records/r-0005.json", { ...r, id: "r-0005", kind: "image", title: "Beside r-0003", media: [BESIDE] });
    const seq = JSON.parse(readFileSync(join(dir, "meta/sequences.json"), "utf8")); seq.record.next = 6; w("meta/sequences.json", seq);
    for (const d of ["public/images/uploads", "media/uploads"]) mkdirSync(join(dir, d), { recursive: true });
    writeFileSync(join(dir, OPEN), JPEG(1)); writeFileSync(join(dir, BESIDE), JPEG(5));
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" }); g("init", "-q", "-b", "main"); g("add", "-A"); g("commit", "-qm", "fixture");
    createVault(dir, PASS); writeMedia(dir, HID, JPEG(3));
    b = await box(dir, tmp("paddr-state"), { thisComputer: () => here }); owner = client(b.url); away = client(b.url); family = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: PASS, name: "Anna" });
    assert.equal((await owner.req("tier-set", { tier: "family", passcode: FAM })).status, 200);
    assert.equal((await family.req("login", { passcode: FAM, name: "Fay" })).status, 200);
    here = false; assert.equal((await away.req("login", { passcode: PASS, name: "Anna" })).status, 200); here = true;
  });
  after(() => b.server.close());
  const opens = async (c: ReturnType<typeof client>, path: string, at: boolean) => { here = at; const s = (await fetch(`${b.url}/desk/api/media?path=${encodeURIComponent(path)}`, { headers: { cookie: c.cookie() } })).status; here = true; return s; };
  const shown = async (c: ReturnType<typeof client>, at: boolean) => { here = at; const s = (await c.req("state")).body; here = true; return s.records as { title: string; media: string[] }[]; };

  it("attack: the photograph of an item held back for its words opens for nobody who isn't shown the item, guessed address or not", async () => {
    for (const [c, at] of [[family, true], [family, false], [away, false]] as const) {
      assert.ok(!(await shown(c, at)).some((x) => /Beside/.test(x.title)), "the item isn't shown");
      assert.equal(await opens(c, BESIDE, at), 404); assert.equal(await opens(c, HID, at), 404); assert.equal(await opens(c, "media/uploads/none.jpg", at), 404, "as for one that isn't there");
    }
  });
  it("control: the owner at the computer opens both, and everyone opens one of an item they are shown", async () => {
    for (const p of [BESIDE, HID, OPEN]) assert.equal(await opens(owner, p, true), 200, p);
    for (const [c, at] of [[family, true], [away, false]] as const) assert.equal(await opens(c, OPEN, at), 200);
  });
  it("control: once its words no longer name a private item, its photograph opens with it", async () => {
    w("src/model/records/r-0005.json", { ...r, id: "r-0005", kind: "image", title: "Beside the other", media: [BESIDE] });
    await owner.req("check", {}); assert.ok((await shown(family, true)).some((x) => /Beside/.test(x.title))); assert.equal(await opens(family, BESIDE, true), 200);
  });
  it("attack: no address gives a record's own number to a session away from the computer, and each still opens", async () => {
    assert.equal((await owner.req("register-private-share", { tier: "family", on: true, passcode: PASS })).status, 200, "the owner lets the family see what is private");
    for (const [c, at] of [[family, true], [family, false], [away, false]] as const) {
      const all = (await shown(c, at)).flatMap((x) => x.media); assert.equal(all.some((m) => m.includes("private")), c === family, "one has its record's number in its name");
      for (const m of all) { assert.ok(!NUMBER.test(decodeURIComponent(m)), m); here = at; assert.equal((await fetch(b.url + m, { headers: { cookie: c.cookie() } })).status, 200, m); here = true; }
    }
  });
});
