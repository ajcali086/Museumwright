/** B2: /admin on a generated museum never shows a third-party CMS error. The Desk is the admin. */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { box, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";

describe("/admin on a fresh museum", () => {
  let b: Box | undefined;
  after(() => void b?.server.close());
  it("sends the visitor to the Desk, with no CMS script and no config error", async () => {
    const dir = freshMuseum("admin-redirect");
    b = await box(dir, tmp("admin-state"));
    for (const p of ["/admin", "/admin/", "/admin/config.yml", "/admin/index.html"]) {
      const r: Response = await fetch((b as Box).url + p, { redirect: "manual" });
      assert.equal(r.status, 302, p);
      assert.equal(r.headers.get("location"), "/desk/", p);
      const body = await r.text();
      assert.doesNotMatch(body, /<script/i, p);
      assert.doesNotMatch(body, /sveltia|configuration/i, p);
      assert.match(body, /Open the Desk/);
    }
  });
  it("the generated museum's own admin page loads only a pinned, vendored script", () => {
    const html = readFileSync(join(freshMuseum("admin-static"), "public/admin/index.html"), "utf8");
    const srcs = [...html.matchAll(/<script[^>]*\ssrc="([^"]+)"/g)].map((m) => m[1]);
    assert.ok(srcs.length > 0);
    for (const s of srcs) assert.match(s, /^\/admin\/vendor\/sveltia-cms-\d+\.\d+\.\d+\.js$/, s);
  });
});
