/**
 * MW-OVS-009 / MW-OVS-010 (overseer, 2026-12-18): keeping a contradiction in a
 * museum with a vault must pass the museum's own check without putting the
 * private entry or its title in git, and entries kept before the vault must be
 * movable into sealed storage with the check still passing.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { answers } from "./fixtures/angie/answers.ts";
import { angiePage } from "./fixtures/angie/page.ts";
import { serve, stubModel, tmp } from "./helpers.ts";

process.env.MW_NOW = "2026-10-04T12:00:00Z";
process.env.MW_VAULT_FAST = "1";
const TITLE = "ZXQ-KEPT-TITLE-4412 born in 1917, or 1919?";
const OWNER = "owner passcode ok";

describe("keeping a contradiction with a vault", () => {
  let site: Awaited<ReturnType<typeof serve>>;
  let model: Awaited<ReturnType<typeof stubModel>>;
  const boxes: Box[] = [];
  const make = async (name: string) => {
    const root = tmp(name);
    const b = await box(join(root, "museum"), join(root, "state"));
    boxes.push(b);
    const c = client(b.url);
    await c.req("setup", { code: b.setupCode, passcode: OWNER, name: "Andrew" });
    await c.req("create", { mode: "new", name: "Kept Museum" });
    const pulled = await c.req("pull", { url: `${site.url}/post/angie`, propose: true, modelUrl: model.url });
    assert.equal(pulled.body.ok, true, JSON.stringify(pulled.body));
    return { b, c, dir: join(root, "museum") };
  };
  const contradiction = async (c: ReturnType<typeof client>) => (await c.req("state")).body.queue.find((q: { kind: string; status: string }) => q.kind === "contradiction");
  const log = (dir: string) => execFileSync("git", ["log", "-p", "--all"], { cwd: dir, encoding: "utf8", maxBuffer: 1 << 28 });

  before(async () => {
    const fx = angiePage();
    const routes = new Map<string, { type: string; body: Uint8Array | string }>([["/post/angie", { type: "text/html", body: fx.html }]]);
    for (const [path, body] of fx.files) routes.set(path, { type: "image/jpeg", body });
    site = await serve(routes);
    model = await stubModel([], answers);
  });
  after(() => { for (const b of boxes) b.server.close(); site.server.close(); model.server.close(); });

  it("keeping a contradiction in a museum with a vault passes the check and leaves the entry out of git (MW-OVS-009)", async () => {
    const { c, dir } = await make("zzk-a");
    assert.equal((await c.req("vault-init", { passcode: OWNER })).body.ok, true);
    const q = await contradiction(c);
    const k = await c.req("keep", { id: q.id, title: TITLE });
    assert.equal(k.body.ok, true, JSON.stringify(k.body));
    const st = (await c.req("state")).body;
    assert.equal(st.check.ok, true, JSON.stringify(st.check.problems));
    assert.ok(st.bothStand.some((e: { title: string }) => e.title === TITLE), "the owner reads it");
    assert.ok(!existsSync(join(dir, "src/model/both-stand")) || readdirSync(join(dir, "src/model/both-stand")).filter((f) => f.endsWith(".json")).length === 0, "no entry file in git");
  });

  it("no commit message or diff names the private title (MW-OVS-010)", async () => {
    const { c, dir: d } = await make("zzk-b");
    await c.req("vault-init", { passcode: OWNER });
    const q = await contradiction(c);
    assert.equal((await c.req("keep", { id: q.id, title: TITLE })).body.ok, true);
    const all = log(d);
    assert.ok(!all.includes("ZXQ-KEPT-TITLE-4412"), "the title is in git history");
    assert.match(all, /Both stand: a private entry \(from /);
  });

  it("moving entries kept before the vault into sealed storage leaves the check passing (MW-OVS-009)", async () => {
    const { c, dir } = await make("zzk-c");
    const q = await contradiction(c);
    assert.equal((await c.req("keep", { id: q.id, title: TITLE })).body.ok, true);
    assert.equal((await c.req("vault-init", { passcode: OWNER })).body.ok, true);
    assert.deepEqual((await c.req("state")).body.sealedMove.waiting.length, 1);
    const mv = await c.req("both-stand-seal-move", {});
    assert.equal(mv.body.ok, true, JSON.stringify(mv.body));
    const st = (await c.req("state")).body;
    assert.equal(st.check.ok, true, JSON.stringify(st.check.problems));
    assert.deepEqual(st.sealedMove.waiting, []);
    assert.ok(!existsSync(join(dir, "src/model/both-stand")) || readdirSync(join(dir, "src/model/both-stand")).filter((f) => f.endsWith(".json")).length === 0);
  });
});
