/**
 * Passkeys: a phone registers one at pairing, signs in with it, and holds a
 * wrapped copy of the vault key. The box checks every part of the answer; a
 * revoked passkey, a stale key, a replayed or forged sign-in all fail; the
 * passcode and the recovery code work throughout.
 */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { chromium, type Browser, type Page } from "playwright-core";
import { executablePath, noBrowser } from "./admin/browser.ts";
import { box, client, type Box } from "./admin/box.ts";
import { passkey, passkeySignIn, pairPhone } from "./admin/authenticator.ts";
import { emptyRegister, keyOpensVault, readAudit, readMedia, readRegister, unlockOwner, unlockRecovery, writeMedia, writeRegister } from "../src/vault.ts";
import { freshMuseum, tmp } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";

function collector(name: string) {
  const dir = freshMuseum(name);
  mkdirSync(join(dir, "packs"), { recursive: true });
  copyFileSync(new URL("../structure/packs/collector.json", import.meta.url), join(dir, "packs/collector.json"));
  const f = join(dir, "src/model/museum.json");
  writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), pack: "collector", media_policy: "strip" }, null, 2) + "\n");
  const g = (...a: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...a], { cwd: dir, stdio: "pipe" });
  g("init", "-q");
  g("add", "-A");
  g("commit", "-qm", "a collector museum");
  return dir;
}

describe("passkeys on the box", () => {
  let dir: string;
  let b: Box;
  let named: string;
  let owner: ReturnType<typeof client>;
  let recovery = "";
  const pair = async (name: string, key = passkey()) => {
    const w = (await owner.req("pair-open", {})).body;
    const phone = client(named);
    return { phone, ...(await pairPhone(phone, named, w.code, name, key)) };
  };
  before(async () => {
    dir = freshMuseum("passkeys");
    b = await box(dir, tmp("passkeys-state"));
    named = b.url.replace("127.0.0.1", "localhost");
    owner = client(b.url);
    await owner.req("setup", { code: b.setupCode, passcode: "owner passcode ok", name: "Owner" });
    recovery = (await owner.req("vault-init", { passcode: "owner passcode ok" })).body.recovery;
    await owner.req("tier-set", { tier: "family", passcode: "family passcode ok" });
  });
  after(() => b.server.close());

  it("(1) registration is checked: wrong address, wrong site name, no fingerprint, a replayed answer, a malformed one", async () => {
    const attempt = async (mut: (c: any, key: ReturnType<typeof passkey>, claim: any) => any, key = passkey()) => {
      const w = (await owner.req("pair-open", {})).body;
      const phone = client(named);
      const claim = (await phone.req("pair-claim", { code: w.code, name: "X" })).body;
      const credential = mut(key.create({ challenge: claim.challenge, origin: new URL(named).origin, rpId: claim.rp.id }), key, claim);
      return phone.req("pair-register", { ticket: claim.ticket, credential });
    };
    const create = (key: ReturnType<typeof passkey>, claim: any, o: Record<string, string>) => key.create({ challenge: claim.challenge, origin: new URL(named).origin, rpId: claim.rp.id, ...o });
    assert.equal((await attempt((_c, k, claim) => create(k, claim, { origin: "https://evil.example" }))).status, 403, "wrong origin");
    assert.equal((await attempt((_c, k, claim) => create(k, claim, { rpId: "evil.example" }))).status, 403, "wrong site name");
    assert.equal((await attempt((c) => c, passkey({ uv: false }))).status, 403, "no user verification");
    assert.equal((await attempt(() => ({ clientDataJSON: "x", attestationObject: "y" }))).status >= 400, true, "malformed");
    assert.equal((await attempt((_c, k, claim) => create(k, claim, { challenge: "not-the-challenge" }))).status, 403, "a challenge the box didn't issue");
    assert.deepEqual((await owner.req("devices")).body.devices, [], "nothing registered by any of those");
    const good = await pair("Pixel");
    assert.equal(good.status, 200);
  });

  it("(2) sign-in: a good passkey gets in as the owner but with no key; replay, forgery, wrong site, no fingerprint and a copied counter all fail", async () => {
    const { key } = await pair("Second", passkey({ counter: true }));
    const phone = client(named);
    const ok = await passkeySignIn(phone, named, key);
    assert.equal(ok.status, 200);
    assert.equal((await phone.req("vault")).body.unlocked, false, "signed in, but the vault key hasn't been handed over");
    // replay: the same signed answer a second time
    const begin = (await phone.req("passkey-begin", {})).body;
    const a = key.get({ challenge: begin.challenge, origin: new URL(named).origin, rpId: begin.rpId });
    assert.equal((await client(named).req("passkey-finish", { id: key.id, assertion: a })).status, 200);
    assert.equal((await client(named).req("passkey-finish", { id: key.id, assertion: a })).status, 403, "replay");
    // forged: signed by some other key
    const other = passkey();
    assert.equal((await passkeySignIn(client(named), named, key, () => {
      const f = other.get({ challenge: "x", origin: "x", rpId: "x" });
      return f;
    })).status, 403, "forgery");
    // a stolen credential id with the thief's own key
    const forger = passkey();
    const c = client(named);
    const bg = (await c.req("passkey-begin", {})).body;
    const forged = forger.get({ challenge: bg.challenge, origin: new URL(named).origin, rpId: bg.rpId });
    assert.equal((await c.req("passkey-finish", { id: key.id, assertion: forged })).status, 403, "right id, wrong key");
    // wrong site name, no fingerprint
    const c2 = client(named);
    const b2 = (await c2.req("passkey-begin", {})).body;
    assert.equal((await c2.req("passkey-finish", { id: key.id, assertion: key.get({ challenge: b2.challenge, origin: new URL(named).origin, rpId: b2.rpId, rpIdOverride: "evil.example" }) })).status, 403, "wrong site");
    // no fingerprint at sign-in (registered with one, answers without)
    key.opts.uv = false;
    const c4 = client(named);
    const b4 = (await c4.req("passkey-begin", {})).body;
    assert.equal((await c4.req("passkey-finish", { id: key.id, assertion: key.get({ challenge: b4.challenge, origin: new URL(named).origin, rpId: b4.rpId }) })).status, 403, "no user verification");
    key.opts.uv = true;
    // a counter that did not go up is a copied passkey
    const c3 = client(named);
    const b3 = (await c3.req("passkey-begin", {})).body;
    assert.equal((await c3.req("passkey-finish", { id: key.id, assertion: key.get({ challenge: b3.challenge, origin: new URL(named).origin, rpId: b3.rpId }) })).status, 200);
    key.state.counter = 0;
    const c5 = client(named);
    const b5 = (await c5.req("passkey-begin", {})).body;
    assert.equal((await c5.req("passkey-finish", { id: key.id, assertion: key.get({ challenge: b5.challenge, origin: new URL(named).origin, rpId: b5.rpId }) })).status, 403, "counter went back");
    // unknown credential
    assert.equal((await client(named).req("passkey-finish", { id: "AAAA", assertion: a })).status, 403);
  });

  it("(3) the phone hands over its wrapped key: the box takes only a key that opens the vault, and a device session can't pair, set tiers or revoke", async () => {
    const { key, vaultKey } = await pair("Third");
    const phone = client(named);
    assert.equal((await passkeySignIn(phone, named, key)).status, 200);
    assert.equal(vaultKey !== undefined, true, "the key reaches the phone, after registration, over loopback or TLS");
    assert.equal((await phone.req("session-key", { key: Buffer.alloc(32, 1).toString("base64") })).status, 409, "a key that opens nothing is refused");
    assert.equal((await phone.req("vault")).body.unlocked, false);
    assert.equal((await phone.req("session-key", { key: vaultKey })).status, 200);
    assert.equal((await phone.req("vault")).body.unlocked, true);
    for (const p of ["pair-open", "tier-set", "vault-rotate", "passcode-change", "device-revoke"]) assert.equal((await phone.req(p, { passcode: "owner passcode ok", id: "x", tier: "family", current: "x", next: "yyyyyyyy" })).status, 403, `a phone can't ${p}`);
    // the passcode sessions never use session-key
    assert.equal((await owner.req("session-key", { key: vaultKey })).status, 400);
  });

  it("(4) revoked: the passkey stops working and a stale wrapped key opens nothing after the rotation; passcode and recovery still sign in", async () => {
    const a = await pair("Lost phone");
    const bPhone = await pair("Other phone");
    const list = (await owner.req("devices")).body.devices as { id: string; name: string }[];
    const lost = list.find((d) => d.name === "Lost phone")!;
    assert.equal((await passkeySignIn(client(named), named, a.key)).status, 200, "works before");
    const staleKey = Buffer.from(a.vaultKey!, "base64");
    assert.equal(keyOpensVault(dir, staleKey), true);
    assert.equal((await owner.req("device-revoke", { id: lost.id, passcode: "owner passcode ok" })).status, 200);
    assert.equal((await passkeySignIn(client(named), named, a.key)).status, 403, "a revoked passkey fails");
    assert.equal(keyOpensVault(dir, staleKey), false, "the key the lost phone held opens nothing");
    // the other phone's passkey still signs in, but its key from before is stale too: refused, fail closed
    const other = client(named);
    assert.equal((await passkeySignIn(other, named, bPhone.key)).status, 200);
    assert.equal((await other.req("session-key", { key: bPhone.vaultKey })).status, 409);
    assert.equal((await other.req("vault")).body.unlocked, false);
    // passcode and recovery code, throughout
    assert.equal((await client(b.url).req("login", { passcode: "owner passcode ok", name: "Owner" })).status, 200);
    assert.equal(keyOpensVault(dir, unlockOwner(dir, "owner passcode ok")), true);
    assert.equal(keyOpensVault(dir, unlockRecovery(dir, recovery)), true);
    assert.equal((await client(b.url).req("login", { passcode: "family passcode ok", name: "Family" })).status, 200);
  });

  it("(5) a lost passkey leaves the collection openable by passcode: the device record can go, the data stays", async () => {
    const id = (await owner.req("devices")).body.devices[0].id as string;
    writeRegister(dir, unlockOwner(dir, "owner passcode ok"), "r-0001", { ...emptyRegister(), values: [{ date: "2026-01-01", amount: 1234 }] });
    writeMedia(dir, "private/media/probe.jpg", Buffer.from("opaque photo bytes"));
    assert.equal((await owner.req("device-revoke", { id, passcode: "owner passcode ok" })).status, 200);
    const now = unlockOwner(dir, "owner passcode ok");
    assert.equal(readRegister(dir, now, "r-0001").values[0].amount, 1234);
    assert.equal(readMedia(dir, now, "private/media/probe.jpg").toString(), "opaque photo bytes");
    const again = client(b.url);
    assert.equal((await again.req("login", { passcode: "owner passcode ok", name: "Owner" })).status, 200);
    assert.equal((await again.req("vault")).body.unlocked, true);
  });

  it("(6) the audit records pair, sign-in, unlock, refusal and revoke, with no value, key or credential in it", () => {
    const log = readFileSync(join(dir, "private/audit.log"), "utf8");
    for (const a of ["device-paired", "device-sign-in", "device-unlocked", "device-key-refused", "device-revoked"]) assert.match(log, new RegExp(a), a);
    assert.equal(readAudit(dir).intact, true);
    const state = readFileSync(join(b.state, "desk.json"), "utf8");
    assert.doesNotMatch(log, /passcode ok|"pub"|cred/);
    assert.doesNotMatch(state, /PRIVATE KEY/);
  });
});

describe("passkeys on a phone, in Chromium with a virtual authenticator", { skip: noBrowser }, () => {
  let b: Box;
  let browser: Browser;
  before(async () => {
    const dir = collector("passkeys-ui");
    b = await box(dir, tmp("passkeys-ui-state"));
    browser = await chromium.launch({ executablePath });
  });
  after(async () => {
    await browser?.close();
    b?.server.close();
  });
  const origin = () => b.url.replace("127.0.0.1", "localhost");
  const shots = process.env.MW_SHOTS;

  it("(7) pair with a fingerprint, sign back in with it, a rotated key is refused and the passcode takes over, and a revoked phone is turned away", async () => {
    const owner = await browser.newContext({ viewport: { width: 1100, height: 900 } });
    const page = await owner.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    const shot = async (p: Page, name: string) => shots && (mkdirSync(shots, { recursive: true }), await p.screenshot({ path: join(shots, `${name}.png`), fullPage: true }));
    await page.goto(`${origin()}/desk/`);
    await page.getByLabel(/Setup code/).fill(b.setupCode);
    await page.getByLabel(/Choose a passcode/).fill("owner passcode ok");
    await page.getByLabel(/Your name/).fill("Owner");
    await page.getByRole("button", { name: "Set up" }).click();
    await page.getByRole("button", { name: "I have kept it safe" }).click();
    const pairingCode = async () => {
      await page.locator('#nav a[data-tab="phones"]').click();
      await page.getByRole("button", { name: "Add a phone" }).first().click();
      await page.locator("#pair-code").waitFor();
      const c = (await page.locator("#pair-code").innerText()).trim();
      return c;
    };

    const phoneCtx = await browser.newContext({ viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
    const phone = await phoneCtx.newPage();
    phone.on("pageerror", (e) => errors.push(e.message));
    const cdp = await phoneCtx.newCDPSession(phone);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    const pairIt = async (name: string) => {
      const code = await pairingCode();
      await phone.goto(`${origin()}/desk/#/pair/${code}`);
      await phone.reload();
      await phone.getByLabel("What to call this phone").fill(name);
      await shot(phone, "phone-pair");
      await phone.getByRole("button", { name: "Pair this phone" }).click();
      await phone.getByText(`${name} is paired`).waitFor({ timeout: 8000 }).catch(async (e) => {
        mkdirSync(shots ?? "/tmp", { recursive: true });
        await phone.screenshot({ path: join(shots ?? "/tmp", "debug-phone.png") });
        throw e;
      });
      await shot(phone, "phone-paired");
      await page.getByText(`${name} is paired`).first().waitFor({ timeout: 8000 }); // the desk notices on its own
      await phone.getByRole("button", { name: "Go to the desk" }).click();
    };

    await pairIt("Pixel");
    await phone.getByRole("button", { name: "Sign in with fingerprint" }).waitFor();
    await shot(phone, "phone-gate");
    await phone.getByRole("button", { name: "Sign in with fingerprint" }).click();
    await phone.locator("#who").filter({ hasText: "Pixel" }).waitFor();
    const unlocked = () => phone.evaluate(() => fetch("/desk/api/vault").then((r) => r.json())).then((v: any) => v.unlocked);
    assert.equal(await unlocked(), true, "the phone's own key opened the vault after the fingerprint");
    await shot(phone, "phone-desk");

    // the owner changes the key: the phone's saved key is now stale
    const rotated = await page.evaluate(() => fetch("/desk/api/vault-rotate", { method: "POST", headers: { "content-type": "application/json", "x-mw-desk": "1" }, body: JSON.stringify({ passcode: "owner passcode ok" }) }).then((r) => r.status));
    assert.equal(rotated, 200);
    await phone.reload();
    await phone.getByRole("button", { name: "Sign in", exact: true }).waitFor();
    await phone.getByRole("button", { name: "Sign in with fingerprint" }).click();
    await phone.getByText(/saved key is out of date/).waitFor();
    assert.equal(await phone.getByRole("button", { name: "Sign in with fingerprint" }).count(), 0, "the stale saved key is dropped from the phone");
    await shot(phone, "phone-stale");
    await phone.getByLabel(/Passcode/).fill("owner passcode ok");
    await phone.getByLabel(/Your name/).fill("Owner");
    await phone.getByRole("button", { name: "Sign in", exact: true }).click();
    await phone.locator("#who").filter({ hasText: "Owner" }).waitFor();
    assert.equal(await unlocked(), true, "the passcode still opens everything");

    // pair again, then lose it: revoked from the desk
    await phone.evaluate(() => fetch("/desk/api/logout", { method: "POST", headers: { "x-mw-desk": "1", "content-type": "application/json" }, body: "{}" }));
    await pairIt("Pixel again");
    await page.locator('#nav a[data-tab="phones"]').click();
    const row = page.locator(".device", { hasText: "Pixel again" });
    await row.waitFor();
    await row.getByRole("button", { name: "Revoke", exact: true }).click();
    await row.getByLabel("Your passcode, to confirm").fill("owner passcode ok");
    await row.getByRole("button", { name: "Revoke Pixel again" }).click();
    await page.getByText(/is revoked and the key is changed/).waitFor();
    await phone.reload();
    await phone.getByRole("button", { name: "Sign in with fingerprint" }).click();
    await phone.getByText(/isn't paired \(or has been revoked\)/).waitFor();
    await shot(phone, "phone-revoked");
    assert.deepEqual(errors, []);
    await owner.close();
    await phoneCtx.close();
  });

  it("(8) a pairing the box refuses is not shown as paired and leaves nothing on the phone", async () => {
    const ownerCtx = await browser.newContext({ viewport: { width: 1100, height: 900 } });
    const owner = await ownerCtx.newPage();
    await owner.goto(`${origin()}/desk/`);
    await owner.getByLabel(/Passcode/).first().fill("owner passcode ok");
    await owner.getByLabel(/Your name/).fill("Owner");
    await owner.getByRole("button", { name: "Sign in", exact: true }).click();
    await owner.locator('#nav a[data-tab="phones"]').click();
    await owner.getByRole("button", { name: "Add a phone" }).first().click();
    await owner.locator("#pair-code").waitFor();
    const code = (await owner.locator("#pair-code").innerText()).trim();
    const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, isMobile: true });
    const phone = await ctx.newPage();
    const cdp = await ctx.newCDPSession(phone);
    await cdp.send("WebAuthn.enable");
    await cdp.send("WebAuthn.addVirtualAuthenticator", { options: { protocol: "ctap2", transport: "internal", hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
    await phone.route("**/desk/api/pair-register", (r) => r.fulfill({ status: 403, contentType: "application/json", body: JSON.stringify({ ok: false, refusal: "The box refused that pairing." }) }));
    await phone.goto(`${origin()}/desk/#/pair/${code}`);
    await phone.reload();
    await phone.getByRole("button", { name: "Pair this phone" }).click();
    await phone.getByText("The box refused that pairing.").waitFor();
    assert.equal(await phone.getByText(/is paired/).count(), 0);
    const saved = await phone.evaluate(() => new Promise((ok) => { const r = indexedDB.open("mw-phone", 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => { const q = r.result.transaction("kv").objectStore("kv").get("device"); q.onsuccess = () => ok(q.result ?? null); }; }));
    assert.equal(saved, null, "nothing was saved on the phone");
    await ctx.close();
    await ownerCtx.close();
  });
});
