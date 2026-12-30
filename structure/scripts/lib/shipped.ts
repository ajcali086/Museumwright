/**
 * The built-in editor's own scripts, by the SHA-256 of what Museumwright ships (Andrew, 2026-12-30). Nothing in them is the owner's writing
 * while they are byte for byte those files, so the notes gate needn't read two megabytes of them again on every save. Only a file at that very
 * path with those very bytes is passed over: one changed by a single letter, or put anywhere else, is read like any other page.
 * A new editor means a new line here (public/admin/vendor/README.md); a test holds the list to the files.
 */
import { createHash } from "node:crypto";

const SHIPPED = new Map([
  ["public/admin/vendor/sveltia-cms-0.227.2.js", "31bce659648f30d4782a8d7aabb67ac8cda7e742fb5ef48ab1d3a46966bd7ff8"],
  ["public/admin/vendor/chunks/react-dom.js", "ab9719bfc0e9e4d67b29e44ac1e57dffa9588ba7f58e5400c0504a4189ed87cd"],
]);
export const asShipped = (path: string, read: () => Uint8Array): boolean => {
  const sum = SHIPPED.get(path);
  return sum !== undefined && createHash("sha256").update(read()).digest("hex") === sum;
};
export const shippedPaths = [...SHIPPED.keys()];
