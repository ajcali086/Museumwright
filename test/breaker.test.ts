/**
 * The retry circuit breaker: the same photograph failing the same way three
 * times is quarantined, routed to manual entry, and logged by kind. Counts
 * only are stored. An owner's retry lifts it.
 */
import assert from "node:assert/strict";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { execFileSync } from "node:child_process";
import { box, client, type Box } from "./admin/box.ts";
import { proposeKinds } from "../src/kinds.ts";
import type { Pack } from "../src/pack.ts";
import { fail, heldHashes, ok, release, TRIP_AT } from "../src/breaker.ts";
import { readAudit } from "../src/vault.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const fx = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/angie/${n}`, import.meta.url)));

describe("counting", () => {
  it("trips at the third of the same kind, and a success in between starts it over", () => {
    const dir = freshMuseum("breaker-unit");
    assert.equal(fail(dir, "h1", "noise"), false);
    assert.equal(fail(dir, "h1", "noise"), false);
    ok(dir, "h1");
    assert.equal(fail(dir, "h1", "noise"), false, "cleared by the success");
    assert.equal(fail(dir, "h1", "noise"), false);
    assert.equal(fail(dir, "h1", "noise"), true);
    assert.equal(TRIP_AT, 3);
    assert.equal(heldHashes(dir).get("h1"), "noise");
    ok(dir, "h1");
    assert.equal(heldHashes(dir).has("h1"), true, "a success does not lift a hold; only the owner does");
    assert.equal(release(dir, "h1"), true);
    assert.equal(heldHashes(dir).has("h1"), false);
  });
  it("a different failure is not the same failure again", () => {
    const dir = freshMuseum("breaker-unit2");
    fail(dir, "h2", "noise");
    fail(dir, "h2", "noise");
    assert.equal(fail(dir, "h2", "collapse"), false);
    assert.equal(fail(dir, "h2", "noise"), false);
    assert.equal(heldHashes(dir).size, 0);
  });
  it("stores counts and a kind, never a word", () => {
    const dir = freshMuseum("breaker-unit3");
    for (let i = 0; i < 3; i++) fail(dir, "abc123", "collapse");
    const text = readFileSync(join(dir, "private/breaker.json"), "utf8");
    assert.deepEqual(JSON.parse(text), { abc123: { collapse: 3, held: "collapse" } });
  });
});

describe("at the desk", () => {
  let dir: string;
  let b: Box;
  let owner: ReturnType<typeof client>;
  let calls: string;
  let mode: string;
  const git = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe", encoding: "utf8" });
  const reads = () => (existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n").filter(Boolean).length : 0);
  let n = 0;
  const send = async (bytes: Uint8Array, name: string) => {
    const intake = `${(++n).toString(16).padStart(12, "c")}`;
    assert.equal((await owner.upload(intake, name, bytes)).status, 200);
    const r = await owner.req("ingest", { intake, propose: false });
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    return r.body;
  };
  before(async () => {
    dir = freshMuseum("breaker");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_ocr: true, media_policy: "strip" }, null, 2));
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "m");
    const tmpd = tmp("breaker-engine");
    calls = join(tmpd, "calls.log");
    const modeFile = join(tmpd, "mode");
    writeFileSync(modeFile, "empty");
    mode = modeFile;
    const engine = join(tmpd, "ocr.sh");
    writeFileSync(engine, `#!/bin/sh
echo x >> "${calls}"
case "$(cat "${modeFile}")" in
  empty) ;;
  noise) echo "qqqqqqqq zzzzzzzz kkkkkkkk wwwwwwww" ;;
  good)  echo "1952 TOPPS No. 311 PSA 7" ;;
esac
`);
    chmodSync(engine, 0o755);
    process.env.MW_OCR_CMD = engine;
    process.env.MW_MODEL_URL = "http://127.0.0.1:9";
    b = await box(dir, tmp("breaker-state"));
    owner = client(b.url);
    assert.equal((await owner.req("setup", { code: b.setupCode, passcode: "owner passcode ok", name: "Owner" })).status, 200);
  });
  after(() => {
    b?.server.close();
    delete process.env.MW_OCR_CMD;
    delete process.env.MW_MODEL_URL;
  });

  it("three empty readings of one photograph hold it: no fourth read, manual entry, audited by kind with no value", async () => {
    const photo = fx("plate-01.jpg");
    for (let i = 0; i < 3; i++) await send(photo, "blank.jpg");
    assert.equal(reads(), 3);
    assert.equal(heldHashes(dir).size, 1);
    const st = (await owner.req("state")).body;
    const item = st.records.find((r: any) => r.kind === "object");
    assert.equal(item.readHeld, "collapse", "the desk offers manual entry for it");
    writeFileSync(mode, "good");
    await send(photo, "blank.jpg");
    assert.equal(reads(), 3, "held: not read again, even though the reader would now succeed");
    const log = readAudit(dir).entries.filter((e) => e.action.startsWith("breaker"));
    assert.deepEqual(log.map((e) => e.action), ["breaker-quarantine:collapse"]);
    assert.ok(!log.some((e) => /TOPPS|PSA/.test(`${e.action} ${e.item ?? ""} ${e.who}`)));
    (globalThis as any).__held = item.id;
  });

  it("the owner's retry lifts it; a good reading then clears the count", async () => {
    const id = (globalThis as any).__held;
    const r = await owner.req("retry-read", { id });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.equal(heldHashes(dir).size, 0);
    await send(fx("plate-01.jpg"), "blank.jpg");
    assert.equal(reads(), 4, "read again after the retry");
    assert.ok(readAudit(dir).entries.some((e) => e.action === "breaker-released"));
    assert.equal(((await owner.req("state")).body.records.find((x: any) => x.id === id) as any).readHeld, undefined);
  });

  it("noise is its own kind", async () => {
    writeFileSync(mode, "noise");
    const photo = Uint8Array.from([...fx("plate-02.jpg"), 9, 9, 9]);
    for (let i = 0; i < 3; i++) await send(photo, "glare.jpg");
    const held = [...heldHashes(dir).values()];
    assert.deepEqual(held, ["noise"]);
    assert.ok(readAudit(dir).entries.some((e) => e.action === "breaker-quarantine:noise"));
  });
});

describe("the span rule's refusals are counted per record", () => {
  it("a field the model says that its words do not hold is reported (the record, never the value)", async () => {
    const pack = JSON.parse(readFileSync(new URL("../structure/packs/collector.json", import.meta.url), "utf8")) as Pack;
    const seen: string[] = [];
    const prov = { file: "x", extracted_at: "2026-01-01T00:00:00Z" };
    const ask = async () => ({ fields: [{ field: "year", value: "1999" }] }) as never;
    await proposeKinds({ spans: [{ record: "rec1", span: "ocr", text: "1952 TOPPS", prov }], ask, model: "m", kinds: ["field"], pack, subtype: Object.keys(pack.types)[0], onRejected: (r) => seen.push(r) });
    assert.deepEqual(seen, ["rec1"]);
  });
});
