/**
 * The packaged app: what runs when the owner double-clicks Museumwright.
 *
 * It is the same box as `mw desk`, the same core and the same checks, with the
 * parts a person with no terminal needs around it: a data folder in
 * Documents with a plain name, one running copy at a time, a first-run wizard
 * in the browser, a status screen, an explicit Stop, plain errors with a log
 * file, an update notice that never installs anything, and phone access as an
 * explicit switch that is OFF every time it starts (loopback only until the
 * owner turns it on, knowing what that means).
 *
 * Nothing is written next to the program. The collection lives in
 * <Documents>/Museumwright Collection; everything else the app keeps
 * (settings, its small state, logs, the certificate authority's key) is in
 * the user's app-data folder, which is not synced like Documents often is.
 */
import { Mover, suggestDestination } from "./move.ts";
import { spawn, spawnSync } from "node:child_process";
import { appendFileSync, closeSync, existsSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import { homedir, hostname, networkInterfaces, platform } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ocrAvailable } from "./ocr.ts";
import { createMuseumServer } from "./serve/server.ts";
import { localTls, isPrivateIp } from "./serve/tls.ts";
import { createBootstrap, privateOnly } from "./serve/bootstrap.ts";
import { X509Certificate } from "node:crypto";
import type { AppHooks } from "./serve/appinfo.ts";
import { isMuseum } from "./serve/museum.ts";

export const DEFAULT_PORT = 8787;
const REPO = "ajcali086/Museumwright";

/* ── where things are ────────────────────────────────────────────── */

export function appDir(env = process.env): string {
  if (env.MW_APP_DIR) return resolve(env.MW_APP_DIR);
  if (platform() === "win32") return join(env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"), "Museumwright");
  if (platform() === "darwin") return join(homedir(), "Library", "Application Support", "Museumwright");
  return join(env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "museumwright");
}

/** The user's Documents folder as the system has it: on Windows it is often redirected (into OneDrive, say), so ask. */
export function documentsDir(env = process.env): string {
  if (env.MW_DOCUMENTS_DIR) return resolve(env.MW_DOCUMENTS_DIR);
  if (platform() === "win32") {
    const r = spawnSync("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders", "/v", "Personal"], { encoding: "utf8" });
    const m = /Personal\s+REG(?:_EXPAND)?_SZ\s+(.+)/.exec(r.stdout ?? "");
    if (m) return m[1].trim().replace(/%([^%]+)%/g, (_, k) => env[k] ?? env[k.toUpperCase()] ?? `%${k}%`);
  } else if (platform() === "linux") {
    try {
      const m = /XDG_DOCUMENTS_DIR="?([^"\n]+)"?/.exec(readFileSync(join(homedir(), ".config", "user-dirs.dirs"), "utf8"));
      if (m) return m[1].replace("$HOME", homedir());
    } catch {
      /* none: the usual place */
    }
  }
  return join(homedir(), "Documents");
}

export const DATA_FOLDER_NAME = "Museumwright Collection";

/** A folder that a cloud service keeps copies of: sealed files syncing is a choice to make knowingly. */
export function cloudSyncService(path: string, env = process.env): string | undefined {
  const lower = path.replace(/\\/g, "/").toLowerCase();
  for (const v of ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"]) {
    const root = env[v]?.replace(/\\/g, "/").toLowerCase();
    if (root && (lower === root || lower.startsWith(root + "/"))) return "OneDrive";
  }
  const hit = /(^|\/)(onedrive|dropbox|icloud drive|mobile documents|google drive|googledrive|box sync|box|pcloud|sync\.com|mega)(\b|[ -][^/]*)?(\/|$)/.exec(lower);
  if (!hit) return undefined;
  return { onedrive: "OneDrive", dropbox: "Dropbox", "icloud drive": "iCloud Drive", "mobile documents": "iCloud Drive", "google drive": "Google Drive", googledrive: "Google Drive", "box sync": "Box", box: "Box", pcloud: "pCloud", "sync.com": "Sync.com", mega: "MEGA" }[hit[2]];
}

/** A name phones can find: the computer's own name, as a .local name. A made-up name would not be answered. */
export function boxNameFrom(host: string): string {
  const clean = host.toLowerCase().replace(/\.local$/, "").replace(/[^a-z0-9-]+/g, "-").replace(/^-+|-+$/g, "");
  return `${clean || "museum"}.local`;
}

/* ── settings and the log ────────────────────────────────────────── */

type Settings = { data?: string; oldData?: string; port?: number; boxName?: string; updateCheck?: boolean; lastUpdateCheck?: string };
const readSettings = (dir: string): Settings => {
  try {
    return JSON.parse(readFileSync(join(dir, "settings.json"), "utf8")) as Settings;
  } catch {
    return {};
  }
};
const writeSettings = (dir: string, s: Settings) => {
  mkdirSync(dir, { recursive: true });
  const tmp = join(dir, "settings.json.tmp");
  writeFileSync(tmp, JSON.stringify(s, null, 2) + "\n");
  renameSync(tmp, join(dir, "settings.json"));
};

/**
 * The log says what the app did, never what is in the collection: event names,
 * ports, error codes. A server error's message may hold anything (a field's
 * value, words read off a photograph), so only its code is kept.
 */
export function makeLog(file: string) {
  mkdirSync(dirname(file), { recursive: true });
  try {
    if (statSync(file).size > 1_000_000) renameSync(file, `${file}.1`);
  } catch {
    /* no log yet */
  }
  return (event: string, detail = "") => {
    const safe = detail.replace(/[\r\n]+/g, " ").slice(0, 120);
    try {
      appendFileSync(file, `${new Date().toISOString()} ${event}${safe ? " " + safe : ""}\n`);
    } catch {
      /* a log that can't be written must not stop the archive */
    }
  };
}
export const codeOf = (e: unknown) => /\b(E[A-Z]{3,}|ERR_[A-Z_]+)\b/.exec(String((e as { code?: string })?.code ?? "") + " " + String((e as Error)?.message ?? ""))?.[1];
const frames = (e: unknown) => String((e as Error)?.stack ?? "").split("\n").filter((l) => /^\s+at /.test(l)).slice(0, 4).map((l) => l.replace(/\(.*[\\/]([^\\/]+:\d+):\d+\)/, "($1)").trim()).join(" | ");

/* ── small things around the box ─────────────────────────────────── */

function openUrl(url: string) {
  if (process.env.MW_NO_BROWSER === "1") return;
  const [cmd, args]: [string, string[]] = platform() === "win32" ? ["cmd", ["/c", "start", "", url]] : platform() === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  try {
    spawn(cmd, args, { detached: true, stdio: "ignore" }).on("error", () => undefined).unref();
  } catch {
    /* no browser to open: the address is printed */
  }
}

/** The status window: a small app-style window where the browser offers one, else the desk's Status tab in the default browser. */
function openStatusWindow(url: string) {
  if (process.env.MW_NO_BROWSER === "1") return;
  const candidates =
    platform() === "win32"
      ? [join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Microsoft", "Edge", "Application", "msedge.exe"), join(process.env.ProgramFiles ?? "C:\\Program Files", "Google", "Chrome", "Application", "chrome.exe")]
      : platform() === "darwin"
        ? ["/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
        : ["/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/microsoft-edge"];
  const found = candidates.find((c) => existsSync(c));
  if (!found) return openUrl(url);
  try {
    spawn(found, [`--app=${url}`, "--window-size=480,760"], { detached: true, stdio: "ignore" }).on("error", () => undefined).unref();
  } catch {
    openUrl(url);
  }
}

const lanIps = () =>
  Object.values(networkInterfaces())
    .flat()
    .filter((i) => i && i.family === "IPv4" && !i.internal && isPrivateIp(i.address))
    .map((i) => i!.address);

const gitPresent = () => spawnSync("git", ["--version"], { encoding: "utf8" }).status === 0;

/** Compare "0.1.0"-style versions. */
export const newer = (latest: string, current: string) => {
  const a = latest.replace(/^v/, "").split(".").map((n) => parseInt(n, 10) || 0);
  const b = current.replace(/^v/, "").split(".").map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
};

/** Start at login is opt-in: a file or registry value the owner turned on, and can turn off in the same place. */
export const loginItem = {
  file: () => (platform() === "darwin" ? join(homedir(), "Library", "LaunchAgents", "com.museumwright.box.plist") : join(homedir(), ".config", "autostart", "museumwright.desktop")),
  command: () => process.env.MW_LAUNCHER_EXE ?? process.execPath,
  on(): boolean {
    const exe = loginItem.command();
    if (platform() === "win32") return spawnSync("reg", ["add", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run", "/v", "Museumwright", "/t", "REG_SZ", "/d", `"${exe}" --at-login`, "/f"]).status === 0;
    const f = loginItem.file();
    mkdirSync(dirname(f), { recursive: true });
    writeFileSync(
      f,
      platform() === "darwin"
        ? `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0"><dict><key>Label</key><string>com.museumwright.box</string><key>ProgramArguments</key><array><string>${exe}</string><string>--at-login</string></array><key>RunAtLoad</key><true/></dict></plist>\n`
        : `[Desktop Entry]\nType=Application\nName=Museumwright\nExec="${exe}" --at-login\nX-GNOME-Autostart-enabled=true\n`,
    );
    return true;
  },
  off() {
    if (platform() === "win32") spawnSync("reg", ["delete", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run", "/v", "Museumwright", "/f"]);
    else rmSync(loginItem.file(), { force: true });
  },
  isOn(): boolean {
    if (platform() === "win32") return spawnSync("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run", "/v", "Museumwright"]).status === 0;
    return existsSync(loginItem.file());
  },
};

/* ── plain errors ────────────────────────────────────────────────── */

export class Plain extends Error {}

/** A message for the person, never a stack: what happened, what to do, where the log is. */
export function plainStart(e: unknown, ctx: { port: number; data: string; log: string }): string {
  const code = codeOf(e);
  const tail = `\n\n  A log of what the app did (it holds no collection text, values or passcodes) is at:\n  ${ctx.log}`;
  if (e instanceof Plain) return e.message + tail;
  if (code === "EADDRINUSE")
    return `Another program on this computer is already using port ${ctx.port}, which Museumwright needs.\n  If you have Museumwright open already, use that one. Otherwise close the other program, or start Museumwright with a different port\n  (add  --port ${ctx.port + 1}  after the program's name in a shortcut). Phones will need to pair again if the port changes.${tail}`;
  if (code === "EACCES" || code === "EPERM") return `This computer won't let Museumwright use port ${ctx.port}, or write to its folders.\n  Try a port above 1024, and check that ${ctx.data} isn't protected by another program.${tail}`;
  if (code === "EROFS" || code === "ENOSPC" || code === "EBUSY" || code === "ENOENT" || code === "ENOTDIR" || code === "EEXIST")
    return `Museumwright can't write to its data folder:\n  ${ctx.data}\n  ${code === "ENOSPC" ? "The disk is full." : code === "EROFS" ? "The folder is read-only." : code === "ENOENT" || code === "ENOTDIR" || code === "EEXIST" ? "The folder or its drive isn't there, or a file is in its way (a disconnected drive?)." : "The folder is in use or locked by another program."}\n  Free space, reconnect the drive, or choose another folder (add  --data "<folder>"  after the program's name in a shortcut).\n  Nothing in your collection was changed.${tail}`;
  return `Museumwright couldn't start${code ? ` (${code})` : ""}.\n  Nothing in your collection was changed. Try again; if it keeps happening, send the log file to whoever set this up.${tail}`;
}

/* ── the app ─────────────────────────────────────────────────────── */

type Flags = { data?: string; port?: number; noBrowser: boolean; atLogin: boolean; noUpdateCheck: boolean };
function parseFlags(argv: string[]): Flags {
  const f: Flags = { noBrowser: false, atLogin: false, noUpdateCheck: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--data") f.data = argv[++i];
    else if (a.startsWith("--data=")) f.data = a.slice(7);
    else if (a === "--port") f.port = Number(argv[++i]);
    else if (a.startsWith("--port=")) f.port = Number(a.slice(7));
    else if (a === "--no-browser") f.noBrowser = true;
    else if (a === "--at-login") f.atLogin = f.noBrowser = true;
    else if (a === "--no-update-check") f.noUpdateCheck = true;
  }
  return f;
}

const here = fileURLToPath(new URL("../", import.meta.url));
function versionInfo(): { version: string; build: string } {
  let version = "0.0.0";
  let build = process.env.MW_BUILD ?? "source";
  try {
    version = JSON.parse(readFileSync(join(here, "package.json"), "utf8")).version;
  } catch {
    /* source of unknown version */
  }
  try {
    const b = JSON.parse(readFileSync(join(here, "BUILD.json"), "utf8"));
    build = b.build ?? build;
    version = b.version ?? version;
  } catch {
    /* not a packaged build */
  }
  return { version, build };
}

/** The box's own answer to its status question, asked the way it listens: plain on this computer, or, when phone access is on, over its certificate and by its name. */
export async function askBox(port: number, boxName: string, ca?: string): Promise<{ ok: boolean; json: unknown }> {
  if (!ca) {
    const r = await fetch(`http://127.0.0.1:${port}/desk/api/app`, { signal: AbortSignal.timeout(8000) });
    return { ok: r.ok, json: await r.json() };
  }
  const https = await import("node:https");
  return new Promise((done, fail) => {
    const q = https.request({ host: "127.0.0.1", port, path: "/desk/api/app", method: "GET", servername: boxName, headers: { host: `${boxName}:${port}` }, ca, timeout: 8000 }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => {
        try {
          done({ ok: (res.statusCode ?? 0) < 300, json: JSON.parse(body) });
        } catch (e) {
          fail(e);
        }
      });
    });
    q.on("timeout", () => q.destroy(new Error("the archive did not answer")));
    q.on("error", fail);
    q.end();
  });
}

/** Switch the listener between this computer only and the network. If the new one will not open, put the old one back and say why in plain words. */
export async function switchPhone(on: boolean, was: boolean, io: { close: () => Promise<void>; listen: (phone: boolean) => Promise<void>; port: number }): Promise<{ ok: true } | { ok: false; problem: string; code?: string }> {
  await io.close();
  try {
    await io.listen(on);
    return { ok: true };
  } catch (e) {
    const code = codeOf(e);
    const problem =
      code === "EADDRINUSE" ? `Another program is using port ${io.port}, so Museumwright could not open it to the network.`
      : code === "EACCES" || code === "EPERM" ? "Windows or a security program would not let Museumwright open the network. If a firewall question appeared, choose Private networks and try again."
      : `Museumwright could not open itself to the network (${(e as Error).message}).`;
    try {
      await io.listen(was); // the desk comes back as it was
    } catch {
      /* the next start finds the archive where it was */
    }
    return { ok: false, problem, code };
  }
}

/** Is a program of ours answering at this port? (Not a login: the public status line.) */
async function ours(port: number): Promise<{ https: boolean } | null> {
  for (const scheme of ["http", "https"] as const) {
    try {
      const mod = await import(scheme === "http" ? "node:http" : "node:https");
      const ok = await new Promise<boolean>((done) => {
        const r = mod.request({ host: "127.0.0.1", port, path: "/desk/api/app", method: "GET", timeout: 1500, rejectUnauthorized: false }, (res: import("node:http").IncomingMessage) => {
          let body = "";
          res.on("data", (c) => (body += c));
          res.on("end", () => {
            try {
              done(JSON.parse(body).app === true);
            } catch {
              done(false);
            }
          });
        });
        r.on("error", () => done(false));
        r.on("timeout", () => (r.destroy(), done(false)));
        r.end();
      });
      if (ok) return { https: scheme === "https" };
    } catch {
      /* try the other scheme */
    }
  }
  return null;
}

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** The first thing anyone sees in the console window. Exact wording is part of the contract; a test holds it. */
export const SERVER_BANNER = "This window is the Museumwright server. Closing it stops the archive; your collection is saved. Use Status → Stop server to stop cleanly.";

export async function runApp(argv: string[]): Promise<number> {
  // The program carries its own text reader (tesseract as WebAssembly); use it unless the owner pointed MW_OCR_CMD elsewhere.
  process.env.MW_OCR_BUNDLED ??= "1";
  // And its own face reader (offline models inside the program), for grouping faces in photographs; MW_FACE_CMD overrides it.
  process.env.MW_FACES_BUNDLED ??= "1";
  const flags = parseFlags(argv);
  const app = appDir();
  const logFile = join(app, "logs", "museumwright.log");
  const settings = readSettings(app);
  let dataRoot = resolve(flags.data ?? process.env.MW_DATA_DIR ?? settings.data ?? join(documentsDir(), DATA_FOLDER_NAME));
  const chosenOutside = flags.data !== undefined || process.env.MW_DATA_DIR !== undefined;
  if (argv.includes("--print-data")) {
    console.log(`\nYour collection is in:\n  ${dataRoot}`);
    return 0;
  }
  mkdirSync(app, { recursive: true });
  const log = makeLog(logFile);
  const port = flags.port ?? settings.port ?? DEFAULT_PORT;
  let museumDir = join(dataRoot, "Collection");
  let backupsDir = join(dataRoot, "Backups");
  const stateDir = join(app, "state");
  const { version, build } = versionInfo();
  const ctx = { port, data: dataRoot, log: logFile };
  if (flags.noBrowser) process.env.MW_NO_BROWSER = "1";

  process.on("uncaughtException", (e) => {
    log("crash", `${codeOf(e) ?? "no-code"} ${frames(e)}`);
    console.error("\n" + plainStart(e, ctx) + "\n");
    process.exit(1);
  });
  process.on("unhandledRejection", (e) => {
    log("crash", `rejection ${codeOf(e) ?? "no-code"} ${frames(e)}`);
  });

  // One running copy. A second double-click opens the first one's desk.
  const lock = join(app, "app.lock");
  const claim = (): boolean => {
    try {
      closeSync(openSync(lock, "wx"));
      writeFileSync(lock, JSON.stringify({ pid: process.pid, port: null }));
      return true;
    } catch {
      return false;
    }
  };
  if (!claim()) {
    let other: { pid?: number; port?: number | null } = {};
    for (let i = 0; i < 40; i++) {
      try {
        other = JSON.parse(readFileSync(lock, "utf8"));
      } catch {
        other = {};
      }
      if (!other.pid || !alive(other.pid)) break; // stale: the last run didn't close cleanly
      if (other.port) {
        const o = await ours(other.port);
        if (o) {
          const url = `${o.https ? "https" : "http"}://localhost:${other.port}/desk/`;
          log("already-running", String(other.port));
          console.log(`Museumwright is already running. Opening its desk:\n  ${url}`);
          openUrl(url);
          return 0;
        }
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    rmSync(lock, { force: true });
    if (!claim()) throw new Plain("Another copy of Museumwright is starting at the same moment. Wait a few seconds and open it again.");
  }
  const release = () => rmSync(lock, { force: true });
  process.on("exit", release);

  try {
    mkdirSync(dataRoot, { recursive: true });
    mkdirSync(backupsDir, { recursive: true });
    const probe = join(dataRoot, ".write-test");
    writeFileSync(probe, "x");
    rmSync(probe);
    const readme = join(dataRoot, "READ ME FIRST.txt");
    if (!existsSync(readme))
      writeFileSync(
        readme,
        `This folder is your Museumwright collection.\r\n\r\n  Collection\\   your archive (records, photographs, the sealed private register)\r\n  Backups\\      sealed backups ("Backup now" in the app puts them here)\r\n\r\nBack up this whole folder. Uninstalling Museumwright never touches it.\r\nThe passcode and recovery code are the only way to open the sealed parts.\r\n`,
      );
  } catch (e) {
    release();
    log("data-folder", codeOf(e) ?? "unknown");
    console.error("\n" + plainStart(e, ctx) + "\n");
    return 1;
  }

  const warnings = () => ((sync) => sync ? [`Your collection folder is inside ${sync}. ${sync} will keep copies of everything in it, including the sealed photographs and the encrypted register (sealed, but copied to their servers). That is your choice to make. To keep it only on this computer, move the whole folder somewhere ${sync} doesn't watch (use "Move my collection out of ${sync}" below).`] : [])(cloudSyncService(dataRoot));

  let boxName = settings.boxName ?? boxNameFrom(hostname());
  let phone = false;
  let phoneProblem: string | undefined;
  let update: { latest: string; url: string } | null = null;
  let server: Server | undefined;
  let stopping = false;

  const hooks: AppHooks = {
    version,
    build,
    get dataDir() {
      return dataRoot;
    },
    logFile,
    get boxName() {
      return boxName;
    },
    port: () => port,
    phone: () => phone,
    addresses: () => lanIps().map((a) => `https://${a}:${port}`),
    ocr: () => ocrAvailable(),
    git: gitPresent,
    warnings,
    update: () => update,
    stop: () => void stop("The owner pressed Stop at the desk."),
    phoneProblem: () => phoneProblem,
    setPhone: async (on) => {
      phoneProblem = undefined;
      const r = await switchPhone(on, phone, { close: closeServer, listen: async (mode) => { phone = mode; await listen(); }, port });
      if (!r.ok) {
        phoneProblem = r.problem;
        log("phone-access-failed", r.code ?? "unknown");
        console.error(`\nPhone access did not turn on: ${r.problem}\n`);
        return;
      }
      log(on ? "phone-access-on" : "phone-access-off");
      const url = `${phone ? "https" : "http"}://localhost:${port}/desk/`;
      console.log(on ? `\nPhone access is ON. Anyone on this Wi-Fi network can reach the sign-in page. Desk: ${url}` : `\nPhone access is OFF. The archive is reachable from this computer only. Desk: ${url}`);
    },
    setBoxName: (n: string) => {
      boxName = boxNameFrom(n);
      writeSettings(app, { ...readSettings(app), boxName });
    },
    get backupsDir() {
      return backupsDir;
    },
    startAtLogin: () => loginItem.isOn(),
    setStartAtLogin: (on) => (on ? loginItem.on() : loginItem.off()),
  } as AppHooks;

  // Moving the collection out of a synced folder: one guided job, the original untouched until the owner says to delete it.
  const mover = new Mover({
    current: () => dataRoot,
    isSynced: (p) => cloudSyncService(p),
    pause: () => closeServer(),
    resume: async (root) => {
      dataRoot = root;
      museumDir = join(root, "Collection");
      backupsDir = join(root, "Backups");
      await listen();
      // Look at it before calling it moved: the new place must answer and be a museum.
      const r = await healthCheck();
      const j = r.json as { dataDir?: string };
      if (!r.ok || j.dataDir !== root || !isMuseum(museumDir)) throw new Error("the archive did not start properly from the new place");
      log("moved", "ok");
    },
    remember: (root, old) => {
      const { oldData: _drop, ...rest } = readSettings(app);
      writeSettings(app, { ...rest, data: root, ...(old ? { oldData: old } : {}) });
    },
  });
  mover.resumeOffer(settings.oldData);
  hooks.move = {
    sync: () => cloudSyncService(dataRoot),
    blocked: () => (chosenOutside ? "This copy of Museumwright was started with a folder chosen outside the app (in a shortcut or a setting), so the app can't change where your collection lives. Open it from its normal icon and try again." : undefined),
    suggest: () => suggestDestination((p) => cloudSyncService(p)),
    check: (dest) => mover.check(dest),
    start: (dest, key) => mover.start(dest, key),
    status: () => mover.status(),
    deleteOld: () => mover.deleteOld(),
  };

  let bootstrap: { server: import("node:http").Server; port: number; fingerprint: string; https: string } | undefined;
  const closeServer = () =>
    new Promise<void>((done) => {
      const b = bootstrap;
      bootstrap = undefined;
      b?.server.closeAllConnections?.();
      b?.server.close();
      if (!server) return done();
      server.closeAllConnections?.();
      server.close(() => done());
      server = undefined;
    });

  // The certificate is made at first run, so turning phone access on later is a switch and not a build.
  try {
    localTls(stateDir, [boxName], lanIps());
  } catch (e) {
    log("tls-first-run-failed", codeOf(e) ?? "unknown");
  }
  let listenCa: string | undefined;
  const healthCheck = () => askBox(port, boxName, listenCa);

  async function listen() {
    const names = [boxName];
    const tls = phone ? localTls(stateDir, names, lanIps()) : undefined;
    listenCa = tls?.ca;
    if (tls?.renewed) console.log("Note: this box made a new certificate authority; phones that trusted the old one must install the new one.");
    const created = createMuseumServer({
      museum: museumDir,
      state: stateDir,
      tls,
      publicUrl: phone ? `https://${boxName}:${port}` : undefined,
      quiet: false,
      app: hooks,
      bootstrap: () => {
        const ip = lanIps()[0];
        return bootstrap && ip ? { url: `http://${ip}:${bootstrap.port}`, fingerprint: bootstrap.fingerprint, https: bootstrap.https } : undefined;
      },
    });
    server = created.server;
    privateOnly(created.server); // a connection from outside the private network is dropped before anything is read
    bootstrap = undefined;
    if (phone && tls) {
      // The phone setup page: plain HTTP, the page and the public certificate only. If it cannot start, phone access still works; the pairing picture then falls back to the older two-step flow.
      const b = createBootstrap({ ca: tls.ca });
      const bport = await new Promise<number>((ok) => {
        const tryPort = (p: number) => {
          b.once("error", () => (p === 0 ? ok(-1) : tryPort(0)));
          b.listen(p, "0.0.0.0", () => ok((b.address() as { port: number }).port));
        };
        tryPort(port + 1);
      });
      if (bport > 0) bootstrap = { server: b, port: bport, fingerprint: new X509Certificate(tls.ca).fingerprint256.replace(/:/g, "").toLowerCase(), https: `https://${boxName}:${port}` };
    }
    await new Promise<void>((ok, fail) => {
      created.server.once("error", fail);
      // Loopback unless the owner turned phone access on: packaging never widens the default.
      created.server.listen(port, phone ? "0.0.0.0" : "127.0.0.1", ok);
    });
    writeFileSync(lock, JSON.stringify({ pid: process.pid, port }));
  }

  async function stop(why: string) {
    if (stopping) return;
    stopping = true;
    log("stop", why);
    console.log(`\nStopping: ${why}\nEverything is saved. Open Museumwright again to start it.`);
    await closeServer();
    release();
    process.exit(0);
  }
  for (const sig of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(sig, () => void stop(sig === "SIGHUP" ? "This window was closed." : "Stopped from the keyboard (Ctrl+C)."));

  try {
    await listen();
  } catch (e) {
    release();
    log("start-failed", codeOf(e) ?? "unknown");
    console.error("\n" + plainStart(e, ctx) + "\n");
    return 1;
  }
  if (flags.port !== undefined && flags.port !== settings.port) writeSettings(app, { ...readSettings(app), port: flags.port });
  if (flags.data && flags.data !== settings.data) writeSettings(app, { ...readSettings(app), data: dataRoot });

  const url = `http://localhost:${port}/desk/`;
  log("started", `${version} port ${port}`);
  console.log(`Museumwright ${version} (build ${build})\n`);
  console.log(`  The archive is running.`);
  console.log(`  Desk:        ${url}`);
  console.log(`  Your data:   ${dataRoot}`);
  console.log(`  Phone access: OFF (this computer only). Turn it on at the desk's Status page when you want a phone to connect.`);
  console.log(`\n  ${SERVER_BANNER}`);
  console.log(`  Minimise this window instead. Ctrl+C here also stops the server.`);
  if (process.stdout.isTTY) process.stdout.write("\x1b]0;Museumwright server - closing this window stops the archive\x07");
  console.log(`  While this computer sleeps, phones can't reach the archive.`);
  if (warnings().length) console.log(`\n  Note: ${warnings()[0]}`);
  if (!ocrAvailable()) console.log(`\n  No text reader is installed: photographs still go in, but no words are read off them (so no suggested fields) until one is added.`);
  if (!gitPresent()) console.log(`\n  Git isn't installed: the collection's history can't be kept. Install Git, then open Museumwright again.`);

  const first = !isMuseum(museumDir);
  if (!flags.noBrowser) {
    openUrl(url);
    if (!first) setTimeout(() => openStatusWindow(`${url}#/status`), 1500);
  }

  // An update notice, never an install. One GET to GitHub's public releases list: nothing about the collection is sent.
  if (!flags.noUpdateCheck && process.env.MW_NO_UPDATE_CHECK !== "1" && settings.updateCheck !== false) {
    const check = async () => {
      try {
        const r = await fetch(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { "user-agent": "museumwright-update-check", accept: "application/vnd.github+json" }, signal: AbortSignal.timeout(8000) });
        if (!r.ok) return;
        const j = (await r.json()) as { tag_name?: string; html_url?: string };
        if (j.tag_name && j.html_url && newer(j.tag_name, version)) update = { latest: j.tag_name.replace(/^v/, ""), url: j.html_url };
      } catch {
        /* offline: nothing to say */
      }
    };
    void check();
    setInterval(check, 24 * 3600_000).unref();
  }

  await new Promise(() => undefined);
  return 0;
}

export const appFolderName = (p: string) => basename(p);
