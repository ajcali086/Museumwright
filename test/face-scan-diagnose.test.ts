/**
 * MW-DEFECT-001-C: a scan of a collection whose pictures came from a pulled page
 * (image records, plain files in public/images) sat at "0 photographs looked at"
 * with no message. Now every scan ends with a summary, every picture ends looked
 * at / could not be read (with why) / timed out (with a message), a reader that
 * cannot start is said so at once, and the report the owner copies names no file.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import type { Detected, FaceEngine } from "../src/faces.ts";
import { PROBE_PNG, PROBE_WEBP } from "../src/faceprobe.ts";
import { candidates, diagnosticReport, faceEngine, scanPhotographs, scanReport, selfTest, type Entry } from "../src/facescan.ts";
import * as F from "../src/faces.ts";
import { createVault } from "../src/vault.ts";
import { freshMuseum } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
/** A collection with its own vault, as the owner has: the faces are kept sealed in it. */
function make(name: string) {
  const dir = freshMuseum(name);
  return { dir, KEY: createVault(dir, "a passcode for the vault").key };
}
const face: Detected[] = [{ box: [0.2, 0.1, 0.3, 0.4], score: 0.99, embedding: Array.from({ length: 16 }, (_, d) => (d === 1 ? 1 : 0.01 * d)) }];

function record(dir: string, id: string, r: Record<string, unknown>) {
  mkdirSync(join(dir, "src/model/records"), { recursive: true });
  writeFileSync(join(dir, "src/model/records", `${id}.json`), JSON.stringify({ id, ...r }));
}
function picture(dir: string, id: string, ext: string, bytes: Uint8Array, extra: Record<string, unknown> = {}) {
  mkdirSync(join(dir, "public/images/uploads"), { recursive: true });
  const rel = `public/images/uploads/${id}.${ext}`;
  writeFileSync(join(dir, rel), bytes);
  record(dir, id, { kind: "image", title: "A plate", media: [rel], source: { url: "https://example.org/x" }, ...extra });
  return rel;
}
const uniq = (n: number) => Buffer.concat([PROBE_PNG, Buffer.from(`x${n}`)]); // distinct bytes, so each is a new picture

describe("a scan always says what it did (MW-DEFECT-001-C)", () => {
  after(() => {
    delete process.env.MW_FACE_TIMEOUT_MS;
  });

  it("pictures of a pulled page (image records, plain files) are looked at, not skipped in silence", async () => {
    const { dir, KEY } = make("fsd-pulled");
    for (let i = 0; i < 4; i++) picture(dir, `plate-${i}`, i % 2 ? "webp" : "png", i % 2 ? Buffer.concat([PROBE_WEBP, Buffer.from(`y${i}`)]) : uniq(i));
    record(dir, "a-page", { kind: "document", title: "A page" });
    const seen: number[] = [];
    const engine: FaceEngine = { name: "stub", detect: async (b) => (seen.push(b.length), b.length > 1400 ? face : []) };
    const p = await scanPhotographs(dir, KEY, engine);
    assert.equal(p.total, 4, "the four pictures are counted");
    assert.equal(p.done, 4);
    assert.ok(seen.length >= 4, "the reader was used on each");
    assert.match(p.summary ?? "", /^Looked at 4 pictures/);
    assert.equal(scanReport()?.entries.length, 4, "every picture has an entry");
    for (const e of scanReport()!.entries as Entry[]) assert.ok(["faces", "no faces"].includes(e.result));
  });

  it("nothing to look at is said in words, with counts, never a silent zero", async () => {
    const { dir, KEY } = make("fsd-nothing");
    record(dir, "a-page", { kind: "document", title: "A page" });
    record(dir, "gone", { kind: "image", media: ["public/images/uploads/gone.webp"] });
    const p = await scanPhotographs(dir, KEY, { name: "stub", detect: async () => [] });
    assert.equal(p.total, 0);
    assert.match(p.summary ?? "", /^There was nothing to look at\. 2 records/);
    assert.match(p.summary ?? "", /1 picture named by a record could not be found/);
  });

  it("an item shown to the public is looked at once (its sealed original), not again as its public copy", () => {
    const { dir, KEY } = make("fsd-copy");
    picture(dir, "shown", "jpg", uniq(1), { kind: "object", source: { bytes_hashes: ["sha256:" + "a".repeat(64)] } });
    assert.equal(candidates(dir).list.length, 0);
  });

  it("a reader that cannot start stops the scan at once and says so; no picture is tried", async () => {
    const { dir, KEY } = make("fsd-dead");
    for (let i = 0; i < 5; i++) picture(dir, `p${i}`, "webp", Buffer.concat([PROBE_WEBP, Buffer.from(`z${i}`)]));
    let calls = 0;
    const p = await scanPhotographs(dir, KEY, { name: "stub", detect: async () => (calls++, Promise.reject(new Error("The face reader stopped (wasm backend could not start)."))) });
    assert.match(p.halted ?? "", /did not start: .*wasm backend could not start/);
    assert.equal(p.done, 0);
    assert.equal(calls, 1, "one try, then it said so");
    assert.match(p.summary ?? "", /did not start/);
  });

  it("a reader that opens PNG but not WebP: each WebP ends with its reason, the scan gives up after three", async () => {
    const { dir, KEY } = make("fsd-nowebp");
    for (let i = 0; i < 6; i++) picture(dir, `w${i}`, "webp", Buffer.concat([PROBE_WEBP, Buffer.from(`q${i}`)]));
    const engine: FaceEngine = { name: "stub", detect: async (b) => (b.subarray(0, 4).toString() === "RIFF" ? Promise.reject(new Error("The face reader stopped (WebP decoder missing).")) : []) };
    const p = await scanPhotographs(dir, KEY, engine);
    assert.equal(p.failed, 3);
    assert.match(p.halted ?? "", /3 pictures in a row.*WebP decoder missing/);
    assert.ok(scanReport()!.probes.some((x) => x.name === "WebP picture" && !x.ok), "the self-test named WebP");
    assert.ok(scanReport()!.entries.every((e) => e.reason), "each failure carries its reason");
  });

  it("a picture the reader never answers on times out with a message; the rest still end", async () => {
    process.env.MW_FACE_TIMEOUT_MS = "200";
    const { dir, KEY } = make("fsd-hang");
    picture(dir, "a", "png", uniq(10));
    picture(dir, "b", "png", uniq(11));
    const hangOn = uniq(10).length;
    const engine: FaceEngine = { name: "stub", detect: (b) => (b.length === hangOn && !Buffer.from(b).equals(PROBE_PNG) ? new Promise(() => undefined) : Promise.resolve([])) };
    const p = await scanPhotographs(dir, KEY, engine);
    delete process.env.MW_FACE_TIMEOUT_MS;
    const es = scanReport()!.entries;
    assert.equal(es.length, 2, "both ended");
    assert.ok(es.some((e) => e.result === "timed out" && /did not answer/.test(e.reason ?? "")));
    assert.match(p.summary ?? "", /could not be looked at: .*did not answer/);
  });

  it("the report holds counts and reasons, and no file name, record name, 64-digit id or passcode", async () => {
    const { dir, KEY } = make("fsd-report");
    picture(dir, "grandmother-jane-smith", "webp", Buffer.concat([PROBE_WEBP, Buffer.from("r")]));
    await scanPhotographs(dir, KEY, { name: "stub", detect: async () => Promise.reject(new Error(`The face reader stopped (cannot open ${dir}/public/images/uploads/grandmother-jane-smith.webp ${"f".repeat(64)}).`)) });
    const text = diagnosticReport(dir, { version: "0.1.11 (build test)", packaged: true, synced: "OneDrive", vaultKey: true });
    assert.match(text, /kept by a cloud service: OneDrive/);
    assert.match(text, /plain page pictures 1/);
    assert.match(text, /Reader test, PNG picture: FAILED/);
    assert.doesNotMatch(text, /grandmother|jane|smith/i);
    assert.doesNotMatch(text, /[0-9a-f]{64}/i);
    assert.doesNotMatch(text, new RegExp(dir.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  });

  it("the plain-picture faces are found again by their file's hash (groups and crops work for pulled pictures)", async () => {
    const { dir, KEY } = make("fsd-hash");
    const bytes = uniq(99);
    picture(dir, "one", "png", bytes);
    await scanPhotographs(dir, KEY, { name: "stub", detect: async (b) => (Buffer.from(b).equals(PROBE_PNG) || Buffer.from(b).equals(PROBE_WEBP) ? [] : face) });
    assert.equal(F.scannedHashes(dir).length, 1);
  });

  it("the real bundled reader opens both test pictures, WebP included, and reports how long it took", async () => {
    process.env.MW_FACES_BUNDLED = "1";
    try {
      const engine = faceEngine();
      assert.ok(engine, "the bundled reader is here");
      const probes = await selfTest(engine);
      assert.deepEqual(probes.map((x) => [x.name, x.ok, x.reason]), [["PNG picture", true, undefined], ["WebP picture", true, undefined]]);
    } finally {
      delete process.env.MW_FACES_BUNDLED;
    }
  });

  it("a general archive: the unstripped original is looked at, and the page picture is what is shown (overseer's 001-C case)", async () => {
    const { dir, KEY } = make("fsd-general");
    picture(dir, "img-1", "jpg", Buffer.from("stripped copy"));
    mkdirSync(join(dir, "private/originals"), { recursive: true });
    const original = Buffer.concat([PROBE_PNG, Buffer.from("original bytes")]);
    writeFileSync(join(dir, "private/originals/img-1.jpg"), original);
    const c = candidates(dir).list;
    assert.deepEqual(c.map((x) => [x.rel, x.show]), [["private/originals/img-1.jpg", "public/images/uploads/img-1.jpg"]]);
    const seen: Buffer[] = [];
    const p = await scanPhotographs(dir, KEY, { name: "stub", detect: async (b) => (seen.push(Buffer.from(b)), Buffer.from(b).equals(original) ? face : []) });
    assert.equal(p.total, 1);
    assert.ok(seen.some((b) => b.equals(original)), "the original went to the reader");
    assert.match(p.summary ?? "", /^Looked at 1 picture: 1 with faces/);
  });
});
