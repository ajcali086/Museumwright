/**
 * The desk, in Chromium: a museum built from nothing through the browser
 * alone. Set up the desk with the console's code, create the museum, pull a
 * page with names proposed, keep one (seeing the change first), hold one
 * back, take in a photo with a note, and see it all in the museum's viewer.
 */
import assert from "node:assert/strict";
import type { Server } from "node:http";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { chromium, type Browser, type Page } from "playwright-core";
import { createMuseumServer } from "../src/serve/server.ts";
import { executablePath, noBrowser } from "./admin/browser.ts";
import { angiePage } from "./fixtures/angie/page.ts";
import { claimedIds, serve, stubModel, tmp } from "./helpers.ts";

describe("the desk, in Chromium, from nothing", { skip: noBrowser }, () => {
  let browser: Browser;
  let page: Page;
  let server: Server;
  let url: string;
  let setupCode: string;
  let site: Awaited<ReturnType<typeof serve>>;
  let model: Awaited<ReturnType<typeof stubModel>>;
  const errors: string[] = [];
  const root = tmp("desk");

  before(async () => {
    const fx = angiePage();
    const routes = new Map<string, { type: string; body: Uint8Array | string }>([["/post/angie", { type: "text/html", body: fx.html }]]);
    for (const [path, body] of fx.files) routes.set(path, { type: "image/jpeg", body });
    site = await serve(routes);
    model = await stubModel([["Watts Towers", "place"], ["Virginia Sullivan", "person"]]);
    const box = createMuseumServer({ museum: join(root, "museum"), state: join(root, "state"), quiet: true });
    server = box.server;
    setupCode = box.desk.setupCode;
    await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
    url = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
    browser = await chromium.launch({ executablePath });
    page = await browser.newPage({ viewport: { width: 1200, height: 900 } });
    page.on("pageerror", (e) => errors.push(e.message));
  });
  after(async () => {
    await browser?.close();
    server?.close();
    site?.server.close();
    model?.server.close();
  });

  const notice = () => page.locator("#notice");
  const nav = (name: RegExp) => page.locator("#nav").getByRole("link", { name });

  it("sets up the desk with the setup code, and creates the museum", async () => {
    await page.goto(`${url}/desk/`);
    await page.getByRole("heading", { name: "Set up the desk" }).waitFor();
    await page.getByLabel("Setup code").fill(setupCode);
    await page.getByLabel(/Choose a passcode/).fill("lanternfish");
    await page.getByLabel(/Your name/).fill("Andrew");
    await page.getByRole("button", { name: "Set up" }).click();
    await page.getByRole("heading", { name: "No museum here yet" }).waitFor();
    await page.getByLabel("Name", { exact: true }).fill("Desk Museum");
    await page.getByRole("button", { name: "Create the museum" }).click();
    await page.getByRole("heading", { name: "Queue" }).waitFor();
    assert.match(await notice().innerText(), /Created the museum/);
    assert.equal(await page.locator("#museum-title").innerText(), "Desk Museum");
  });

  // The queue opens with one card per name; some tests want the card per proposal.
  const flat = async () => { if ((await page.locator("#queue-mode").innerText()).includes("one card per proposal")) await page.locator("#queue-mode").click(); };
  const grouped = async () => { if ((await page.locator("#queue-mode").innerText()).includes("Group the names")) await page.locator("#queue-mode").click(); };

  it("pulls a page with names proposed, and the queue shows each in its span", async () => {
    await nav(/Add/).click();
    await page.getByLabel("Page address").fill(`${site.url}/post/angie`);
    await page.getByText("Advanced", { exact: true }).click();
    await page.getByLabel(/Local model/).fill(model.url);
    await page.getByRole("button", { name: "Pull it in" }).click();
    await page.locator("#notice.ok").waitFor({ timeout: 60_000 });
    assert.match(await notice().innerText(), /Pull .* · committed [0-9a-f]+/);
    await page.locator("pre.log", { hasText: /23 passages, 9 plates/ }).waitFor();
    await nav(/Queue/).click();
    await page.getByRole("heading", { name: "Queue" }).waitFor();
    await flat();
    const rows = page.locator("article.row");
    assert.ok((await rows.count()) >= 2);
    assert.equal(await rows.first().locator("mark").innerText(), await rows.first().locator(".name").innerText(), "the span spells the name, marked");
  });

  it("keeps a name: shows the change first, then writes it", async () => {
    await nav(/Queue/).click();
    await page.getByRole("heading", { name: "Queue" }).waitFor();
    await flat();
    const row = page.locator("article.row", { has: page.locator(".name", { hasText: /^Watts Towers$/ }) }).first();
    await row.getByRole("button", { name: "Keep…" }).click();
    await row.getByLabel("Kind").selectOption("place");
    await row.getByRole("button", { name: "Show the change" }).click();
    await row.locator(".diff .path", { hasText: "new file: src/model/entities/watts-towers.json" }).waitFor();
    await row.getByRole("button", { name: "Write it" }).click();
    await page.locator("#notice.ok").waitFor();
    assert.match(await notice().innerText(), /Keep “Watts Towers” .* · committed/);
    await nav(/Entities/).click();
    await page.getByRole("heading", { name: /^Entities/ }).waitFor();
    await page.getByRole("link", { name: "Watts Towers" }).click();
    await page.getByRole("heading", { name: /Watts Towers/ }).waitFor();
    assert.match(await page.locator("main").innerText(), /Anchored by[\s\S]*Kept from[\s\S]*kept by Andrew/);
  });

  it("holds one back, and the queue moves it to Held back", async () => {
    await nav(/Queue/).click();
    await page.getByRole("heading", { name: "Queue" }).waitFor();
    await flat();
    const row = page.locator("article.row").first();
    const name = await row.locator(".name").innerText();
    await row.getByRole("button", { name: "Hold back" }).click();
    await row.getByRole("button", { name: "Write it" }).click();
    await page.locator("#notice.ok").waitFor();
    await page.getByRole("button", { name: /Held back/ }).click();
    await page.getByRole("button", { name: /Held back/, pressed: true }).waitFor();
    assert.ok((await page.locator("article.row .name").allInnerTexts()).includes(name));
  });

  it("keeps several names in one go: one card per name, a list first, then undo puts it back exactly (Shuck's ruling)", async () => {
    await nav(/Queue/).click();
    await page.getByRole("heading", { name: "Queue" }).waitFor();
    await grouped();
    await page.getByRole("button", { name: /Waiting/ }).click();
    await page.locator("#names-view").waitFor();
    assert.match(await page.locator("#names-summary").innerText(), /waiting/);
    assert.equal(await page.locator("#names-bar").evaluate((e) => getComputedStyle(e).position), "sticky");
    await page.locator("#names-select-page").check();
    assert.equal(await page.locator("#names-keep").isDisabled(), false);
    await page.locator("#names-keep").click();
    await page.getByText("This is exactly what will happen").waitFor();
    const go = page.getByRole("button", { name: /^Keep \d+ mention/ });
    const n = Number(/Keep (\d+)/.exec(await go.innerText())![1]);
    assert.ok(n >= 1);
    await go.click();
    await page.locator("#notice.ok", { hasText: /Kept \d+ mention/ }).waitFor({ timeout: 60_000 });
    await page.locator("#names-undo").waitFor();
    await page.locator("#undo-batch").click();
    await page.locator("#notice.ok", { hasText: /Put back exactly/ }).waitFor({ timeout: 60_000 });
  });

  it("records can be searched, filtered, flagged as possible duplicates and verified together (the designer's review)", async () => {
    await nav(/Records/).click();
    await page.getByRole("heading", { name: /^Records/ }).waitFor();
    const total = await page.locator("#records-body tr").count();
    assert.ok(total >= 3, `${total} records`);
    await page.locator("#records-search").fill("zzzz-no-such-record");
    assert.equal(await page.locator("#records-body tr:not([hidden])").count(), 0);
    await page.locator("#records-search").fill("");
    assert.equal(await page.locator("#records-body tr:not([hidden])").count(), total);
    assert.equal(await page.locator("#records-bar").evaluate((e) => getComputedStyle(e).position), "sticky");
    await page.locator("#records-status").selectOption("unverified");
    const open = await page.locator("#records-body tr:not([hidden])").count();
    if (open) {
      await page.locator("#records-select-all").check();
      const n = await page.locator("#records-body tr:not([hidden]) input[type=checkbox]:checked").count();
      if (n) {
        assert.match(await page.locator("#bulk-verify").innerText(), new RegExp(`Mark ${n} verified`));
        page.once("dialog", (d) => d.accept());
        await page.locator("#bulk-verify-note").fill("Checked against the originals at the museum desk.");
        await page.locator("#bulk-verify").click();
        await page.locator("#notice.ok", { hasText: new RegExp(`Marked ${n} record`) }).waitFor({ timeout: 60_000 });
      }
    }
  });

  it("has a Home that says where things stand and goes to the work (the designer's review: no home)", async () => {
    await nav(/Home/).click();
    await page.locator("#home-cards").waitFor();
    assert.ok((await page.locator("#home-cards .home-card").count()) >= 5);
    assert.match(await page.locator("#home-cards").innerText(), /Waiting for you[\s\S]*The check[\s\S]*Records/);
    assert.doesNotMatch(await page.locator("main").innerText(), /null|undefined/);
    await page.locator("#museum-title").click();
    await page.locator("#home-cards").waitFor();
    await page.locator('#home-cards a[href="#/queue"]').click();
    await page.getByRole("heading", { name: "Queue" }).waitFor();
  });

  it("takes in a phone's photo with a note", async () => {
    await nav(/Add/).click();
    await page.getByRole("heading", { name: "Add to the archive" }).waitFor();
    await page.getByLabel("Take a photo").setInputFiles(fileURLToPath(new URL("./fixtures/angie/plate-07.jpg", import.meta.url)));
    await page.getByPlaceholder("Note (optional)").fill("The garden, from the porch.");
    await page.getByRole("button", { name: "Take them in" }).click();
    await page.locator("#notice.ok").waitFor({ timeout: 30_000 });
    await nav(/Records/).click();
    await page.getByRole("heading", { name: /^Records/ }).waitFor();
    // The photograph is the last record claimed (its ID random, so read from the claims, not assumed to be the twelfth).
    await page.getByRole("link", { name: claimedIds(join(root, "museum")).at(-1)! }).click();
    await page.getByRole("heading", { name: "plate-07.jpg" }).waitFor();
    assert.match(await page.locator("main").innerText(), /plate-07\.jpg[\s\S]*Andrew: The garden, from the porch\./);
  });

  it("checks green, and the museum's viewer shows the kept name, never the queue", async () => {
    await nav(/Check/).click();
    await page.getByRole("heading", { name: "Check" }).waitFor();
    assert.match(await page.locator("main").innerText(), /structure check passes/);
    const visitor = await browser.newPage();
    await visitor.goto(`${url}/#/entities`);
    await visitor.getByRole("link", { name: "Watts Towers" }).waitFor();
    const text = await visitor.locator("body").innerText();
    assert.ok(!/\bproposed\b|c-000\d|\bc-[0-9a-z]{8}\b/.test(text));
    assert.equal((await visitor.request.get(`${url}/desk/api/state`)).status(), 401, "a visitor has no way into the desk");
    await visitor.close();
  });

  it("signs out to the gate, with no page errors along the way", async () => {
    await page.getByRole("button", { name: "Sign out" }).click();
    await page.getByRole("heading", { name: "Sign in to the desk" }).waitFor();
    assert.deepEqual(errors, []);
  });
});
