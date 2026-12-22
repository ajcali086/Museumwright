import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { it } from "node:test";
import { fileURLToPath } from "node:url";
import { freshMuseum, tmp } from "./helpers.ts";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const get = (port: string, path: string) =>
  new Promise<string>((ok) => {
    const r = request({ host: "127.0.0.1", port, path, headers: { host: `127.0.0.1:${port}` } }, (res) => {
      res.resume();
      res.on("end", () => ok(String(res.statusCode)));
    });
    r.setTimeout(3000, () => (r.destroy(), ok("timeout")));
    r.on("error", (e) => ok(`error ${(e as NodeJS.ErrnoException).code}`));
    r.end();
  });

it("MW-OVS-034 a folder named index.html does not take the box down", async () => {
  const dir = freshMuseum("ovs034");
  mkdirSync(join(dir, "public/odd/index.html"), { recursive: true });
  writeFileSync(join(dir, "public/odd/index.html/x.txt"), "x");
  const child = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", join(ROOT, "scripts/stress/box-child.ts"), dir, tmp("ovs034-state")], { stdio: ["ignore", "pipe", "pipe"] });
  let exited: string | undefined;
  child.on("exit", (code, sig) => (exited = `exited with code ${code} signal ${sig}`));
  try {
    const port = await new Promise<string>((ok, fail) => {
      child.stdout.on("data", (d) => { const m = /READY http:\/\/127\.0\.0\.1:(\d+)/.exec(String(d)); if (m) ok(m[1]); });
      setTimeout(() => fail(new Error("box did not start")), 20000);
    });
    assert.equal(await get(port, "/viewer.css"), "200");
    await get(port, "/odd/");
    await new Promise((r) => setTimeout(r, 500));
    assert.equal(exited, undefined, `the box ${exited} after one request for /odd/`);
    assert.equal(await get(port, "/viewer.css"), "200", "the box stopped answering after /odd/");
  } finally {
    child.kill();
  }
});
