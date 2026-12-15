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
  backupsDir: string;
  startAtLogin: () => boolean;
  setStartAtLogin: (on: boolean) => void;
};

/** The collector pack, as the wizard sets it up: each photograph an item, words read off it, stripped copies when shown. */
export const COLLECTOR_SETTINGS = { pack: "collector", media_ocr: true, media_policy: "strip" } as const;
