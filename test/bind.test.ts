/** The desk listens on this computer only unless told otherwise, and a wider bind says so. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { describe, it } from "node:test";
import { MW, tmp } from "./helpers.ts";

async function desk(args: string[]): Promise<{ out: string; reach: boolean }> {
  const proc = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", MW, "desk", "--port", "0", "--museum", join(tmp("bind"), "m"), "--state", tmp("bind-state"), ...args], { stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  proc.stdout.on("data", (d) => (out += d));
  proc.stderr.on("data", (d) => (out += d));
  try {
    for (let i = 0; i < 100 && !/Setup code/.test(out); i++) await new Promise((r) => setTimeout(r, 100));
    const port = /localhost:(\d+)\/desk/.exec(out)?.[1];
    const reach = !!port && (await fetch(`http://127.0.0.1:${port}/desk/`).then((r) => r.ok, () => false));
    return { out, reach };
  } finally {
    proc.kill();
  }
}

describe("mw desk binds", () => {
  it("to 127.0.0.1 by default, and says nobody else on the network can reach it", async () => {
    const r = await desk([]);
    assert.ok(r.reach);
    assert.match(r.out, /Listening on 127\.0\.0\.1 only/);
    assert.doesNotMatch(r.out, /from other devices/);
  });
  it("wider only on request, and then it lists the addresses to reach it by", async () => {
    const r = await desk(["--host", "0.0.0.0"]);
    assert.ok(r.reach);
    assert.doesNotMatch(r.out, /Listening on 127\.0\.0\.1 only/);
    assert.match(r.out, /Warning: .*Anyone on this network can reach the sign-in page/);
  });
});
