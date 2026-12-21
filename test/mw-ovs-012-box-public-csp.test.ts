/**
 * MW-OVS-012 probe: the box serves the public museum from the same origin as
 * the Desk (same host and port). 0.1.17 says "the box and the local viewer
 * server send the same headers" as the generated museum, but the box sends no
 * Content-Security-Policy for anything under public/, and an SVG there is sent
 * as image/svg+xml with nothing stopping its script. An SVG can reach
 * public/images/uploads through the museum's own /admin editor (Sveltia's media
 * folder) and a pull, so a script in it would run on the Desk's origin, where
 * the owner's Desk cookie is sent and the Desk's own write header can be set.
 *
 * Fails before a fix, passes after.
 */
import assert from "node:assert/strict";
import { request } from "node:http";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, type Box } from "./admin/box.ts";
import { freshMuseum, run, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";

const get = (b: Box, path: string) =>
  new Promise<{ status: number; headers: Record<string, string | string[] | undefined> }>((ok, fail) => {
    const u = new URL(b.url);
    const r = request({ host: "127.0.0.1", port: u.port, method: "GET", path, headers: { host: `127.0.0.1:${u.port}` } }, (res) => {
      res.resume();
      res.on("end", () => ok({ status: res.statusCode ?? 0, headers: res.headers }));
    });
    r.on("error", fail);
    r.end();
  });

describe("MW-OVS-012 the box holds its public pages to a script policy", () => {
  let b: Box;
  before(async () => {
    const dir = freshMuseum("ovs012");
    run(dir, "scripts/build-public.ts");
    writeFileSync(join(dir, "public/images/uploads/logo.svg"), '<svg xmlns="http://www.w3.org/2000/svg"><script>fetch("/desk/api/state",{headers:{"x-mw-desk":"1"}})</script></svg>');
    b = await box(dir, tmp("ovs012-state"));
  });
  after(() => b?.server.close());

  it("the viewer page carries the same policy as the published museum", async () => {
    const r = await get(b, "/");
    assert.equal(r.status, 200);
    const csp = String(r.headers["content-security-policy"] ?? "");
    assert.match(csp, /script-src 'self'/, "no Content-Security-Policy on the box's viewer");
    assert.doesNotMatch(csp, /unsafe-inline|unsafe-eval/);
  });

  it("an SVG under public/ cannot run script on the Desk's origin", async () => {
    const r = await get(b, "/images/uploads/logo.svg");
    assert.equal(r.status, 200);
    const csp = String(r.headers["content-security-policy"] ?? "");
    // Either it is not sent as a live SVG document, or a policy forbids its script.
    const inert = !/image\/svg\+xml/.test(String(r.headers["content-type"])) || /sandbox/.test(csp) || /script-src 'none'|default-src 'none'/.test(csp);
    assert.ok(inert, `served as ${r.headers["content-type"]} with policy "${csp}"`);
  });
});
