/**
 * An upload cut off part-way (kill case 2, found by Build 2026-12-23; S1, Shuck: a partial could be published and shared). The first half
 * of a photograph sat in the intake under its real name and was taken in as a finished item. Data: SYNTHETIC.
 */
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const PASS = "owner passcode ok";
const BYTES = Buffer.concat([readFileSync(new URL("./fixtures/angie/plate-01.jpg", import.meta.url)), Buffer.alloc(300_000, 7), Buffer.from("END")]);
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const sleep = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
const until = async (what: string, f: () => boolean) => { for (let i = 0; i < 120; i++) { if (f()) return; await sleep(25); } throw new Error(`never: ${what}`); };
const all = (d: string): string[] => (existsSync(d) ? readdirSync(d, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => e.name).sort() : []);
function museum(name: string) {
  const dir = freshMuseum(name);
  mkdirSync(join(dir, "packs"), { recursive: true });
  copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
  const f = join(dir, "src/model/museum.json");
  writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_policy: "strip" }, null, 2) + "\n");
  for (const a of [["init", "-q", "-b", "main"], ["add", "-A"], ["commit", "-qm", "x"]]) execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
  return dir;
}
/** Sends half the photograph, then waits with the line open. */
function half(url: string, cookie: string, intake: string, name: string, chunked = false, bytes: Buffer = BYTES) {
  const r = request(`${url}/desk/api/upload?intake=${intake}&name=${name}`, { method: "POST", headers: { "x-mw-desk": "1", cookie, ...(chunked ? { "transfer-encoding": "chunked" } : { "content-length": String(bytes.length) }) } });
  r.on("error", () => {});
  r.write(bytes.subarray(0, bytes.length >> 1));
  return r;
}

describe("an upload cut off part-way", () => {
  let b: Box, o: ReturnType<typeof client>, inbox: string;
  const records = () => readdirSync(join(b.dir, "src/model/records")).filter((f) => f.endsWith(".json"));
  const arrived = () => until("the half to arrive", () => all(inbox).length > 0);
  before(async () => {
    b = await box(museum("cut"), tmp("cut-state"));
    inbox = join(b.state, "intake");
    o = client(b.url);
    assert.equal((await o.req("setup", { code: b.setupCode, passcode: PASS, name: "Owner" })).status, 200);
  });
  after(() => { b?.server.close(); b?.server.closeAllConnections(); });

  for (const [how, chunked] of [["its length was said", false], ["no length was said", true]] as const) {
    it(`attack: the client goes away half-way (${how}): nothing is kept, and it can't be taken in as finished; sent again, it is whole`, async () => {
      const intake = chunked ? "cut-chunked" : "cut-length", had = records().length, name = `${intake}.jpg`, bytes = Buffer.concat([BYTES, Buffer.from(how)]);
      const r = half(b.url, o.cookie(), intake, name, chunked, bytes);
      await arrived();
      r.destroy();
      await until("the cut-off half to be deleted", () => all(inbox).length === 0);
      const g = await o.req("ingest", { intake, propose: false });
      assert.equal(g.status, 409);
      assert.match(g.body.refusal, new RegExp(`${name} didn't finish uploading`));
      assert.equal(records().length, had);
      assert.equal((await o.upload(intake, name, bytes)).status, 200);
      const again = await o.req("ingest", { intake, propose: false });
      assert.equal(again.status, 200, JSON.stringify(again.body));
      assert.equal(again.body.made.length, 1);
      const rec = JSON.parse(readFileSync(join(b.dir, `src/model/records/${again.body.made[0]}.json`), "utf8"));
      const got = await o.req(`media?path=${encodeURIComponent(rec.media[0])}`);
      assert.equal(sha(new Uint8Array(got.body)), sha(bytes));
      assert.deepEqual(all(inbox), []);
    });
  }
  it("attack: taken in while a file is still coming: refused, and nothing is half-visible in the intake", async () => {
    const r = half(b.url, o.cookie(), "still-coming", "slow.jpg");
    await arrived();
    assert.deepEqual(all(join(inbox, "still-coming")), []);
    const g = await o.req("ingest", { intake: "still-coming", propose: false });
    assert.equal(g.status, 409);
    r.destroy();
    await until("it to go", () => all(inbox).length === 0);
  });
  it("one of two cut off: the finished one doesn't go in without a word about the other", async () => {
    const had = records().length, one = Buffer.concat([BYTES, Buffer.from("one")]), two = Buffer.concat([BYTES, Buffer.from("two")]);
    assert.equal((await o.upload("two-files", "one.jpg", one)).status, 200);
    const r = half(b.url, o.cookie(), "two-files", "two.jpg", false, two);
    await until("the half to arrive", () => all(inbox).length > 1);
    r.destroy();
    await until("it to go", () => all(inbox).length === 1);
    assert.equal((await o.req("ingest", { intake: "two-files", propose: false })).status, 409);
    assert.equal(records().length, had);
    assert.equal((await o.upload("two-files", "two.jpg", two)).status, 200);
    assert.equal((await o.req("ingest", { intake: "two-files", propose: false })).body.made.length, 2);
  });
  it("the folder files come into can't be asked for as an intake", async () => {
    for (const intake of [".coming-in", "../intake", ""]) assert.ok([400, 404, 422].includes((await o.req("ingest", { intake, propose: false })).status), intake);
    assert.equal((await o.upload(".coming-in", "x.jpg", BYTES)).status, 400);
  });
});

it("attack: the box is killed half-way through an upload: the next start deletes the half, and keeps a finished file never taken in", async () => {
  const dir = museum("cut-kill"), state = tmp("cut-kill-state"), inbox = join(state, "intake");
  const p = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", fileURLToPath(new URL("../scripts/stress/box-child.ts", import.meta.url)), dir, state], { stdio: ["ignore", "pipe", "inherit"] });
  after(() => p.kill("SIGKILL"));
  const [, url, code] = await new Promise<RegExpExecArray>((ok) => { let s = ""; p.stdout.on("data", (d) => { s += d; const m = /READY (\S+) (\S+)/.exec(s); if (m) ok(m); }); });
  const o = client(url);
  await o.req("setup", { code, passcode: PASS, name: "Owner" });
  assert.equal((await o.upload("kill-intake", "whole.jpg", BYTES)).status, 200);
  const r = half(url, o.cookie(), "kill-intake", "half.jpg");
  await until("the half to arrive", () => all(inbox).length === 2);
  const gone = new Promise((ok) => p.once("exit", ok));
  p.kill("SIGKILL"); await gone; r.destroy();
  assert.equal(all(inbox).length, 2, "the kill left the half (or this proves nothing)");
  const b = await box(dir, state);
  try {
    assert.deepEqual(all(inbox), ["whole.jpg"]);
    assert.equal(sha(readFileSync(join(inbox, "kill-intake/whole.jpg"))), sha(BYTES));
  } finally { b.server.close(); b.server.closeAllConnections(); }
});
