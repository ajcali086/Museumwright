/**
 * The generated museum ships with security headers, and its viewer holds
 * no inline script or style, so the policy needs no 'unsafe-inline'.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const cfg = JSON.parse(readFileSync(new URL("../structure/vercel.json", import.meta.url), "utf8"));
const headers = (source: string) =>
  Object.fromEntries(cfg.headers.find((h: { source: string }) => h.source === source).headers.map((h: { key: string; value: string }) => [h.key, h.value]));

describe("structure/vercel.json", () => {
  it("sends the basic headers everywhere", () => {
    const h = headers("/(.*)");
    for (const k of ["X-Content-Type-Options", "Referrer-Policy", "X-Frame-Options", "Cross-Origin-Opener-Policy", "Cross-Origin-Resource-Policy", "Permissions-Policy"]) assert.ok(h[k], k);
  });
  it("holds the viewer to a strict policy, and leaves /admin out of it", () => {
    const csp = headers("/((?!admin(?:/|$)).*)")["Content-Security-Policy"];
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
    assert.match(csp, /script-src 'self'/);
    const html = readFileSync(new URL("../structure/public/index.html", import.meta.url), "utf8");
    assert.doesNotMatch(html.replace(/<!--[\s\S]*?-->/g, ""), /<script(?![^>]*\ssrc=)|\sstyle=/);
  });
});
