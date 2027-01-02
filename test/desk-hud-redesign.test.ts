/** Desk HUD & clarity redesign verification: tier-safe counts, zero sensitive leakage in HUD/attributes, and refusal handling. Data: SYNTHETIC. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { existsSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { chromium } from "playwright-core";
import { box, client, type Box } from "./admin/box.ts";
import { executablePath, noBrowser } from "./admin/browser.ts";
import { claimedIds, freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const photo = (n: number) => new Uint8Array(readFileSync(new URL(`./fixtures/angie/plate-0${n}.jpg`, import.meta.url)));

describe("desk HUD privacy safety across tiers", { skip: noBrowser }, () => {
  let dir: string, b: Box, c: ReturnType<typeof client>;
  const OWNER_PASS = "owner passcode ok";
  const FAMILY_PASS = "family passcode ok";
  const OPERATOR_PASS = "operator passcode ok";

  before(async () => {
    dir = freshMuseum("desk-hud-redesign");
    mkdirSync(join(dir, "packs"), { recursive: true });
    copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
    const f = join(dir, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_policy: "strip" }, null, 2) + "\n");
    for (const a of [["init", "-q"], ["add", "-A"], ["commit", "-qm", "init"]]) execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
    b = await box(dir, tmp("desk-hud-state"), { thisComputer: (req) => req.headers["x-test-away"] !== "1" });
    c = client(b.url);
    await c.req("setup", { code: b.setupCode, passcode: OWNER_PASS, name: "Owner" });
    await c.req("tier-set", { tier: "family", passcode: FAMILY_PASS });
    await c.req("tier-set", { tier: "operator", passcode: OPERATOR_PASS });

    // Seed 2 synthetic items: 1 public, 1 private with sensitive register fields
    const uploadItem = async (n: number) => {
      const intake = Array.from({ length: 12 }, () => Math.floor(Math.random() * 16).toString(16)).join("");
      const had = new Set(claimedIds(dir));
      await c.upload(intake, `p${n}.jpg`, photo(n));
      await c.req("ingest", { intake });
      return claimedIds(dir).find((x) => !had.has(x))!;
    };
    const pubId = await uploadItem(1);
    const privId = await uploadItem(2);
    await c.req("visibility", { id: pubId, visibility: "public" });
    await c.req("location-save", { name: "Secret Vault Drawer 99" });
    await c.req("register-set", { id: privId, field: "purchase_price", value: 98765 });
    await c.req("register-set", { id: privId, field: "cert_number", value: "CERT-SECRET-777" });
  });

  after(() => b.server.close());

  it("shows private counts only to tiers that can see them, and leaks zero prices/certs/places in HUD text or attributes", async () => {
    const browser = await chromium.launch({ executablePath });
    const sensitive = ["98765", "CERT-SECRET-777", "Secret Vault Drawer 99"];
    try {
      for (const [tier, pass, expectPrivateCount] of [
        ["owner", OWNER_PASS, true],
        ["family", FAMILY_PASS, false],
        ["operator", OPERATOR_PASS, false],
      ] as const) {
        const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const page = await ctx.newPage();
        await page.goto(`${b.url}/desk/`);
        await page.getByLabel("Passcode").fill(pass);
        await page.getByLabel(/Your name/).fill(`User ${tier}`);
        await page.getByRole("button", { name: "Sign in" }).click();
        await page.locator("#hud-pills").waitFor();

        const hudDump = await page.locator("#bar").evaluate((el) => ({
          text: el.textContent ?? "",
          html: el.outerHTML,
          hasPrivateCount: !!el.querySelector("#hud-private-count"),
          publicCountText: el.querySelector("#hud-public-count")?.textContent ?? "",
        }));

        assert.equal(hudDump.publicCountText, "1 public", `${tier} sees 1 public`);
        assert.equal(hudDump.hasPrivateCount, expectPrivateCount, `${tier} private count visibility`);
        for (const s of sensitive) {
          assert.equal(hudDump.text.includes(s), false, `${tier} HUD text must not contain ${s}`);
          assert.equal(hudDump.html.includes(s), false, `${tier} HUD attributes/HTML must not contain ${s}`);
        }
        await ctx.close();
      }
    } finally {
      await browser.close();
    }
  });

  const hudOf = async (browser: import("playwright-core").Browser, pass: string, away: boolean) => {
    const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, extraHTTPHeaders: away ? { "x-test-away": "1" } : {} });
    const page = await ctx.newPage();
    await page.goto(`${b.url}/desk/`);
    await page.getByLabel("Passcode").fill(pass);
    await page.getByLabel(/Your name/).fill("HUD check");
    await page.getByRole("button", { name: "Sign in" }).click();
    await page.locator("#hud-pills").waitFor();
    const hud = await page.locator("#hud-pills").evaluate((el) => ({
      text: el.textContent ?? "",
      html: el.outerHTML,
      role: el.querySelector("#hud-role")?.textContent ?? "",
      vault: el.querySelector("#hud-vault")?.textContent ?? "",
      priv: el.querySelector("#hud-private-count")?.textContent ?? null,
      note: el.querySelector("#hud-private-note")?.textContent ?? null,
      backupHref: el.querySelector("#hud-backup")?.getAttribute("href") ?? null,
    }));
    const state = await page.evaluate(async () => { const s = await (await fetch("/desk/api/state")).json(); return { here: s.here, tier: s.tier, unlocked: s.vault?.unlocked, stub: !!s.privateStub, privateSeen: (s.records ?? []).filter((r: { visibility?: string }) => r.visibility === "private").length }; });
    return { ctx, page, hud, state };
  };

  it("S2: the owner away from the laptop is never shown a false private count", async () => {
    const browser = await chromium.launch({ executablePath });
    try {
      const laptop = await hudOf(browser, OWNER_PASS, false);
      assert.equal(laptop.state.here, true);
      assert.equal(laptop.hud.priv, "1 private", "owner at the laptop sees the real private count");
      await laptop.ctx.close();

      const away = await hudOf(browser, OWNER_PASS, true);
      assert.equal(away.state.here, false);
      assert.equal(away.state.privateSeen, 0, "the server holds private records back from this session");
      assert.equal(away.hud.priv, null, "no private count pill away from the laptop");
      assert.doesNotMatch(away.hud.text, /\d+ private/, "no number of private items anywhere in the HUD");
      assert.equal(away.hud.note, "Private count shown only at the laptop");
      assert.equal(away.hud.backupHref, null, "no backup pill linking to the register away from the laptop");
      await away.ctx.close();
    } finally { await browser.close(); }
  });

  it("Query 1: the register pill follows the real state, and the restore link is offered only at the laptop", async () => {
    const browser = await chromium.launch({ executablePath });
    const vaultFile = join(dir, "private/vault.json");
    const saved = join(dir, "private/vault.json.saved-for-test");
    try {
      const laptop = await hudOf(browser, OWNER_PASS, false);
      assert.equal(laptop.state.unlocked, true);
      assert.equal(laptop.hud.vault, "Private register unlocked");
      await laptop.ctx.close();

      const away = await hudOf(browser, OWNER_PASS, true);
      assert.doesNotMatch(away.hud.vault, /unlocked/, "away from the laptop the pill never claims unlocked");
      assert.equal(away.hud.vault, "Private details open only at the laptop");
      await away.ctx.close();

      // Damage the key file on this synthetic copy: signing in as the owner then carries the server's restore warning (src/serve/server.ts:1477).
      const { renameSync, writeFileSync: wf } = await import("node:fs");
      renameSync(vaultFile, saved);
      wf(vaultFile, "{not json");
      try {
        for (const [awayFlag, expectLink] of [[false, true], [true, false]] as const) {
          const ctx = await browser.newContext({ extraHTTPHeaders: awayFlag ? { "x-test-away": "1" } : {} });
          const page = await ctx.newPage();
          await page.goto(`${b.url}/desk/`);
          await page.getByLabel("Passcode").fill(OWNER_PASS);
          await page.getByLabel(/Your name/).fill("Owner");
          await page.getByRole("button", { name: "Sign in" }).click();
          await page.locator("#notice.bad").waitFor();
          const text = await page.locator("#notice").innerText();
          assert.match(text, /Restore that file from a backup\./, text);
          const links = await page.locator('#notice a[href="#/register"]').count();
          assert.equal(links, expectLink ? 1 : 0, `away=${awayFlag}: register link`);
          if (awayFlag) assert.doesNotMatch(await page.locator("#hud-pills").innerText(), /unlocked/);
          await ctx.close();
        }
      } finally {
        if (existsSync(saved)) renameSync(saved, vaultFile);
      }
    } finally { await browser.close(); }
  });

  it("Query 2: the operator's HUD follows the scope the owner gave, before and after private records are shared", async () => {
    const browser = await chromium.launch({ executablePath });
    try {
      const beforeShare = await hudOf(browser, OPERATOR_PASS, false);
      assert.equal(beforeShare.state.privateSeen, 0);
      assert.equal(beforeShare.hud.role, "Operator");
      assert.doesNotMatch(beforeShare.hud.text, /no values/);
      assert.equal(beforeShare.hud.priv, null);
      await beforeShare.ctx.close();

      assert.equal((await c.req("register-private-share", { tier: "operator", on: true, passcode: OWNER_PASS })).status, 200);
      const shared = await hudOf(browser, OPERATOR_PASS, false);
      assert.equal(shared.state.privateSeen, 1, "the shared operator is sent the private record");
      assert.equal(shared.hud.role, "Operator");
      assert.doesNotMatch(shared.hud.text, /no values/);
      assert.equal(shared.hud.vault, "Private records shown · values & locations hidden");
      assert.equal(shared.hud.priv, "1 private", "a count the operator can already list");
      await shared.ctx.close();
      assert.equal((await c.req("register-private-share", { tier: "operator", on: false })).status, 200);
    } finally { await browser.close(); }
  });
});
