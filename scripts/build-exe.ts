/**
 * Build the Museumwright executable for one OS/architecture, from this repo:
 *
 *   node --experimental-strip-types scripts/build-exe.ts --os win|mac|linux --arch x64|arm64 [--out dist-exe]
 *
 * Inputs are pinned (packaging/pins.json) and checked by sha256: Node, and on
 * Windows MinGit. The app is this checkout's src/, structure/, desk/ and its
 * production dependencies from package-lock.json. Needs: Node 22, npm, Go,
 * tar, unzip. Cross-building needs nothing but those: one Linux machine can
 * build all three. The result is one file; run `<file> --version`.
 */
import { createHash } from "node:crypto";
import { cpSync, createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync, chmodSync, statSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
const arg = (n: string, d?: string) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > 0 ? process.argv[i + 1] : d;
};
const os = arg("os", process.platform === "win32" ? "win" : process.platform === "darwin" ? "mac" : "linux")!;
const arch = arg("arch", process.arch === "arm64" ? "arm64" : "x64")!;
const out = resolve(arg("out", "dist-exe")!);
const key = `${os === "mac" ? "darwin" : os}-${arch}`;
const goos = { win: "windows", mac: "darwin", linux: "linux" }[os]!;
const goarch = arch === "arm64" ? "arm64" : "amd64";
const pins = JSON.parse(readFileSync(join(root, "packaging/pins.json"), "utf8"));
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const cache = join(root, ".cache", "packaging");
const run = (cmd: string, args: string[], cwd = root, env: Record<string, string> = {}) => execFileSync(cmd, args, { cwd, stdio: "inherit", env: { ...process.env, ...env } });

const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");
async function fetchPinned(url: string, name: string, want: string) {
  mkdirSync(cache, { recursive: true });
  const file = join(cache, name);
  if (!existsSync(file) || sha256(file) !== want) {
    console.log(`fetching ${url}`);
    const r = await fetch(url);
    if (!r.ok) throw new Error(`${url}: ${r.status}`);
    writeFileSync(file, Buffer.from(await r.arrayBuffer()));
  }
  const got = sha256(file);
  if (got !== want) {
    rmSync(file);
    throw new Error(`${name}: sha256 ${got} is not the pinned ${want}; refusing to build with it`);
  }
  return file;
}

const pin = pins.node.files[key];
if (!pin) throw new Error(`no Node pinned for ${key}`);
const stage = join(root, ".cache", "stage", key);
rmSync(stage, { recursive: true, force: true });
mkdirSync(join(stage, "app"), { recursive: true });

// 1. Node, renamed so the firewall prompt and the task list say what it is.
const nodeArchive = await fetchPinned(pins.node.base + pin.name, pin.name, pin.sha256);
const unpacked = join(root, ".cache", "node-unpacked", key);
rmSync(unpacked, { recursive: true, force: true });
mkdirSync(unpacked, { recursive: true });
if (pin.name.endsWith(".zip")) run("unzip", ["-q", nodeArchive, "-d", unpacked]);
else run("tar", ["-xf", nodeArchive, "-C", unpacked]);
const nodeDir = join(unpacked, pin.name.replace(/\.(zip|tar\.gz|tar\.xz)$/, ""));
const exe = os === "win" ? "museumwright-box.exe" : "museumwright-box";
renameSync(join(nodeDir, os === "win" ? "node.exe" : "bin/node"), join(stage, exe));
if (os !== "win") chmodSync(join(stage, exe), 0o755);

// 2. The app: this checkout's code and its production dependencies, from the lockfile.
for (const d of ["src", "structure", "desk"]) cpSync(join(root, d), join(stage, "app", d), { recursive: true, filter: (p) => !p.includes("node_modules") });
for (const f of ["package.json", "package-lock.json", "LICENSE"]) if (existsSync(join(root, f))) cpSync(join(root, f), join(stage, "app", f));
run("npm", ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund"], join(stage, "app"));
rmSync(join(stage, "app", "package-lock.json"), { force: true });
// The text reader (tesseract.js, WebAssembly) ships as installed, minus the unused second copy of the English data.
{
  const data = join(stage, "app", "node_modules", "@tesseract.js-data", "eng");
  if (existsSync(join(data, "4.0.0"))) rmSync(join(data, "4.0.0"), { recursive: true });
}
// The face reader (face-api with TensorFlow.js as WebAssembly) ships as installed, minus what it never loads: source maps, type files,
// the browser and GPU builds, and the models its three nets don't use (expression, age and gender, the tiny ones).
{
  const nm = join(stage, "app", "node_modules");
  const drop = (dir: string, keep: (f: string) => boolean) => {
    for (const e of existsSync(dir) ? readdirSync(dir, { withFileTypes: true }) : []) {
      const p = join(dir, e.name);
      if (e.isDirectory()) drop(p, keep);
      else if (!keep(e.name)) rmSync(p, { force: true });
    }
  };
  // TensorFlow.js ships every module format; Node loads the one `.node.js` bundle of each package, and the wasm backend its binaries.
  drop(join(nm, "@tensorflow"), (f) => /^(package\.json|LICENSE.*|.*\.node\.js|.*\.wasm|.*worker.*\.js|tfjs-backend-wasm.*\.js)$/.test(f));
  drop(join(nm, "@vladmandic"), (f) => !/\.(map|d\.ts|md)$/.test(f));
  rmSync(join(nm, ".bin"), { recursive: true, force: true }); // command links into packages; some now point at files this program does not carry
  const models = join(nm, "@vladmandic", "face-api", "model");
  drop(models, (f) => /^(ssd_mobilenetv1_model|face_landmark_68_model|face_recognition_model)/.test(f));
  for (const d of ["src", "demo", "types", ".github"]) rmSync(join(nm, "@vladmandic", "face-api", d), { recursive: true, force: true });
}
const sha = (() => {
  try {
    return execFileSync("git", ["rev-parse", "--short=12", "HEAD"], { cwd: root, encoding: "utf8" }).trim();
  } catch {
    return "unknown";
  }
})();
const build = process.env.MW_BUILD ?? sha;
writeFileSync(join(stage, "app", "BUILD.json"), JSON.stringify({ version: pkg.version, build, target: key }, null, 2) + "\n");

// 3. Git for Windows (MinGit), so the client path needs nothing installed. Elsewhere the system's git is used.
if (pins.mingit.for.includes(key)) {
  const zip = await fetchPinned(pins.mingit.url, `MinGit-${pins.mingit.version}-64-bit.zip`, pins.mingit.sha256);
  run("unzip", ["-q", zip, "-d", join(stage, "git")]);
}

// 4. One deterministic zip, embedded in a small Go launcher.
mkdirSync(out, { recursive: true });
const payload = join(root, "launcher", "payload.zip");
run("go", ["run", "./cmd/pack", stage, payload], join(root, "launcher"));
const id = sha256(payload).slice(0, 16);
const name = `Museumwright-${pkg.version}-${os}-${arch}${os === "win" ? ".exe" : ""}`;
const target = join(out, name);
run("go", ["build", "-trimpath", "-ldflags", `-s -w -X main.version=${pkg.version} -X main.build=${build} -X main.payloadID=${id}`, "-o", target, "."], join(root, "launcher"), { GOOS: goos, GOARCH: goarch, CGO_ENABLED: "0" });
rmSync(payload);
const size = statSync(target).size;
const line = `${sha256(target)}  ${name}\n`;
writeFileSync(join(out, `${name}.sha256`), line);
console.log(`built ${target}\n  ${(size / 1e6).toFixed(1)} MB, payload ${id}, version ${pkg.version} build ${build}\n  ${line.trim()}`);
