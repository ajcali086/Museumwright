/**
 * Looking for faces in the photographs already held. The engine is a command
 * that reads one photograph's bytes on its standard input and prints the
 * faces it found as JSON ([{ "box": [x, y, w, h], "score": 0.99, "embedding": [..] }],
 * box as fractions of the picture): MW_FACE_CMD names one; else the one bundled
 * in the packaged program runs offline from src/face-runner.ts. The photograph
 * is never written to disk in the clear, and nothing leaves this computer.
 * With neither, nothing is scanned and everything else works.
 */
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Detected, type FaceEngine, hasScanned, saveFaces } from "./faces.ts";
import { itemsIn } from "./items.ts";
import { bytesHash } from "./util.ts";
import { readMedia } from "./vault.ts";

function bundled(): { cmd: string; args: string[] } | null {
  if (process.env.MW_FACES_BUNDLED !== "1") return null;
  const runner = ["./face-runner.ts", "./face-runner.js"].map((f) => fileURLToPath(new URL(f, import.meta.url))).find((f) => existsSync(f));
  if (!runner) return null;
  try {
    createRequire(import.meta.url).resolve("@vladmandic/face-api/package.json");
  } catch {
    return null;
  }
  return { cmd: process.execPath, args: runner.endsWith(".ts") ? ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", runner] : [runner] };
}

function command(): { cmd: string; args: string[]; name: string } | null {
  const custom = process.env.MW_FACE_CMD?.trim();
  if (custom) {
    const [cmd, ...args] = (custom.match(/"[^"]*"|\S+/g) ?? []).map((w) => w.replace(/^"|"$/g, ""));
    return { cmd, args, name: "custom" };
  }
  const b = bundled();
  return b ? { ...b, name: "bundled" } : null;
}

/** The engine this computer has, or null: the Faces screen says so in plain words and does nothing else. */
export function faceEngine(): FaceEngine | null {
  const c = command();
  if (!c) return null;
  return {
    name: c.name,
    detect: (bytes) =>
      new Promise((ok, fail) => {
        const p = spawn(c.cmd, c.args, { stdio: ["pipe", "pipe", "pipe"] });
        let out = "";
        let err = "";
        p.stdout.on("data", (d) => (out += d));
        p.stderr.on("data", (d) => (err += d));
        p.on("error", fail);
        p.on("close", (code) => {
          if (code !== 0) return fail(new Error(`The face reader stopped (${err.trim().split("\n").pop() || `exit ${code}`}).`));
          try {
            const v = JSON.parse(out) as Detected[];
            if (!Array.isArray(v) || v.some((d) => !Array.isArray(d.box) || d.box.length !== 4 || !Array.isArray(d.embedding) || !d.embedding.length)) throw new Error("bad shape");
            ok(v);
          } catch {
            fail(new Error("The face reader gave an answer that could not be read."));
          }
        });
        p.stdin.on("error", () => undefined);
        p.stdin.end(Buffer.from(bytes));
      }),
  };
}

const IMAGE = /\.(jpe?g|png|webp)$/i;
export type ScanProgress = { done: number; total: number; faces: number; failed: number; /** The desk locked or the owner signed out before it finished. */ stopped?: boolean };

/** Every item photograph not yet looked at, once. Needs the vault key (the photographs are sealed). Returns the totals. */
export async function scanPhotographs(dir: string, key: Buffer | (() => Buffer | undefined), engine: FaceEngine, onProgress: (p: ScanProgress) => void = () => undefined): Promise<ScanProgress> {
  // A getter lets the desk's lock or a sign-out end the job: no sealed photograph is opened once the key is gone.
  const keyNow = typeof key === "function" ? key : () => key;
  const media = itemsIn(dir).flatMap((r) => (r.media ?? []).filter((m) => m.startsWith("private/media/") && IMAGE.test(m)));
  const p: ScanProgress = { done: 0, total: media.length, faces: 0, failed: 0 };
  for (const rel of media) {
    const k = keyNow();
    if (!k) return { ...p, stopped: true };
    try {
      const bytes = readMedia(dir, k, rel);
      const hash = bytesHash(bytes);
      if (!hasScanned(dir, hash)) {
        const found = await engine.detect(bytes);
        if (!keyNow()) return { ...p, stopped: true }; // locked while it was looking: keep nothing from this one
        p.faces += saveFaces(dir, hash, engine.name, found).faces.length;
      }
    } catch {
      p.failed++;
    }
    p.done++;
    onProgress({ ...p });
  }
  return p;
}
