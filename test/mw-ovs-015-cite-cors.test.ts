/**
 * MW-OVS-015: the box's citation lookup (/api/cite, /api/mcp)
 * tells every website "any origin may read me" (Access-Control-Allow-Origin: *).
 * The box listens on 127.0.0.1, so no DNS rebinding is needed: any page the
 * owner opens can read the museum's whole citable text, search it and call the
 * MCP tools from the owner's own browser, including a museum that has never
 * been published. The static cite.json on a public host can stay open; the
 * box's live copy should answer only its own pages.
 *
 * Fails before a fix, passes after.
 */
import assert from "node:assert/strict";
import { request } from "node:http";
import { after, before, describe, it } from "node:test";
import { box, type Box } from "./admin/box.ts";
import { freshMuseum, run, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";

const call = (b: Box, method: string, path: string, headers: Record<string, string>, body?: string) =>
  new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; text: string }>((ok, fail) => {
    const u = new URL(b.url);
    const r = request({ host: "127.0.0.1", port: u.port, method, path, headers: { host: `127.0.0.1:${u.port}`, ...headers, ...(body ? { "content-length": String(Buffer.byteLength(body)) } : {}) } }, (res) => {
      let t = "";
      res.on("data", (c) => (t += c));
      res.on("end", () => ok({ status: res.statusCode ?? 0, headers: res.headers, text: t }));
    });
    r.on("error", fail);
    r.end(body);
  });

describe("MW-OVS-015 the box's citation lookup answers only its own pages", () => {
  let b: Box;
  before(async () => {
    const dir = freshMuseum("ovs015");
    run(dir, "scripts/build-public.ts");
    b = await box(dir, tmp("ovs015-state"));
  });
  after(() => b?.server.close());

  it("a foreign page is not told it may read /api/cite", async () => {
    const r = await call(b, "GET", "/api/cite/search?q=museum", { origin: "https://evil.example" });
    const acao = r.headers["access-control-allow-origin"];
    assert.ok(acao !== "*" && acao !== "https://evil.example", `access-control-allow-origin: ${acao}`);
  });

  it("a foreign page's preflight for /api/mcp is not granted", async () => {
    const r = await call(b, "OPTIONS", "/api/mcp", { origin: "https://evil.example", "access-control-request-method": "POST", "access-control-request-headers": "content-type" });
    const acao = r.headers["access-control-allow-origin"];
    assert.ok(acao !== "*" && acao !== "https://evil.example", `access-control-allow-origin: ${acao}`);
  });

  it("the box's own page still reads it", async () => {
    const r = await call(b, "GET", "/api/cite", {});
    assert.equal(r.status, 200);
  });
});
