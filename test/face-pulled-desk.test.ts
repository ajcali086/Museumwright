/**
 * MW-DEFECT-001-C at the desk: a collection whose only pictures came from a
 * pulled page (plain files in public/images/uploads, image records) used to scan
 * "0 of 0" and say nothing. It now looks at them, names the result in a summary
 * the owner can see, groups the faces, serves the crops, and gives a report to copy.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser } from "playwright-core";
import { box, client, type Box } from "./admin/box.ts";
import { executablePath, noBrowser } from "./admin/browser.ts";
import { PROBE_PNG, PROBE_WEBP } from "../src/faceprobe.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const PASS = "owner passcode ok";
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

describe("pulled-page pictures at the desk (MW-DEFECT-001-C)", () => {
  let b: Box;
  let dir: string;
  let c: ReturnType<typeof client>;
  let browser: Browser | undefined;
  const files = [0, 1, 2].map((i) => (i % 2 ? Buffer.concat([PROBE_WEBP, Buffer.from(`w${i}`)]) : Buffer.concat([PROBE_PNG, Buffer.from(`p${i}`)])));
  before(async () => {
    dir = freshMuseum("pulled-desk");
    files.forEach((f, i) => {
      mkdirSync(join(dir, "public/images/uploads"), { recursive: true });
      mkdirSync(join(dir, "src/model/records"), { recursive: true });
      const rel = `public/images/uploads/pic-${i}.${i % 2 ? "webp" : "png"}`;
      writeFileSync(join(dir, rel), f);
      writeFileSync(join(dir, `src/model/records/pic-${i}.json`), JSON.stringify({ id: `pic-${i}`, kind: "image", title: `Plate ${i}`, media: [rel], source: { url: "https://example.org/p" } }));
    });
    const map = Object.fromEntries(files.map((f) => [sha(f), 1]));
    const stub = join(tmp("pd-stub"), "reader.mjs");
    writeFileSync(stub, `import { createHash } from "node:crypto";\nconst map = ${JSON.stringify(map)};\nconst c = []; for await (const d of process.stdin) c.push(d);\nconst h = createHash("sha256").update(Buffer.concat(c)).digest("hex");\nif (!(h in map)) { console.log("[]"); process.exit(0); }\nconsole.log(JSON.stringify([{ box: [0.2, 0.1, 0.3, 0.4], score: 0.99, embedding: Array.from({ length: 16 }, (_, d) => (d === 1 ? 1 : 0.01 * d)) }]));\n`);
    process.env.MW_FACE_CMD = `"${process.execPath}" "${stub}"`;
    b = await box(dir, tmp("pd-state"));
    c = client(b.url);
    await c.req("setup", { code: b.setupCode, passcode: PASS, name: "Owner" });
    assert.equal((await c.req("vault-init", { passcode: PASS })).status, 200);
    browser = noBrowser ? undefined : await chromium.launch({ executablePath });
  });
  after(async () => {
    await browser?.close();
    b?.server.close();
    delete process.env.MW_FACE_CMD;
  });

  it("the scan looks at them, says what it found, groups the faces and serves the crops", async () => {
    assert.equal((await c.req("faces-scan", {})).body.ok, true);
    let j: any;
    for (let i = 0; i < 100; i++) {
      j = (await c.req("faces")).body.job;
      if (j && j.state !== "working") break;
      await new Promise((ok) => setTimeout(ok, 100));
    }
    assert.equal(j.state, "done");
    assert.equal(j.total, 3, "the three pulled pictures, not zero");
    assert.match(j.summary, /^Looked at 3 pictures: 3 with faces \(3 faces found\)/);
    const v = (await c.req("faces")).body;
    assert.equal(v.proposals.length, 1, "the three faces are one group to ask about");
    const url = v.proposals[0].faces[0].media as string;
    assert.match(url, /public%2Fimages%2Fuploads%2Fpic-/);
    const pic = await c.req(url.replace("/desk/api/", ""));
    assert.equal(pic.status, 200, "the crop's picture opens in the desk");
  });

  it("the diagnostic report route answers with counts and no file name", async () => {
    const r = (await c.req("faces-diagnose")).body;
    assert.equal(r.ok, true);
    assert.match(r.report, /plain page pictures 3/);
    assert.match(r.report, /Reader test, WebP picture: opened/);
    assert.doesNotMatch(r.report, /pic-\d|Plate/);
    const t = (await c.req("faces-selftest", {})).body;
    assert.match(t.summary, /started and opened both test pictures/);
  });

  it("the People tab shows the summary and the two buttons", { skip: noBrowser }, async () => {
    const page = await browser!.newPage({ viewport: { width: 900, height: 1100 } });
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`${b.url}/desk/`);
    await page.getByLabel("Passcode").fill(PASS);
    await page.getByLabel(/Your name/).fill("Owner");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.goto(`${b.url}/desk/#/people`);
    await page.locator("#faces-summary").waitFor();
    assert.match(await page.locator("#faces-summary").innerText(), /Looked at 3 pictures/);
    await page.locator("#faces-trouble summary").click();
    await page.locator("#faces-selftest").click();
    await page.getByText(/started and opened both test pictures/).waitFor();
    await page.locator("#faces-diagnose").click();
    await page.locator("#faces-report").waitFor({ state: "visible" });
    assert.match(await page.locator("#faces-report").inputValue(), /Museumwright face reader report/);
    assert.deepEqual(errors, []);
    await page.close();
  });
});
