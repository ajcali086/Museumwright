/**
 * Helpers the program starts (the text reader, git, a museum's own scripts,
 * the PDF tools) get a time limit and never hold the desk still while they run:
 * `runLimited` starts one without blocking, and kills it at its limit with a
 * plain message. MW_LIMIT_<NAME>_MS overrides a limit (tests, slow computers).
 */
import { spawn } from "node:child_process";

/** "5 seconds", or "less than a second" for a very short limit. */
export const secondsIn = (ms: number) => (ms < 1000 ? "less than a second" : `${Math.round(ms / 1000)} seconds`);

/** Ask a helper to stop; one that ignores the request is forced to end two seconds later. Returns a function that cancels the forcing (call it when the helper has gone). */
export function stopHelper(p: import("node:child_process").ChildProcess): () => void {
  p.kill();
  const hard = setTimeout(() => {
    if (p.exitCode === null && p.signalCode === null) p.kill("SIGKILL");
  }, 2000);
  p.once("close", () => clearTimeout(hard));
  return () => clearTimeout(hard);
}

export type Limited = { ok: boolean; status: number | null; stdout: string; stderr: string; timedOut: boolean; message?: string };

/** The limit for a named helper, in ms: the environment's, else the default. */
export const limitMs = (name: string, fallback: number) => {
  const v = Number(process.env[`MW_LIMIT_${name.toUpperCase().replace(/[^A-Z0-9]+/g, "_")}_MS`]);
  return Number.isFinite(v) && v >= 20 ? v : fallback;
};

export function runLimited(cmd: string, args: string[], o: { name: string; ms: number; cwd?: string; env?: NodeJS.ProcessEnv; input?: Buffer | string; maxBuffer?: number }): Promise<Limited> {
  const ms = limitMs(o.name, o.ms);
  return new Promise((done) => {
    let out = "";
    let err = "";
    let over = false;
    let finished = false;
    const finish = (r: Limited) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      done(r);
    };
    const p = spawn(cmd, args, { cwd: o.cwd, env: o.env, stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    const cap = o.maxBuffer ?? 8 << 20;
    const timer = setTimeout(() => {
      stopHelper(p);
      finish({ ok: false, status: null, stdout: out, stderr: err, timedOut: true, message: `${o.name} did not answer in ${secondsIn(ms)}, so it was stopped.` });
    }, ms);
    p.stdout.on("data", (d) => {
      if (out.length < cap) out += d;
      else over = true;
    });
    p.stderr.on("data", (d) => {
      if (err.length < cap) err += d;
    });
    p.on("error", (e) => finish({ ok: false, status: null, stdout: out, stderr: err || e.message, timedOut: false, message: `${o.name} could not be started (${e.message}).` }));
    p.on("close", (code) => finish({ ok: code === 0 && !over, status: code, stdout: out, stderr: err, timedOut: false }));
    p.stdin.on("error", () => undefined);
    p.stdin.end(o.input);
  });
}
