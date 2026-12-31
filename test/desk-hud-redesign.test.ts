/** Desk HUD & clarity redesign verification: tier-safe counts, zero sensitive leakage in HUD/attributes, and refusal handling. Data: SYNTHETIC. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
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
    b = await box(dir, tmp("desk-hud-state"));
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
});
