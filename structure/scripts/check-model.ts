/**
 * The model's checks, for CI and by hand (npm run check:model): prints every
 * problem and exits 1 if there are any. An empty museum passes.
 */
import { fileURLToPath } from "node:url";
import { oddFiles, sayRefused } from "./lib/publicfiles.ts";
import { problems } from "./lib/validate.ts";

const root = new URL("../", import.meta.url);
// Before anything is read: a pipe or a device where a file should be would hold the check for ever.
const odd = sayRefused({ odd: oddFiles(fileURLToPath(root)) }, "so nothing was checked");
const found = odd.length ? odd : problems(root);
if (found.length) {
  console.error(`model check failed (${found.length}):\n  ${found.join("\n  ")}`);
  process.exit(1);
}
console.log("model check passed");
