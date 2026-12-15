/**
 * The text reader that ships inside the packaged program: tesseract, built to
 * WebAssembly (tesseract.js), so it runs on the program's own Node on every
 * operating system with nothing installed. Takes an image's path, prints the
 * words it can read. Runs as a child of the box, one photograph at a time, so a
 * crash or a stuck read never takes the archive down with it.
 *
 * It sends nothing anywhere: the language data is a file beside the program and
 * `langPath` points at it, so the library has no reason to fetch anything.
 */
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const path = process.argv[2];
if (!path) {
  console.error("usage: ocr-wasm <image>");
  process.exit(2);
}
const require = createRequire(import.meta.url);
const langPath = join(dirname(require.resolve("@tesseract.js-data/eng/package.json")), "4.0.0_best_int");
const { createWorker } = await import("tesseract.js");
const worker = await createWorker("eng", 1, { langPath, gzip: true, cacheMethod: "none" });
try {
  // Sparse text (a label, a card): find words wherever they sit, like `tesseract --psm 11`.
  await worker.setParameters({ tessedit_pageseg_mode: "11" as never });
  const { data } = await worker.recognize(path);
  process.stdout.write(data.text);
} finally {
  await worker.terminate();
}
process.exit(0);
