/**
 * /admin, opened: the generated museum's Sveltia (the vendored release, which
 * must be the npm package's file byte for byte) loads the generated config, signs
 * in with a token, and lists what is committed: an empty museum, then one
 * after mw pull --propose. GitHub is a stand-in answered from the museum's
 * own git repository (admin/github.ts). Needs Chromium: MW_CHROMIUM, or
 * Playwright's (npx playwright-core install chromium).
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright-core";
import { commit, devServer, executablePath, noBrowser } from "./admin/browser.ts";
import { githubStub } from "./admin/github.ts";
import { angiePage } from "./fixtures/angie/page.ts";
import { freshMuseum, mw, serve, stubModel, claimedIds } from "./helpers.ts";

const SVELTIA = fileURLToPath(new URL("../node_modules/@sveltia/cms/dist/", import.meta.url));
const pinned = (dir: string) => /vendor\/sveltia-cms-([\d.]+)\.js/.exec(readFileSync(join(dir, "public/admin/index.html"), "utf8"))![1];
type Opened = { page: Page; unknown: string[]; errors: string[]; text: () => Promise<string> };

async function openAdmin(browser: Browser, dir: string, url: string, owner: string, repo: string): Promise<Opened> {
  const version = pinned(dir);
  const pkg = JSON.parse(readFileSync(join(SVELTIA, "../package.json"), "utf8")).version;
  assert.equal(pkg, version, `the test serves Sveltia ${pkg}; the museum pins ${version}`);
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  assert.ok(readFileSync(join(dir, `public/admin/vendor/sveltia-cms-${version}.js`)).equals(readFileSync(join(SVELTIA, "sveltia-cms.js"))), "the vendored script is the package's file, unmodified");
  assert.ok(readFileSync(join(dir, "public/admin/vendor/chunks/react-dom.js")).equals(readFileSync(join(SVELTIA, "chunks/react-dom.js"))), "the chunk Sveltia loads beside its script is vendored too");
  assert.doesNotMatch(readFileSync(join(dir, "public/admin/index.html"), "utf8"), /unpkg|cdn\./, "no third-party script host");
  const stub = githubStub(dir, owner, repo);
  await page.route("https://api.github.com/**", (r) => stub.handle(r));
  // Fonts, icons and status pings: not needed to read the config or the repository.
  await page.route(/^https:\/\/(cdn\.jsdelivr\.net|www\.githubstatus\.com|unpkg\.com\/@sveltia\/cms\/package\.json)/, (r) => r.fulfill({ status: 404 }));
  await page.goto(`${url}admin/`);
  return { page, unknown: stub.unknown, errors, text: () => page.locator("body").innerText() };
}

async function signIn(o: Opened) {
  await o.page.getByText("Sign In Using Access Token").click();
  await o.page.locator("input").last().fill("ghp_stand_in");
  await o.page.keyboard.press("Enter");
  await o.page.getByText("Collections").first().waitFor({ timeout: 15_000 });
}

/** Each collection's label and entry count, from the sidebar. */
async function counts(page: Page): Promise<Record<string, number>> {
  await page.waitForTimeout(500);
  const text = await page.locator("body").innerText();
  const out: Record<string, number> = {};
  for (const label of ["Corrections", "Records", "Entities", "Open questions", "Evidence"]) {
    const m = new RegExp(`(?:^|\\n)${label}\\n(\\d+)`).exec(text);
    if (m) out[label] = Number(m[1]);
  }
  return out;
}

describe("/admin, opened in Chromium", { skip: noBrowser }, () => {
  let browser: Browser;
  const stops: (() => void)[] = [];
  before(async () => {
    browser = await chromium.launch({ executablePath });
  });
  after(async () => {
    await browser?.close();
    for (const stop of stops) stop();
  });

  it("an empty museum: the config loads, sign-in works, five collections, none with entries", async () => {
    const dir = freshMuseum("admin-empty");
    commit(dir);
    const { url, proc } = await devServer(dir);
    stops.push(() => proc.kill());
    const o = await openAdmin(browser, dir, url, "someone", "admin-empty");
    await o.page.getByText("Sign In Using Access Token").waitFor({ timeout: 15_000 });
    assert.match(await o.text(), /admin-empty · Curator/);
    await signIn(o);
    assert.deepEqual(await counts(o.page), { Corrections: 0, Records: 0, Entities: 0, "Open questions": 0, Evidence: 0 });
    assert.deepEqual(o.unknown, [], "every GitHub request answered");
    assert.deepEqual(o.errors, []);
    await o.page.close();
  });

  it("after mw pull --propose: records and the queue are listed, a plate opens with its caption", async () => {
    const fx = angiePage();
    const routes = new Map<string, { type: string; body: Uint8Array | string }>([["/post/angie", { type: "text/html", body: fx.html }]]);
    for (const [path, body] of fx.files) routes.set(path, { type: "image/jpeg", body });
    const site = await serve(routes);
    const model = await stubModel([["Watts Towers", "place"], ["Virginia Sullivan", "person"], ["Martinez Daily Standard", "organization"]]);
    stops.push(() => site.server.close(), () => model.server.close());
    const dir = freshMuseum("admin-pulled");
    const pulled = await mw(["pull", `${site.url}/post/angie`, "--propose", "--model-url", model.url, "--museum", dir]);
    assert.equal(pulled.code, 0, pulled.out);
    const queued = execFileSync("ls", [join(dir, "src/data/corrections")], { encoding: "utf8" }).split("\n").filter((f) => f.endsWith(".json")).length;
    commit(dir);
    const { url, proc } = await devServer(dir);
    stops.push(() => proc.kill());

    const o = await openAdmin(browser, dir, url, "someone", "admin-pulled");
    await signIn(o);
    assert.deepEqual(await counts(o.page), { Corrections: queued, Records: 11, Entities: 0, "Open questions": 0, Evidence: 0 });
    // The pulled records are unverified, so off the visitor view: the editor's lists (visitor-safe, Andrew 2026-12-21) don't carry their
    // words, and a proposal shows the span it names, not the caption beside it.
    const listed = await o.text();
    const [post, , plate2] = claimedIds(dir); // the page's text, then its plates, in the order the pull claimed them
    assert.match(listed, new RegExp(`name · ${post}#p\\d+ · proposed · (Watts Towers|Virginia Sullivan|Martinez Daily Standard)`));
    assert.doesNotMatch(listed, new RegExp(`${post}#p\\d+ — `), "no unverified record's words in the editor's lists");

    await o.page.goto(`${url}admin/#/collections/records/entries/${plate2}`);
    await o.page.getByText("Caption (verbatim)").first().waitFor({ timeout: 15_000 });
    const captions = await o.page.locator("textarea").evaluateAll((els) => els.map((e) => (e as HTMLTextAreaElement).value));
    assert.ok(captions.includes(fx.captions[1]), `the editor shows the caption verbatim: ${JSON.stringify(captions)}`);
    assert.deepEqual(o.unknown, []);
    assert.deepEqual(o.errors, []);
  });
});
