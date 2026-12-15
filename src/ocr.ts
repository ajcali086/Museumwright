/**
 * Words from a photograph. A card's printed name, a slab label, a
 * certificate number are text; once read, they are a span like any other, so
 * a proposal can cite them word for word. What OCR reads is the machine's,
 * and is marked so (`machine_read`): a person can keep or correct it, and it
 * is never presented as the museum's own transcription.
 *
 * The engine is tesseract if it is on the PATH, or whatever MW_OCR_CMD names
 * (a command that takes the image's path and prints its text). With neither,
 * nothing is read and everything else works.
 */
import { spawnSync } from "node:child_process";

function command(): { cmd: string; args: string[] } | null {
  const custom = process.env.MW_OCR_CMD?.trim();
  if (custom) {
    // Words split on spaces; "double quotes" keep a path with spaces together (C:\Program Files\...).
    const [cmd, ...args] = (custom.match(/"[^"]*"|\S+/g) ?? []).map((w) => w.replace(/^"|"$/g, ""));
    return { cmd, args };
  }
  const has = spawnSync("tesseract", ["--version"], { encoding: "utf8" });
  return has.status === 0 || has.stdout || has.stderr ? { cmd: "tesseract", args: [] } : null;
}

export const ocrAvailable = () => command() !== null;

/** The cleaned words in an image, or undefined if none are read. One line of text: a span has no layout. */
export function readWords(path: string): string | undefined {
  const c = command();
  if (!c) return undefined;
  const r = spawnSync(c.cmd, c.cmd === "tesseract" ? [path, "stdout", "--psm", "11", "-l", "eng"] : [...c.args, path], { encoding: "utf8", timeout: 120_000, maxBuffer: 8 << 20 });
  if (r.status !== 0) return undefined;
  const words = r.stdout
    .split("\n")
    .map((l) => l.replace(/\s+/g, " ").trim())
    .filter((l) => (l.match(/[A-Za-z0-9]/g) ?? []).length >= 2)
    .join(" ");
  return words.length >= 4 ? words : undefined;
}
