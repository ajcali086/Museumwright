/**
 * Words from a photograph. A card's printed name, a slab label, a
 * certificate number are text; once read, they are a span like any other, so
 * a proposal can cite them word for word. What OCR reads is the machine's,
 * and is marked so (`machine_read`): a person can keep or correct it, and it
 * is never presented as the museum's own transcription.
 *
 * The engine is whatever MW_OCR_CMD names (a command that takes the image's path
 * and prints its text), else the reader bundled in the packaged program, else
 * tesseract if it is on the PATH. With none, nothing is read and everything else
 * works.
 */
import { spawnSync } from "node:child_process";
import { runLimited } from "./limits.ts";
import { createRequire } from "node:module";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { filterOcrSpans, type NullContext } from "./nullState.ts";
import { enabled } from "./synphorus.ts";

/** The reader inside the packaged program (tesseract as WebAssembly), if this build carries it and the program said to use it. */
function bundled(): { cmd: string; args: string[] } | null {
  if (process.env.MW_OCR_BUNDLED !== "1") return null;
  const runner = ["./ocr-wasm.ts", "./ocr-wasm.js"].map((f) => fileURLToPath(new URL(f, import.meta.url))).find((f) => existsSync(f));
  if (!runner) return null;
  try {
    const need = createRequire(import.meta.url);
    need.resolve("tesseract.js");
    need.resolve("@tesseract.js-data/eng/package.json");
  } catch {
    return null;
  }
  return { cmd: process.execPath, args: runner.endsWith(".ts") ? ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", runner] : [runner] };
}

function command(): { cmd: string; args: string[] } | null {
  const custom = process.env.MW_OCR_CMD?.trim();
  if (custom) {
    // Words split on spaces; "double quotes" keep a path with spaces together (C:\Program Files\...).
    const [cmd, ...args] = (custom.match(/"[^"]*"|\S+/g) ?? []).map((w) => w.replace(/^"|"$/g, ""));
    return { cmd, args };
  }
  const inside = bundled();
  if (inside) return inside;
  return tesseractOnPath() ? { cmd: "tesseract", args: [] } : null;
}

/** Asked once per run, not on every status screen. */
let tesseractFound: boolean | undefined;
const tesseractOnPath = () => (tesseractFound ??= ((has) => has.status === 0 || !!has.stdout || !!has.stderr)(spawnSync("tesseract", ["--version"], { encoding: "utf8", timeout: 5000 })));

export const ocrAvailable = () => command() !== null;

export type OcrReport = {
  /** Tokens the structural filter removed, counted by reason. Never the tokens: they can be private. */
  byReason: Record<string, number>;
  /** The last photograph's clarity: the share of its tokens that were real words or numbers (0..1). */
  clarity?: number;
  /** How the last photograph's reading ended: words (ok), only noise left (noise), or nothing at all (collapse). */
  outcome?: "ok" | "noise" | "collapse";
};

/**
 * The cleaned words in an image, or undefined if none are read. One line of text: a span has no layout.
 * The engine's lines first go through the structural null-state filter (no AI): a line of nothing but
 * noise is dropped, and noise tokens are stripped out of a line that has real words, so nothing is
 * ever proposed from glare. `ctx.allow` is the pack and collection vocabulary, which always passes.
 */
export async function readWords(path: string, ctx: NullContext = {}, report?: OcrReport): Promise<string | undefined> {
  const c = command();
  if (!c) return undefined;
  // Not spawnSync: a slow reader must not hold the whole desk still while it works. It has a time limit, and a plain note when it is hit.
  const r = await runLimited(c.cmd, c.cmd === "tesseract" ? [path, "stdout", "--psm", "11", "-l", "eng"] : [...c.args, path], { name: "ocr", ms: 120_000 });
  if (report) report.outcome = "collapse";
  if (r.timedOut) console.error(`The text reader did not answer in time, so it was stopped; this photograph goes in unread. (${r.message})`);
  if (!r.ok) return undefined;
  const lines = r.stdout
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => (l.match(/[A-Za-z0-9]/g) ?? []).length >= 2);
  if (!lines.length) return undefined;
  const f = enabled("nullstate") ? filterOcrSpans(lines, ctx) : { kept: lines.map((text) => ({ text, nullTokens: [], original: text })), dropped: [], byReason: {} as Record<string, number> };
  const total = lines.reduce((n, l) => n + l.split(/\s+/).filter(Boolean).length, 0);
  if (report) report.clarity = total ? Math.round((f.kept.reduce((n, k) => n + k.text.split(/\s+/).filter(Boolean).length, 0) / total) * 100) / 100 : 1;
  if (report) for (const [k, n] of Object.entries(f.byReason)) report.byReason[k] = (report.byReason[k] ?? 0) + n;
  const words = f.kept
    .map((k) => k.text)
    .filter((t) => (t.match(/[A-Za-z0-9]/g) ?? []).length >= 2)
    .join(" ");
  if (report) report.outcome = words.length >= 4 ? "ok" : "noise";
  return words.length >= 4 ? words : undefined;
}
