/**
 * MW-OVS-041 on every surface (Chief's ruling, relayed by Andrew, 2026-12-25: "Verify server / build-public / shareable / locked"): a
 * private title, or sealed words, hidden by a hand-written page's own markup. Each attack is named. Data: SYNTHETIC (made-up names).
 */
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { sealOcr } from "../src/ocrstore.ts";
import { box, client, type Box } from "./admin/box.ts";
import { freshMuseum, run, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const OWNER = "owner passcode ok", IDLE = 700, MW = fileURLToPath(new URL("../bin/mw.mjs", import.meta.url));
const back = (s: string) => [...s].reverse().join("");
const v = { rights_holder: "unknown", held: true, status: "verified", credit: "", kind: "document" };
const git = (cwd: string, ...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd, encoding: "utf8", stdio: "pipe" });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const PAGES: [string, string][] = [
  ["split.html", "The Quill<b></b>feather Letters"], ["comment.html", "The Quill<!-- x -->feather Letters"], ["named.html", "The&nbsp;Quillfeather&nbsp;Letters"],
  ["math.html", `The ${[..."Quillfeather"].map((c) => `&${c}opf;`).join("")} Letters`], ["back.html", `<bdo dir="rtl">${back("The Quillfeather Letters")}</bdo>`],
  ["drawing.svg", `<svg xmlns="http://www.w3.org/2000/svg"><text>The Quill<tspan>feather</tspan> Letters</text></svg>`], ["link.html", `<a href="/The%20Quillfeather%20Letters">x</a>`],
  ...["The Quill</div>feather Letters", "The Quill<tr>feather Letters", "The Quill<head>feather Letters", `The Quill<img alt="">feather Letters`, "The Quill<input type=hidden>feather Letters", "The <ruby>Quill<rt>x</rt></ruby>feather Letters",
    `The <span style="direction:rtl;unicode-bidi:bidi-override">${back("Quillfeather")}</span> Letters`, `<span style="direction:rtl;unicode-bidi:bid\\69-override">${back("The Quillfeather Letters")}</span>`,
    `The <input value="Quillfeather"> Letters`, `The <input placeholder="Quillfeather"> Letters`, `The Quill<img src="x.jpg" alt="feather"> Letters`, `The <input type=submit value="Quillfeather"> Letters`, `The <textarea placeholder="Quillfeather"></textarea> Letters`, `The <select><option label="Quillfeather"></select> Letters`,
    `The <select><option disabled>x<option>Quillfeather</select> Letters`, `The <select><optgroup disabled label=g><option>x</optgroup><option>Quillfeather</select> Letters`, `The <input value="Quill\nfeather"> Letters`, `The <input value="Quill&#10;feather"> Letters`,
    `The <input placeholder="Quill\nfeather"> Letters`, `The <img title="Quillfeather"> Letters`, `The <input value="Quill&#12feather"> Letters`, `<pre>The Quill&#13feather Letters</pre>`, `The Quill&#11;feather Letters`, `The Quill&#129;feather Letters`,
  ].map((t, i): [string, string] => [`more-${String(i).padStart(2, "0")}.html`, t]),
];
const SEALED = "sealed.html", CLEAN = "clean.html";

describe("a private title hidden by markup, on every surface (MW-OVS-041)", () => {
  let dir: string, bare: string, b: Box, owner: ReturnType<typeof client>;
  const status = async (f: string) => { const r = await fetch(`${b.url}/${f}`); await r.arrayBuffer(); return r.status; };
  const signIn = async () => { owner = client(b.url); assert.equal((await owner.req("login", { passcode: OWNER, name: "Owner" })).status, 200); };
  before(async () => {
    dir = freshMuseum("shown-surfaces");
    writeFileSync(join(dir, "src/model/records/r-0001.json"), JSON.stringify({ ...v, id: "r-0001", title: "Mill ledger" }, null, 2) + "\n");
    writeFileSync(join(dir, "src/model/records/r-0009.json"), JSON.stringify({ ...v, id: "r-0009", title: "The Quillfeather Letters", visibility: "private", source: { file: "q.jpg", input_hash: "aa11", bytes_hashes: ["aa11"], extracted_at: "2026-12-01T00:00:00Z" } }, null, 2) + "\n");
    for (const w of ["public", "papers"]) {
      mkdirSync(join(dir, w), { recursive: true });
      for (const [f, t] of PAGES) writeFileSync(join(dir, w, f), t.startsWith("<svg") ? t : `<p>${t}</p>`);
      writeFileSync(join(dir, w, CLEAN), "<p>The <b>mill</b>&nbsp;and its caf&eacute;.</p>");
    }
    git(dir, "init", "-q", "-b", "main"); git(dir, "add", "-A"); git(dir, "commit", "-qm", "fixture");
    bare = join(tmp("shown-remote"), "r.git"); git(dir, "init", "-q", "--bare", bare);
    b = await box(dir, tmp("shown-state"), { idleMs: IDLE });
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: OWNER, name: "Owner" });
    await owner.req("vault-init", { passcode: OWNER });
    assert.equal((await owner.req("remote", { repo: bare })).body.ok, true);
    sealOcr(dir, "aa11", "ocr", "Certificate number ZR4418 issued to the bearer at the Pellingham assay office on the ninth of March.");
  });
  after(() => b?.server.close());

  it("attack: the site build stops and names each page, not what it matched", () => {
    const r = run(dir, "scripts/build-public.ts");
    assert.notEqual(r.code, 0);
    for (const [f] of PAGES) assert.ok(r.out.includes(`public/${f}`), f);
    assert.ok(!r.out.includes(CLEAN) && !/Quill/.test(r.out));
  });
  it("attack: the push and `mw sync` are refused, and nothing reaches the remote", async () => {
    const all = PAGES.map(([f]) => f), at = (f: string) => join(dir, "public", f), kept = new Map(all.map((f) => [f, readFileSync(at(f))]));
    for (let k = 0; k < all.length; k += 10) { // a refusal names the first 12
      const here = all.slice(k, k + 10);
      for (const f of all) if (here.includes(f)) writeFileSync(at(f), kept.get(f)!); else rmSync(at(f), { force: true });
      git(dir, "add", "-A"); git(dir, "commit", "-qm", `group ${k}`);
      await signIn();
      const r = await owner.req("sync", { action: "push" });
      assert.equal(r.status, 409, JSON.stringify(r.body));
      const s = spawnSync(process.execPath, [MW, "sync", "--museum", dir], { encoding: "utf8", env: { ...process.env, MW_PASSCODE: OWNER } });
      assert.notEqual(s.status, 0);
      for (const out of [r.body.refusal as string, s.stdout + s.stderr]) for (const f of here) assert.ok(out.includes(`public/${f}`), `${f}: ${out}`);
    }
    for (const f of all) writeFileSync(at(f), kept.get(f)!);
    git(dir, "add", "-A"); git(dir, "commit", "-qm", "all back");
    assert.throws(() => git(bare, "rev-parse", "--verify", "main"));
  });
  it("attack: the shareable copy leaves each file out; the clean one stays", async () => {
    await signIn();
    const at = tmp("shown-x"), r = await owner.req("export?shareable=1");
    assert.equal(r.status, 200);
    writeFileSync(join(at, "x.tar.gz"), Buffer.from(r.body as ArrayBuffer));
    execFileSync("tar", ["-xzf", join(at, "x.tar.gz"), "-C", at]);
    for (const w of ["public", "papers"]) {
      for (const [f] of PAGES) assert.equal(existsSync(join(at, w, f)), false, `${w}/${f}`);
      assert.equal(existsSync(join(at, w, CLEAN)), w === "public", `${w}: only what is on the site goes`);
    }
  });
  it("attack: the box serves none of them, unlocked or locked, nor sealed words split by a tag; the clean one is served in both", async () => {
    writeFileSync(join(dir, "public", SEALED), "<p>Certificate num<b></b>ber ZR4418 issued to the bear<i>er</i> at the Pelling<wbr>ham assay office</p>");
    await signIn();
    for (const f of [...PAGES.map(([n]) => n), SEALED]) assert.equal(await status(f), 404, `unlocked: ${f}`);
    assert.equal(await status(CLEAN), 200, "unlocked");
    await sleep(IDLE + 400);
    for (const f of [...PAGES.map(([n]) => n), SEALED]) assert.equal(await status(f), 404, `locked: ${f}`);
    assert.equal(await status(CLEAN), 200, "locked: judged clean while unlocked");
  });
});
