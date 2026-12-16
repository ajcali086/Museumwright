/**
 * The face reader bundled in the program: one photograph's bytes on standard
 * input, the faces found on standard output as JSON. Runs offline, on this
 * computer, with the models shipped inside the program (nothing is downloaded
 * and nothing is sent anywhere).
 *
 *   detector     SSD MobileNet v1 (face_api, MIT)            ~5 MB
 *   landmarks    68-point (face_api, MIT)                    ~0.4 MB
 *   embeddings   dlib ResNet, 128 numbers per face (face_api) ~6 MB
 *
 * Boxes are fractions of the picture as it is displayed (the camera's
 * rotation applied), so a browser can crop with them. A picture that can't be
 * decoded (a format other than JPEG, PNG or WebP) exits with a message, and the scan
 * counts it as not looked at.
 */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const need = createRequire(import.meta.url);
const MAX_SIDE = 2000;

type Pixels = { w: number; h: number; rgb: Uint8Array };

async function decode(bytes: Buffer): Promise<Pixels> {
  let w: number, h: number, rgba: Uint8Array;
  if (bytes[0] === 0xff && bytes[1] === 0xd8) {
    const img = need("jpeg-js").decode(bytes, { useTArray: true, maxMemoryUsageInMB: 1024 }) as { width: number; height: number; data: Uint8Array };
    ({ width: w, height: h } = img);
    rgba = img.data;
  } else if (bytes[0] === 0x89 && bytes[1] === 0x50) {
    const img = need("pngjs").PNG.sync.read(bytes) as { width: number; height: number; data: Uint8Array };
    ({ width: w, height: h } = img);
    rgba = img.data;
  } else if (bytes.subarray(0, 4).toString("latin1") === "RIFF" && bytes.subarray(8, 12).toString("latin1") === "WEBP") {
    // WebP (what many web pages serve): decoded by libwebp as WebAssembly, the module read from disk since Node's fetch can't open file URLs.
    const dec = await import("@jsquash/webp/decode.js");
    const wasm = await WebAssembly.compile(readFileSync(need.resolve("@jsquash/webp/codec/dec/webp_dec.wasm")));
    await dec.init(wasm);
    const img = await dec.default(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer);
    ({ width: w, height: h } = img);
    rgba = new Uint8Array(img.data.buffer, img.data.byteOffset, img.data.byteLength);
  } else throw new Error("Only JPEG, PNG and WebP photographs can be looked at.");
  // Largest side at most MAX_SIDE, by sampling: detection works at a smaller size anyway, and a phone photograph is huge.
  const k = Math.min(1, MAX_SIDE / Math.max(w, h));
  const tw = Math.max(1, Math.round(w * k));
  const th = Math.max(1, Math.round(h * k));
  const rgb = new Uint8Array(tw * th * 3);
  for (let y = 0; y < th; y++)
    for (let x = 0; x < tw; x++) {
      const s = (Math.min(h - 1, Math.floor(y / k)) * w + Math.min(w - 1, Math.floor(x / k))) * 4;
      const d = (y * tw + x) * 3;
      rgb[d] = rgba[s];
      rgb[d + 1] = rgba[s + 1];
      rgb[d + 2] = rgba[s + 2];
    }
  return { w: tw, h: th, rgb };
}

/** The camera's rotation, applied: what a browser shows is what the boxes are measured on. */
async function upright(p: Pixels, bytes: Buffer): Promise<Pixels> {
  let o = 1;
  if (bytes[0] === 0xff) {
    try {
      o = (await need("exifr").orientation(bytes)) ?? 1;
    } catch {
      o = 1;
    }
  }
  if (![3, 6, 8].includes(o)) return p;
  const { w, h, rgb } = p;
  const [nw, nh] = o === 3 ? [w, h] : [h, w];
  const out = new Uint8Array(nw * nh * 3);
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const [nx, ny] = o === 3 ? [w - 1 - x, h - 1 - y] : o === 6 ? [h - 1 - y, x] : [y, w - 1 - x];
      const s = (y * w + x) * 3;
      const d = (ny * nw + nx) * 3;
      out[d] = rgb[s];
      out[d + 1] = rgb[s + 1];
      out[d + 2] = rgb[s + 2];
    }
  return { w: nw, h: nh, rgb: out };
}

async function main() {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  const bytes = Buffer.concat(chunks);
  const pix = await upright(await decode(bytes), bytes);

  const faceapi = need("@vladmandic/face-api/dist/face-api.node-wasm.js");
  const wasm = need("@tensorflow/tfjs-backend-wasm");
  wasm.setWasmPaths(join(dirname(need.resolve("@tensorflow/tfjs-backend-wasm/package.json")), "dist") + "/");
  const tf = faceapi.tf;
  await tf.setBackend("wasm");
  await tf.ready();
  const models = join(dirname(need.resolve("@vladmandic/face-api/package.json")), "model");
  await faceapi.nets.ssdMobilenetv1.loadFromDisk(models);
  await faceapi.nets.faceLandmark68Net.loadFromDisk(models);
  await faceapi.nets.faceRecognitionNet.loadFromDisk(models);

  const tensor = tf.tensor3d(pix.rgb, [pix.h, pix.w, 3], "int32");
  const found = await faceapi.detectAllFaces(tensor, new faceapi.SsdMobilenetv1Options({ minConfidence: 0.6 })).withFaceLandmarks().withFaceDescriptors();
  tensor.dispose();
  const clamp = (n: number) => Math.min(1, Math.max(0, n));
  const out = found.map((f: { detection: { box: { x: number; y: number; width: number; height: number }; score: number }; descriptor: Float32Array }) => {
    const b = f.detection.box;
    const x = clamp(b.x / pix.w);
    const y = clamp(b.y / pix.h);
    return { box: [x, y, Math.min(1 - x, b.width / pix.w), Math.min(1 - y, b.height / pix.h)], score: f.detection.score, embedding: Array.from(f.descriptor) };
  });
  // Wait for the pipe to take it all before exiting: on some systems an exit straight after a write cuts the answer short.
  await new Promise<void>((done) => process.stdout.write(JSON.stringify(out), () => done()));
}

main().then(
  () => process.exit(0),
  (e: Error) => {
    process.stderr.write(`${e.message}\n`);
    process.exit(2);
  },
);
