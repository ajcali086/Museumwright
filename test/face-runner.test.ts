/**
 * The face reader bundled in the program, on real files: JPEG, PNG and WebP
 * (what a pulled page's photographs usually are). A WebP plate must be read as
 * well as a JPEG one, or a scan of a pulled album would look at nothing.
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { createRequire } from "node:module";
import { box, client, type Box } from "./admin/box.ts";
import * as F from "../src/faces.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const need = createRequire(import.meta.url);
const RUNNER = new URL("../src/face-runner.ts", import.meta.url).pathname;
const jpg = new Uint8Array(readFileSync(new URL("./fixtures/angie/plate-01.jpg", import.meta.url)));

async function webpOf(jpeg: Uint8Array): Promise<Buffer> {
  const img = need("jpeg-js").decode(jpeg, { useTArray: true }) as { width: number; height: number; data: Uint8Array };
  const enc = await import("@jsquash/webp/encode.js");
  await enc.init(await WebAssembly.compile(readFileSync(need.resolve("@jsquash/webp/codec/enc/webp_enc.wasm"))));
  return Buffer.from(await enc.default({ data: new Uint8ClampedArray(img.data), width: img.width, height: img.height, colorSpace: "srgb" } as ImageData, { quality: 85 }));
}
function pngOf(jpeg: Uint8Array): Buffer {
  const img = need("jpeg-js").decode(jpeg, { useTArray: true }) as { width: number; height: number; data: Uint8Array };
  const { PNG } = need("pngjs");
  const p = new PNG({ width: img.width, height: img.height });
  Buffer.from(img.data).copy(p.data);
  return PNG.sync.write(p);
}
const read = (bytes: Uint8Array) => {
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", RUNNER], { input: Buffer.from(bytes), maxBuffer: 1 << 26 });
  assert.equal(r.status, 0, r.stderr.toString());
  return JSON.parse(r.stdout.toString()) as { box: number[]; score: number; embedding: number[] }[];
};

describe("the bundled face reader reads JPEG, PNG and WebP", () => {
  it("finds the same face, in the same place, whatever the format", async () => {
    const a = read(jpg);
    const b = read(pngOf(jpg));
    const c = read(await webpOf(jpg));
    for (const r of [a, b, c]) {
      assert.equal(r.length, 1);
      assert.equal(r[0].embedding.length, 128);
    }
    for (const r of [b, c]) {
      for (let i = 0; i < 4; i++) assert.ok(Math.abs(r[0].box[i] - a[0].box[i]) < 0.03, `box ${i}: ${r[0].box[i]} vs ${a[0].box[i]}`);
      const cos = F.cosine(F.unitOf(r[0].embedding), F.unitOf(a[0].embedding));
      assert.ok(cos > 0.97, `the same face in another format is the same face (${cos})`);
    }
  });
  it("a format it can't read is refused plainly, not silently looked at as empty", () => {
    const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", RUNNER], { input: Buffer.from("GIF89a....") });
    assert.equal(r.status, 2);
    assert.match(r.stderr.toString(), /Only JPEG, PNG and WebP/);
  });
});

describe("a pulled WebP plate is scanned through the desk", () => {
  let b: Box;
  let dir: string;
  before(async () => {
    dir = freshMuseum("faces-webp");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_policy: "strip" }, null, 2) + "\n");
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    g("init", "-q");
    g("add", "-A");
    g("commit", "-qm", "a collector museum");
    process.env.MW_FACES_BUNDLED = "1";
    delete process.env.MW_FACE_CMD;
    b = await box(dir, tmp("faces-webp-state"));
  });
  after(() => {
    b?.server.close();
    delete process.env.MW_FACES_BUNDLED;
  });
  it("is stored as WebP and its face is found", async () => {
    const c = client(b.url);
    await c.req("setup", { code: b.setupCode, passcode: "owner passcode ok", name: "Owner" });
    const bytes = await webpOf(jpg);
    assert.equal((await c.upload("bbbbbbbbbbbb", "plate.webp", bytes)).status, 200);
    assert.equal((await c.req("ingest", { intake: "bbbbbbbbbbbb" })).body.ok, true);
    assert.equal((await c.req("faces-scan", {})).status, 200);
    let v: any;
    for (let i = 0; i < 200; i++) {
      v = (await c.req("faces")).body;
      if (v.job?.state !== "working") break;
      await new Promise((ok) => setTimeout(ok, 200));
    }
    assert.equal(v.job.state, "done", JSON.stringify(v.job));
    assert.equal(v.job.failed, 0, "the WebP plate was looked at");
    assert.equal(v.job.faces, 1, "and its face was found");
  });
});
