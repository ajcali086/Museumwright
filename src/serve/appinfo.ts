/**
 * What the packaged app (src/app.ts) lends the desk: where the data lives,
 * whether phone access is on, what the box can't do yet (no text reader, no
 * suggestion model, no git), and the explicit ways to stop or back up. The
 * desk run from a terminal (mw desk) has none of this and works as before.
 */
export type AppHooks = {
  version: string;
  build: string;
  dataDir: string;
  logFile: string;
  boxName: string;
  setBoxName: (name: string) => void;
  port: () => number;
  phone: () => boolean;
  addresses: () => string[];
  ocr: () => boolean;
  git: () => boolean;
  warnings: () => string[];
  update: () => { latest: string; url: string } | null;
  stop: () => void;
  setPhone: (on: boolean) => Promise<void>;
  /** Why the last switch of phone access did not happen, in plain words (cleared by the next try). */
  phoneProblem?: () => string | undefined;
  backupsDir: string;
  startAtLogin: () => boolean;
  setStartAtLogin: (on: boolean) => void;
  /** Moving the collection out of a synced folder (see src/move.ts). Absent in tests that don't need it. */
  move?: {
    /** The cloud service watching the data folder, if any. */
    sync: () => string | undefined;
    /** Why a move can't be done here at all (the folder was chosen by a flag or a shortcut), if so. */
    blocked: () => string | undefined;
    suggest: () => string;
    check: (dest: string) => { ok: true } | { ok: false; why: string };
    start: (dest: string, key: Buffer | undefined) => { ok: true } | { ok: false; why: string };
    status: () => { state: "idle" | "working" | "done" | "failed"; step?: string; message?: string; from?: string; to?: string; oldFolder?: string; startedOnNew?: boolean };
    deleteOld: () => { ok: true } | { ok: false; why: string };
  };
};

/** The collector pack, as the wizard sets it up: each photograph an item, words read off it, stripped copies when shown. */
export const COLLECTOR_SETTINGS = { pack: "collector", media_ocr: true, media_policy: "strip" } as const;
