/**
 * Smoke test of the PACKAGED executable, not the source: set MW_EXE to the
 * built file (CI does, on each OS). Fresh data folder, the first-run wizard's
 * call, an upload with a planted marker in its words, chips, keep, phone
 * access on over TLS, pairing with a software passkey, backup now, an explicit
 * stop, restart with the data intact, a second double-click, the plain
 * failures, and uninstall leaving the data. Skipped when MW_EXE is not set.
 */
import assert from "node:assert/strict";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { request as httpsRequest } from "node:https";
import { request as httpRequest } from "node:http";
import { createServer, connect } from "node:net";
import { networkInterfaces } from "node:os";
import { delimiter, join } from "node:path";
import { after, before, describe, it } from "node:test";
import { box, client } from "./admin/box.ts";
import { pairPhone, passkeySignIn } from "./admin/authenticator.ts";
import { stubModel, tmp } from "./helpers.ts";

const EXE = process.env.MW_EXE;
const MARK = "48213377"; // the certificate number printed on the sample card photograph
const PASS = "correct horse battery staple";
const fx = (n: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${n}`, import.meta.url)));
const freePort = () => new Promise<number>((ok) => { const s = createServer().listen(0, "127.0.0.1", () => { const p = (s.address() as { port: number }).port; s.close(() => ok(p)); }); });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const walk = (d: string): string[] => (existsSync(d) ? readdirSync(d).flatMap((n) => { const p = join(d, n); return statSync(p).isDirectory() ? walk(p) : [p]; }) : []);

/** One request, http or https, with a cookie jar: the desk client's shape, for a server we talk to by address. */
function agent(o: { port: number; https?: { ca: string; name: string } }) {
  let cookie = "";
  const req = (path: string, body?: unknown, headers: Record<string, string> = {}) =>
    new Promise<{ status: number; body: any }>((ok, fail) => {
      const data = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
      const base = { host: "127.0.0.1", port: o.port, path: `/desk/api/${path}`, method: body === undefined ? "GET" : "POST", headers: { ...(data ? { "content-type": "application/json", "x-mw-desk": "1", "content-length": String(data.length) } : {}), ...(cookie ? { cookie } : {}), ...(o.https ? { host: `${o.https.name}:${o.port}` } : {}), ...headers } };
      const r = (o.https ? httpsRequest({ ...base, ca: o.https.ca, servername: o.https.name }, cb) : httpRequest(base, cb)) as ReturnType<typeof httpRequest>;
      function cb(res: import("node:http").IncomingMessage) {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const set = res.headers["set-cookie"]?.[0];
          if (set) cookie = set.split(";")[0];
          const buf = Buffer.concat(chunks);
          let parsed: any = buf;
          if ((res.headers["content-type"] ?? "").includes("json")) parsed = JSON.parse(buf.toString("utf8"));
          ok({ status: res.statusCode!, body: parsed });
        });
      }
      r.on("error", fail);
      if (data) r.write(data);
      r.end();
    });
  const upload = (intake: string, name: string, bytes: Uint8Array) =>
    new Promise<{ status: number; body: any }>((ok, fail) => {
      const r = httpRequest({ host: "127.0.0.1", port: o.port, path: `/desk/api/upload?intake=${intake}&name=${encodeURIComponent(name)}`, method: "POST", headers: { "x-mw-desk": "1", cookie, "content-length": String(bytes.length) } }, (res) => {
        const chunks: Buffer[] = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => ok({ status: res.statusCode!, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
      });
      r.on("error", fail);
      r.end(Buffer.from(bytes));
    });
  return { req, upload };
}

const suite = EXE ? describe : describe.skip;

suite("the packaged executable", () => {
  const app = tmp("exe-app");
  const data = join(tmp("exe-data"), "My Collection Folder");
  const intakeNote: string[] = [];
  const kids: ChildProcess[] = [];
  let model: Awaited<ReturnType<typeof stubModel>>;
  let port = 0;
  const NAME = "mill-test.local";
  let recovery = "";
  const timings: Record<string, number> = {};

  // The packaged program reads photographs with the reader it carries, whatever this machine has: a decoy `tesseract` that prints nonsense sits first on PATH (not on Windows, where none is installed).
  const decoy = tmp("exe-decoy");
  if (process.platform !== "win32") {
    writeFileSync(join(decoy, "tesseract"), '#!/bin/sh\necho "DECOY READER SAYS NOTHING USEFUL"\n', { mode: 0o755 });
  }
  const cleanPath = () => (process.platform === "win32" ? (process.env.PATH ?? process.env.Path ?? "") : `${decoy}${delimiter}${process.env.PATH ?? ""}`);
  const env = () => ({ ...process.env, PATH: cleanPath(), MW_APP_DIR: app, MW_NO_BROWSER: "1", MW_NO_UPDATE_CHECK: "1", MW_VAULT_FAST: "1", MW_MODEL_URL: model.url, HOME: process.env.HOME ?? "" });
  const launch = (extra: string[] = [], over: Record<string, string> = {}) => {
    const p = spawn(EXE!, ["--data", data, "--port", String(port), "--no-browser", ...extra], { env: { ...env(), ...over }, stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    p.stdout!.on("data", (d) => (out += d));
    p.stderr!.on("data", (d) => (out += d));
    const exited = new Promise<number | null>((ok) => p.on("exit", (c) => ok(c)));
    kids.push(p);
    return { p, out: () => out, exited };
  };
  const waitUp = async (https?: { ca: string; name: string }, ms = 60_000) => {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      try {
        const r = await agent({ port, https }).req("app");
        if (r.status === 200 && r.body.app) return Date.now() - t0;
      } catch {
        /* not yet */
      }
      await sleep(150);
    }
    throw new Error("the app didn't come up");
  };
  const stopped = async (l: ReturnType<typeof launch>, ms = 15_000) => {
    const r = await Promise.race([l.exited, sleep(ms).then(() => "timeout")]);
    return r;
  };

  before(async () => {
    port = await freePort();
    model = await stubModel([], (task) => (task === "fields" ? { fields: [{ field: "player", value: "MICKEY MANTLE" }, { field: "year", value: "1952" }, { field: "grader", value: "PSA" }, { field: "cert_number", value: MARK }] } : { pairs: [], questions: [], gaps: [], links: [] }));
  });
  after(() => {
    // On Windows the launcher starts the box as a child: kill the whole tree or the test runner never exits.
    for (const k of kids) if (k.exitCode === null) (process.platform === "win32" ? spawnSync("taskkill", ["/pid", String(k.pid), "/T", "/F"]) : k.kill());
    model?.server.close();
    const report = process.env.MW_EXE_REPORT;
    if (report) writeFileSync(report, JSON.stringify({ exe: EXE, sizeBytes: statSync(EXE!).size, ...timings, notes: intakeNote }, null, 2) + "\n");
    console.log("exe report", JSON.stringify({ sizeMB: +(statSync(EXE!).size / 1e6).toFixed(1), ...timings }));
  });

  it("prints its version without starting anything", () => {
    const r = spawnSync(EXE!, ["--version"], { encoding: "utf8" });
    assert.match(r.stdout, /^Museumwright \d+\.\d+\.\d+ \(build \S+\)/);
  });

  it("cold start (unpacks itself into the app folder, never beside itself) comes up on loopback only, with the data folder made", async () => {
    const t0 = Date.now();
    const l = launch();
    timings.coldStartMs = await waitUp();
    timings.coldStartTotalMs = Date.now() - t0;
    assert.ok(existsSync(join(app, "runtime")), "the program unpacked into the app-data folder");
    assert.ok(existsSync(data) && existsSync(join(data, "READ ME FIRST.txt")));
    assert.match(l.out(), /This window is the Museumwright server\. Closing it stops the archive; your collection is saved\. Use Status → Stop server to stop cleanly\./);
    assert.match(l.out(), /Phone access: OFF/);
    const r = await agent({ port }).req("app");
    assert.equal(r.body.phone, false);
    assert.match(r.body.version, /^\d+\.\d+\.\d+$/);
    assert.equal(r.body.dataDir, data);
    const lan = Object.values(networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal);
    if (lan) await assert.rejects(new Promise((ok, fail) => { const s = connect({ host: lan.address, port, timeout: 2000 }, () => (s.destroy(), ok(true))); s.on("error", fail); s.on("timeout", () => (s.destroy(), fail(new Error("timeout")))); }), "not reachable from the network by default");
  });

  it("a second double-click opens the first one's desk: no second server, no port clash", async () => {
    const second = launch();
    assert.equal(await stopped(second, 20_000), 0);
    assert.match(second.out(), /already running/i);
    assert.ok(!/ in use|EADDRINUSE|crash/i.test(second.out()));
    assert.equal((await agent({ port }).req("app")).status, 200, "the first is still serving");
  });

  it("the wizard: first-run says what is missing, sets up the collection with the collector pack, and shows the recovery code once", async () => {
    const a = agent({ port });
    const fr = (await a.req("first-run")).body;
    assert.equal(fr.app, true);
    assert.equal(fr.configured, false);
    assert.equal(fr.dataDir, data);
    assert.equal(typeof fr.ocr, "boolean");
    assert.equal(fr.model, true, "the stub model is reachable");
    const bad = await a.req("first-run", { title: "X", passcode: "short", name: "Owner" });
    assert.equal(bad.status, 400);
    const made = await a.req("first-run", { title: "Smoke Collection", name: "Owner", pack: "collector", boxName: "mill-test", passcode: PASS });
    assert.equal(made.status, 200, JSON.stringify(made.body));
    recovery = made.body.recovery;
    assert.match(recovery, /^([A-Z2-9]{4}-){5}[A-Z2-9]{4}$/);
    assert.equal((await a.req("first-run", { title: "Again", name: "Owner", passcode: PASS })).status, 409, "can't be run twice");
    const st = (await a.req("state")).body;
    assert.equal(st.collector, true, "the collector pack, without hand-editing museum.json");
    assert.ok(existsSync(join(data, "Collection", "private")));
    assert.ok(existsSync(join(data, "Collection", ".git")), "history kept");
    assert.equal((await a.req("first-run")).body.configured, true);
    (globalThis as any).__owner = a;
  });

  it("upload a photograph with NO model asked: sealed words, and year/grader chips from the built-in library, keep one", async () => {
    const a: ReturnType<typeof agent> = (globalThis as any).__owner;
    assert.equal((await a.upload("aaaaaaaaaaaa", "front.png", fx("slab-card.png"))).status, 200);
    const r = await a.req("ingest", { intake: "aaaaaaaaaaaa", propose: false }); // no model is consulted: the chips below are the built-in vocabulary and patterns
    assert.equal(r.body.ok, true, JSON.stringify(r.body));
    const st = (await a.req("state")).body;
    const item = st.records.find((x: any) => x.kind === "object");
    assert.equal(item.visibility, "private");
    // The reader that ships inside the program (no tesseract installed, no MW_OCR_CMD) read the photograph, and the words were sealed.
    const sealed = walk(join(data, "Collection", "private", "ocr"));
    assert.ok(sealed.length >= 1, "the words read off the photograph are sealed in private/ocr");
    assert.ok(sealed.every((f) => !readFileSync(f).includes(Buffer.from("MANTLE"))), "sealed, not readable in the file");
    assert.equal(typeof item.id, "string");
    const chips = (st.queue ?? st.corrections ?? []).filter((c: any) => c.kind === "field" && c.status === "proposed");
    const names = chips.map((c: any) => c.field?.name);
    assert.ok(names.includes("year") && names.includes("grader"), `with no model, the slab photograph still gets year and grader chips: ${names}`);
    assert.ok(chips.every((c: any) => c.cites?.length >= 1), "each cites its words");
    assert.ok(!chips.some((c: any) => c.field?.name === "cert_number"), "a private field is never proposed");
    const year = chips.find((c: any) => c.field.name === "year");
    const kept = await a.req("keep", { id: year.id });
    assert.equal(kept.status, 200, JSON.stringify(kept.body));
    const clear = walk(join(data, "Collection")).filter((f) => !f.includes(`${join("Collection", ".git")}`) && readFileSync(f).includes(Buffer.from(MARK)));
    assert.deepEqual(clear, [], "the planted words are nowhere in the collection folder in the clear");
    // The face reader that ships inside the program (offline models, WebAssembly) looks at the photograph; no face in a slab, and nothing is kept in the clear.
    assert.equal((await a.req("faces")).body.engine, "bundled");
    assert.equal((await a.req("faces-scan", {})).status, 200);
    let job: any;
    for (let i = 0; i < 120; i++) {
      job = (await a.req("faces")).body.job;
      if (job?.state !== "working") break;
      await sleep(500);
    }
    assert.equal(job?.state, "done", JSON.stringify(job));
    assert.equal(job.failed, 0, "the packaged face reader looked at the photograph");
    assert.equal(walk(join(data, "Collection", "private", "faces")).length, 1, "its (empty) result is sealed");
    // MW-DEFECT-001-C: the packaged reader opens a PNG and a WebP (the owner's plates are WebP), says so in a summary, and the copyable report has no file name.
    assert.match(job.summary, /^Looked at 1 picture/, JSON.stringify(job));
    const test = (await a.req("faces-selftest", {})).body;
    assert.match(test.summary, /started and opened both test pictures/, JSON.stringify(test));
    const rep = (await a.req("faces-diagnose")).body.report as string;
    assert.match(rep, /Reader test, WebP picture: opened/);
    assert.match(rep, /\(packaged\)/);
  });

  it("phone access on: TLS on the network with the box's name, pairing with a software passkey, signing in with it; off: loopback again and no pairing window", async () => {
    const owner: ReturnType<typeof agent> = (globalThis as any).__owner;
    assert.equal((await owner.req("app-phone", { on: true, passcode: "wrong passcode here" })).status, 403);
    assert.equal((await owner.req("app-phone", { on: true, passcode: PASS })).status, 200);
    await sleep(500);
    const ca = readFileSync(join(app, "state", "tls", "ca.crt"), "utf8");
    const https = { ca, name: NAME };
    await waitUp(https);
    const base = `https://${NAME}:${port}/desk/`;
    const o2 = agent({ port, https });
    assert.equal((await o2.req("login", { passcode: PASS, name: "Owner" })).status, 200, "everyone signs in again after the switch");
    assert.equal((await o2.req("app")).body.phone, true);
    const lan = Object.values(networkInterfaces()).flat().find((i) => i && i.family === "IPv4" && !i.internal);
    if (lan) await new Promise<void>((ok, fail) => { const s = connect({ host: lan.address, port, timeout: 3000 }, () => (s.destroy(), ok())); s.on("error", fail); s.on("timeout", () => fail(new Error("timeout"))); });
    const window = (await o2.req("pair-open", {})).body;
    assert.equal(window.ok, true, JSON.stringify(window));
    let setupOrigin = "";
    if (lan) {
      // The phone setup page runs beside the secure address while phone access is on: the page and the public certificate, nothing of the Desk, and the picture's fingerprint is that certificate's.
      assert.ok(window.setupUrl, "the pairing picture points at the setup page");
      const u = new URL(window.setupUrl);
      setupOrigin = u.origin;
      const fp = new URLSearchParams(u.hash.slice(1)).get("f");
      const crt = await (await fetch(`${u.origin}/ca.crt`)).text();
      assert.equal(new X509Certificate(crt).fingerprint256.replace(/:/g, "").toLowerCase(), fp, "the fingerprint in the picture is the served certificate's");
      assert.equal((await fetch(`${u.origin}/desk/api/state`)).status, 404, "the Desk is not on the setup page");
    }
    const phone = agent({ port, https });
    const paired = await pairPhone(phone, base, window.code, "Pixel");
    assert.equal(paired.status, 200, JSON.stringify(paired.body));
    const again = agent({ port, https });
    assert.equal((await passkeySignIn(again, base, paired.key)).status, 200, "the fingerprint signs in");
    // An open window must not survive turning phone access off.
    const open = (await o2.req("pair-open", {})).body;
    assert.equal((await o2.req("app-phone", { on: false })).status, 200);
    await sleep(600);
    if (setupOrigin) await assert.rejects(fetch(`${setupOrigin}/ca.crt`), "the setup page goes away with phone access");
    await waitUp();
    const back = agent({ port });
    assert.equal((await back.req("app")).body.phone, false);
    assert.notEqual((await back.req("pair-claim", { code: open.code, name: "Late" })).status, 200, "the old pairing window is gone");
    if (lan) await assert.rejects(new Promise((ok, fail) => { const s = connect({ host: lan.address, port, timeout: 2000 }, () => (s.destroy(), ok(true))); s.on("error", fail); s.on("timeout", () => (s.destroy(), fail(new Error("timeout")))); }), "off means loopback again");
    assert.equal((await back.req("login", { passcode: PASS, name: "Owner" })).status, 200);
    (globalThis as any).__owner = back;
  });

  it("backup now writes a sealed file into the data folder's Backups; the status says where everything is", async () => {
    const a: ReturnType<typeof agent> = (globalThis as any).__owner;
    const r = await a.req("app-backup", {});
    assert.equal(r.status, 200, JSON.stringify(r.body));
    assert.ok(r.body.file.startsWith(join(data, "Backups")), r.body.file);
    const raw = readFileSync(r.body.file);
    assert.ok(!raw.includes(Buffer.from(MARK)) && !raw.includes(Buffer.from("MANTLE")), "sealed");
    const s = (await a.req("app")).body;
    assert.equal(s.dataDir, data);
    assert.ok(s.logFile.startsWith(app));
    assert.ok(s.sleep.includes("sleeps"), "the sleep note is there");
  });

  it("stop is explicit: Stop ends the server cleanly, and says so", async () => {
    const a: ReturnType<typeof agent> = (globalThis as any).__owner;
    const first = kids[kids.length - 1];
    const r = await a.req("app-stop", {});
    assert.equal(r.status, 200);
    await sleep(2000);
    await assert.rejects(agent({ port }).req("app"));
    assert.ok(!existsSync(join(app, "app.lock")), "the lock is released");
    assert.match(readFileSync(join(app, "logs", "museumwright.log"), "utf8"), /stop The owner pressed Stop/);
    void first;
  });

  it("restart: the collection is as it was (item, kept field, register, audit), and the same passcode opens it", async () => {
    const l = launch();
    timings.warmStartMs = await waitUp();
    const a = agent({ port });
    assert.equal((await a.req("login", { passcode: PASS, name: "Owner" })).status, 200);
    const st = (await a.req("state")).body;
    const item = st.records.find((x: any) => x.kind === "object");
    assert.ok(item, "the item is there");
    assert.equal(item.fields.year, 1952, "the kept field is there");
    assert.ok(JSON.stringify(st).includes(MARK), "the sealed words open for the owner");
    const audit = (await a.req("audit")).body;
    assert.equal(audit.intact, true);
    assert.ok(audit.entries.some((e: any) => e.action === "app-stop"));
    assert.equal(l.exited instanceof Promise, true);
    const info = JSON.stringify(audit);
    assert.ok(!info.includes(MARK) && !info.includes(PASS));
  });

  it("the log holds no passcode, recovery code, planted words or collection text", () => {
    const logs = walk(join(app, "logs")).map((f) => readFileSync(f, "utf8")).join("\n");
    assert.ok(logs.length > 0);
    for (const s of [PASS, recovery, MARK, "MANTLE", "TOPPS", "Smoke Collection"]) assert.ok(!logs.includes(s), `the log holds ${s}`);
  });

  it("plain failures: port in use, a file where the data folder should be; each says what to do and where the log is", async () => {
    // stop the running one first so its port and lock are free for the clash
    const a = agent({ port });
    await a.req("login", { passcode: PASS, name: "Owner" });
    await a.req("app-stop", {});
    await sleep(1500);
    const busy = createServer().listen(port, "127.0.0.1");
    await new Promise((r) => busy.once("listening", r));
    const clash = launch();
    assert.equal(await stopped(clash), 1);
    assert.match(clash.out(), /already using port/i);
    assert.match(clash.out(), /museumwright\.log/);
    assert.ok(!/at .*\.ts:\d+/.test(clash.out()), "no stack trace for the owner to read");
    busy.close();
    await sleep(300);
    const blocker = join(tmp("exe-block"), "file");
    writeFileSync(blocker, "x");
    const p2 = await freePort();
    const bad = spawn(EXE!, ["--data", join(blocker, "inside"), "--port", String(p2), "--no-browser"], { env: env(), stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    bad.stdout!.on("data", (d) => (out += d));
    bad.stderr!.on("data", (d) => (out += d));
    const code = await new Promise<number | null>((ok) => bad.on("exit", ok));
    assert.equal(code, 1);
    assert.match(out, /can't write to its data folder/);
    assert.match(out, /Nothing in your collection was changed/);
  });

  it("a collection folder inside OneDrive (or any synced folder) is flagged in plain words", async () => {
    const synced = join(tmp("exe-sync"), "OneDrive", "Documents", "Museumwright Collection");
    mkdirSync(join(synced, ".."), { recursive: true });
    const p = await freePort();
    const l = spawn(EXE!, ["--data", synced, "--port", String(p), "--no-browser"], { env: { ...env(), MW_APP_DIR: tmp("exe-app2") }, stdio: ["ignore", "pipe", "pipe"] });
    kids.push(l);
    let out = "";
    l.stdout!.on("data", (d) => (out += d));
    const t0 = Date.now();
    let fr: any;
    while (Date.now() - t0 < 60_000) {
      try {
        fr = (await agent({ port: p }).req("first-run")).body;
        if (fr.app) break;
      } catch {
        await sleep(200);
      }
    }
    assert.ok(fr.warnings.some((w: string) => /OneDrive/.test(w) && /copies/.test(w)), JSON.stringify(fr.warnings));
    assert.match(out, /inside OneDrive/);
    l.kill();
  });

  it("start at login is off, and opt-in on and off works (not on Windows here: the registry is the owner's)", async () => {
    if (process.platform === "win32") return;
    const home = tmp("exe-home");
    const p = await freePort();
    const l = spawn(EXE!, ["--data", join(tmp("exe-d3"), "c"), "--port", String(p), "--no-browser"], { env: { ...env(), MW_APP_DIR: tmp("exe-app3"), HOME: home, XDG_CONFIG_HOME: join(home, ".config") }, stdio: "ignore" });
    kids.push(l);
    const t0 = Date.now();
    const a = agent({ port: p });
    for (; Date.now() - t0 < 60_000; await sleep(200)) { try { if ((await a.req("app")).body.app) break; } catch { /* not yet */ } }
    assert.equal((await a.req("app")).body.startAtLogin, false, "off by default");
    const made = await a.req("first-run", { title: "Login Test", name: "O", passcode: PASS });
    assert.equal(made.status, 200);
    assert.equal((await a.req("app-login-item", { on: true })).body.startAtLogin, true);
    const f = process.platform === "darwin" ? join(home, "Library", "LaunchAgents", "com.museumwright.box.plist") : join(home, ".config", "autostart", "museumwright.desktop");
    assert.ok(existsSync(f) && /--at-login/.test(readFileSync(f, "utf8")));
    assert.equal((await a.req("app-login-item", { on: false })).body.startAtLogin, false);
    assert.ok(!existsSync(f));
    l.kill();
  });

  it("uninstall says where the data is and leaves it; its own program cache goes only with --yes", () => {
    const r = spawnSync(EXE!, ["--uninstall"], { encoding: "utf8", env: env() });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes(data), "says where the collection is");
    assert.match(r.stdout, /NOT touched/);
    assert.ok(existsSync(join(app, "runtime")), "the cache stays without --yes");
    const y = spawnSync(EXE!, ["--uninstall", "--yes"], { encoding: "utf8", env: env() });
    assert.equal(y.status, 0);
    assert.ok(!existsSync(join(app, "runtime")), "the program cache is gone");
    assert.ok(existsSync(join(data, "Collection", "private")) && existsSync(join(data, "Backups")), "the collection and its backups are untouched");
    assert.ok(walk(join(data, "Backups")).length >= 1);
  });

  it("the executable wrote nothing next to itself", () => {
    const dir = join(EXE!, "..");
    const names = readdirSync(dir);
    for (const n of names) assert.ok(!/\.(lock|log|json)$/.test(n) || n.includes("sha256") || n.startsWith("package"), `a stray file beside the program: ${n}`);
  });
});

// Keep the imports used by other suites honest when MW_EXE is unset.
void box;
void client;
