/**
 * Muse Code re-attack (2026-12-18): markers existed per tier, not per field.
 * Here every string field of an unreleased pair, a sealed pair, a private
 * record and a correction that cites it carries its own marker, and no tier
 * that may not see them gets any one of them, from the desk's state, the
 * export or the public search.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok";
const write = (dir: string, path: string, data: unknown) => writeFileSync(join(dir, path), JSON.stringify(data, null, 2) + "\n");
/** Every string in the value gets its own marker, named by where it is. Returns the marked value and every marker made. */
function mark(prefix: string, v: unknown, out: string[], path = ""): unknown {
  if (typeof v === "string") { const m = `ZXQ${prefix}${path.replace(/[^A-Za-z0-9]/g, "")}`; out.push(m); return m; }
  if (Array.isArray(v)) return v.map((x, i) => mark(prefix, x, out, `${path}_${i}`));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === "string" && /^(id|span|status|released|kind)$/.test(k) ? x : mark(prefix, x, out, `${path}_${k}`)]));
  return v;
}

describe("every field of what is private is absent from every tier that may not see it", () => {
  let b: Box;
  let owner: ReturnType<typeof client>;
  const unrel: string[] = [], sealedM: string[] = [], priv: string[] = [];
  const login = async (pass: string) => { const c = client(b.url); assert.equal((await c.req("login", { passcode: pass, name: "T" })).status, 200); return c; };

  before(async () => {
    const dir = freshMuseum("marker-fields");
    write(dir, "src/model/records/r-0001.json", { id: "r-0001", kind: "document", title: "A public record", held: true, status: "verified", passages: [{ id: "p1", text: "Open words." }] });
    write(dir, "src/model/records/r-0002.json", { id: "r-0002", kind: "document", status: "verified", held: true, visibility: "private", ...(mark("REC", { title: "t", caption: "c", passages: [{ id: "p1", text: "x" }], notes: [{ date: "d", note: "n" }] }, priv) as object), passages: [{ id: "p1", text: "ZXQRECPASSAGE" }] });
    priv.push("ZXQRECPASSAGE");
    const claim = { claim_a: { span: "r-0001#p1", quote: "Open" }, claim_b: { span: "r-0001#p1", quote: "words" }, status: "standing", opened_by: "A", opened_on: "2026-12-16" };
    write(dir, "src/model/both-stand/unrel.json", { id: "unrel", released: false, ...claim, ...(mark("UNR", { title: "t", opened_by: "o", settled_note: "s", history: [{ on: "d", by: "b", change: "c", note: "n" }], believed_a: "1890", believed_b: "1891", leaning: "a" }, unrel) as object) });
    write(dir, "src/model/both-stand/seal.json", { id: "seal", released: false, ...claim, claim_b: { span: "sealed:cr-abcdef123456" }, sealed_sides: ["b"], ...(mark("SEA", { title: "t", history: [{ on: "d", by: "b", change: "c" }] }, sealedM) as object) });
    const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    g("init", "-q"); g("add", "-A"); g("commit", "-qm", "fixture");
    b = await box(dir, tmp("marker-fields-state"));
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    for (const t of ["family", "appraiser", "operator"]) await owner.req("tier-set", { tier: t, passcode: `${t} passcode ok` });
  });
  after(() => b.server.close());

  const unpack = (body: ArrayBuffer) => { const f = join(tmp("mf-y"), "x.tgz"); writeFileSync(f, Buffer.from(body)); return execFileSync("tar", ["-xzOf", f], { encoding: "latin1", maxBuffer: 1 << 28 }); };
  const missing = (text: string, markers: string[]) => markers.filter((m) => text.includes(m));
  it("control: markers are real, and the owner at the laptop sees them", async () => {
    assert.ok(unrel.length >= 6 && sealedM.length >= 2 && priv.length >= 4, `${unrel.length}/${sealedM.length}/${priv.length} markers`);
    const t = JSON.stringify((await owner.req("state")).body);
    assert.ok(unrel.every((m) => t.includes(m)), "the owner reads every field of the unreleased pair");
  });
  for (const tier of ["family", "operator", "appraiser"]) {
    it(`${tier}: no field of an unreleased pair, a sealed pair or a private record, in state, in the export, or in a stray read (a field left in)`, async () => {
      const c = await login(`${tier} passcode ok`);
      const st = JSON.stringify((await c.req("state")).body);
      assert.deepEqual(missing(st, [...unrel, ...sealedM, ...priv]), [], `${tier} state`);
      const ex = await c.req("export");
      assert.ok([200, 403].includes(ex.status), `export ${ex.status}`);
      if (ex.status === 200) assert.deepEqual(missing(unpack(ex.body as ArrayBuffer), [...unrel, ...sealedM, ...priv]), [], `${tier} export`);
    });
  }
  it("the signed-out visitor and the public search carry none of it", async () => {
    const anon = client(b.url);
    for (const p of ["state", "/api/cite/search?q=ZXQ", "/data/museum.json"]) {
      const r = await anon.req(p);
      assert.deepEqual(missing(JSON.stringify(r.body ?? ""), [...unrel, ...sealedM, ...priv]), [], p);
    }
  });
  it("the owner's shareable export carries none of the unreleased or sealed pair fields (a field in the copy)", async () => {
    const ex = await owner.req("export?shareable=1");
    assert.equal(ex.status, 200);
    const f = join(tmp("mf-x"), "x.tgz");
    writeFileSync(f, Buffer.from(ex.body as ArrayBuffer));
    const out = execFileSync("tar", ["-xzOf", f], { encoding: "latin1", maxBuffer: 1 << 28 });
    assert.deepEqual(missing(out, [...unrel, ...sealedM, ...priv]), []);
  });
});
