/**
 * mw serve: the museum box. One server on the LAN:
 *
 *   /        the museum, for visitors: the viewer over the public slice,
 *            and the files it shows. Read-only, no sign-in.
 *   /desk    the curator's desk, behind the passcode: build the archive
 *            from nothing (create, pull a page, upload files or phone
 *            captures), decide the queue, check, and sync with GitHub
 *            when the web is there.
 *
 * Everything the desk does is a file in the museum's folders, checked by
 * the museum's own check:model and committed to its git history on the box.
 * Offline, nothing is lost; online, the same commits go to GitHub.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { handleKey, swapDeep, table, type Table } from "./handles.ts";
import { networkInterfaces, tmpdir } from "node:os";
import { createReadStream, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { hostname as osHostname } from "node:os";
import { createServer as createHttp, type IncomingMessage, type ServerResponse } from "node:http";
import { basename, extname, join, normalize, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { batch, tellTaken, type Told } from "../batch.ts";
import { itemsIn, neutralNames, pair, setVisibility } from "../items.ts";
import { enabled as enabledStage } from "../synphorus.ts";
import { conflictMessage, scorePair, signalsOf, suggestPairs } from "../pairing.ts";
import { readOcr } from "../ocrstore.ts";
import { cutoffsOf, labelOf, readTriage, revertWrite } from "../triage.ts";
import { heldHashes, release } from "../breaker.ts";
import { Pairing, Ration, newDeviceId } from "./devices.ts";
import { COLLECTOR_SETTINGS, type AppHooks } from "./appinfo.ts";
import { ocrAvailable } from "../ocr.ts";
import { allowNormalized, allowlist, baseFor, newWords } from "../lexicon.ts";
import { loadLibrary, teach } from "./lexhooks.ts";
import { DEFAULT_MODEL_URL as DEFAULT_MODEL, reach } from "../propose.ts";
import { Challenges, verifyAssertion, verifyRegistration, WebAuthnError } from "./webauthn.ts";
import { randomBytes } from "node:crypto";
import { createServer as createHttps } from "node:https";
import { keyInPlace, OTHER_KEY, readVault, olderWayIn, auditAnchor, decodeAnchor, encodeAnchor, recentAnchors, recordAnchor, verifyAnchor, keyOpensVault, audit, createVault, sealedHere, ensureMediaKeys, backupFailure, writeBackup, migrateMedia, openMedia, promoteOwner, readAudit, rotateVault, setTier, vaultExists, VaultError, KEYED_TIERS } from "../vault.ts";
import { insuranceReport } from "./insurance.ts";
import { locationSave, locationsView, regAdd, regGet, regRelease, regSet } from "./register.ts";
import { museumIntake, packFor } from "../pack.ts";
import { init } from "../init.ts";
import { DEFAULT_MODEL_URL } from "../propose.ts";
import { pull } from "../pull.ts";
import { RunLog, bytesHash } from "../util.ts";
import { migrateOcr } from "../ocrstore.ts";
import { apply, body, cantUndo, check, diffOf, museumScript, undoDecisions, today, planDecide, planKeep, planKeepGroup, planNote, planStatus, settle, type KeepAs, type Plan } from "./actions.ts";
import { APPRAISER_OFF, Desk, DeskError, stateDirFor } from "./auth.ts";
import { Uploads } from "./intake.ts";
import { createCite, handleCite, handleMcp, type Slice } from "./cite.ts";
import { planAddEvidence, planApply, planProposeText, planRetire, planSaveEntity, planSaveQuestion, planSaveRecord } from "./edit.ts";
import * as G from "./git.ts";
import { agenda, bothStandNotes, isSealed, planBelieved, planRefile, planSealedReading, planLeaning, planMigration, planReopen, planRelease, planToolsUpdate, type Pair } from "./bothstand.ts";
import { readBothStandGit } from "./kinds.ts";
import { planEditField, planKeepContradiction, planKeepDuplicate, planKeepFields, planKeepLink, planKeepQuestion, planMerge, planSettle, readBothStand, readLinks, type QuestionFields } from "./kinds.ts";
import * as F from "../faces.ts";
import { describeSealed, newEntryId, pairKey as pairKeyHeld, RANDOM_ID, toMove, routePairs, withPairKey, writeSealed } from "./sealedpairs.ts";
import { planUploadsMove, uploadsNeedMoving } from "./uploadsmove.ts";
import { anyWithheld, describeWithheld, forgetHidden, hiddenFiles, namedForHidden, repoVisibility, withheldToSend } from "./withheld.ts";
import { Locked, nameByShown, shareableArchive, Unchecked } from "./shareable.ts";
import { clearUnfinished } from "../unfinished.ts";
import { NOTE_OVERRIDE_LABEL, NOTE_REFUSAL, WORDS_OVERRIDE_LABEL, WORDS_REFUSAL, overridden, wordsCleared, wordsPrint, wordsRefusal, lessNamed, lessSources, lessWorth, publicWords, NEVER, SOURCES, clearedFor, freeText, hiddenEntry, lessMerges, rowCleared, rowPrint, visitorHidden, overlaps, scanFile, tooBig, type Gated } from "../notescan.ts";
import { committedIndex, describeBreaches, firstBytes, hiddenSignature, museumIndex, needKeyFile, sealedSignature, secretFields, Unreadable, UNREADABLE } from "../notegate.ts";
import { isHandWritten, oddFiles, sayRefused } from "../publicfiles.ts";
import { checkRoot, clearChecks, commitToSend, pushBreaches } from "../pushcheck.ts";
import { describeExposure, exposure } from "./exposure.ts";
import * as FCAP from "../face-caption.ts";
import * as FC from "../faces-count.ts";
import { candidates, diagnosticReport, faceEngine, scanPhotographs, selfTest, type ProbeResult, type ScanProgress } from "../facescan.ts";
import { isMuseum, readMuseum, spanRecord, spans, withOcr, type OcrAccess } from "./museum.ts";

/** On every response the box sends: no sniffing, no framing, no referrer leak, no sensors. */
export const SECURITY_HEADERS: Record<string, string> = {
  "x-content-type-options": "nosniff",
  "x-frame-options": "SAMEORIGIN",
  "referrer-policy": "strict-origin-when-cross-origin",
  "cross-origin-opener-policy": "same-origin",
  "cross-origin-resource-policy": "same-site",
  "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()",
};

/** The published museum's page policy (the museum template's vercel.json); the box sends it on the public museum too (MW-OVS-012). */
export const MUSEUM_CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob: https:; font-src 'self'; connect-src 'self'; frame-ancestors 'self'; base-uri 'self'; form-action 'self'; object-src 'none'";

export const DESK_DIR = fileURLToPath(new URL("../../desk/", import.meta.url));

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".yml": "application/yaml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".pdf": "application/pdf",
  ".txt": "text/plain; charset=utf-8",
  ".md": "text/plain; charset=utf-8",
  ".log": "text/plain; charset=utf-8",
};

export type ServeOptions = { /** Serve over TLS with this certificate. */ tls?: { cert: string; key: string; ca: string }; /** The address a phone should use to reach this desk, for the pairing screen. */ publicUrl?: string; museum: string; state?: string; modelUrl?: string; quiet?: boolean; /** Idle time before the desk locks (default 15 minutes). */ idleMs?: number; /** Tests only: who a request counts as, for rate limits. */ clientOf?: (req: IncomingMessage) => string; /** Set by the packaged app: where its data is, phone access, stop, backup now. */ app?: AppHooks; /** Tests only: whether a request comes from the computer this runs on. */ thisComputer?: (req: IncomingMessage) => boolean; /** Tests only: how the visibility of the GitHub repository is read. */ repoVisibility?: (repo: string) => Promise<"public" | "private" | "unknown">; /** The phone setup page, when the program runs one: where it is and the certificate fingerprint a phone must match before it installs anything. */ bootstrap?: () => { url: string; fingerprint: string; https: string } | undefined };

/** What a saved GitHub token is, from its look alone (never the token). A classic one reaches every repository its owner has. */
const tokenKind = (t?: string): "fine-grained" | "classic" | "unknown" | undefined => (!t ? undefined : t.startsWith("github_pat_") ? "fine-grained" : /^gh[pousr]_/.test(t) ? "classic" : "unknown");

/** Where the desk asks for a picture. The slashes stay as they are: written as %2F, one would hide the record's ID after it from `table` (handles.ts). */
export const mediaAddress = (path: string) => `/desk/api/media?path=${encodeURIComponent(path).replaceAll("%2F", "/")}`;

export function createMuseumServer(opts: ServeOptions) {
  const bindNote = { default: "127.0.0.1", wider: "Opening the desk to the network is an explicit choice: mw desk --host 0.0.0.0." };
  const dir = resolve(opts.museum);
  // A box that was killed mid-commit can leave git's lock behind; nothing of ours is running yet, so an old one goes.
  if (G.isRepo(dir)) G.clearStaleLock(dir);
  try { if (vaultExists(dir)) readVault(dir); } catch { /* said when it is used; reading it drops an old appraiser's way in */ }
  const desk = new Desk(stateDirFor(dir, opts.state), { idleMs: opts.idleMs });
  // Opaque handles for every session away from the owner's laptop (Shuck, 2026-12-21, 17:36; see handles.ts). The key stays in the
  // box's state folder: never in the museum, a payload, a log or a copy.
  const hkey = handleKey(stateDirFor(dir, opts.state));
  const maskStore = new AsyncLocalStorage<Table>();
  /** Text as a save would read an ID in it (MW-OVS-037): Unicode folded (NFKC), lower case. Trimming is covered by looking anywhere. */
  const idText = (s: string) => s.normalize("NFKC").toLowerCase();
  // ID shapes only, so ordinary words in a note ("c-section") are left alone: a sequence number, or eight characters of the random
  // alphabet (newid.ts), or a handle's ten.
  const SHAPE = String.raw`(?:\d{3,}|[0-9a-hjkmnp-tv-z]{8})`;
  /** An evidence or link ID anywhere in the text: a session away from the laptop is only ever given handles for them (MW-OVS-036). */
  const GUESSED_ID = new RegExp(String.raw`(?<![0-9a-z])(?:ev|ln)-${SHAPE}(?![0-9a-z])`);
  /** Every run in the text shaped as a handle, a record ID (with its span) or a proposal ID, as the save would read it. */
  const idRuns = (s: string) => [...idText(s).matchAll(new RegExp(String.raw`(?<![0-9a-z])(?:h-[0-9a-z]{10}|[rc]-${SHAPE})(?:#[0-9a-z:-]+)?(?![0-9a-z])`, "g"))].map((x) => x[0]);
  const pairing = new Pairing();
  const challenges = new Challenges();
  /** A claimed pairing window, until the phone's passkey is registered: two minutes, once. */
  const tickets = new Map<string, { name: string; opener: string; token: string; until: number }>();
  /** Sign-in challenges are free to ask for, so asking is rationed. */
  const begun = new Ration(20, 100);
  /** Who is asking, for rationing: the connection's address (a test may say otherwise). */
  const clientOf = (req: IncomingMessage) => opts.clientOf?.(req) ?? req.socket.remoteAddress ?? "unknown";
  /** Passkeys are tied to the box's name, so the name in the address is the site they belong to. */
  const where = (req: IncomingMessage) => {
    // When the box was told its public address, that is the site name and origin, whatever Host a request claims.
    if (opts.publicUrl) {
      const u = new URL(opts.publicUrl);
      if (/^[\d.]+$/.test(u.hostname)) throw new DeskError(400, "A phone can only use a passkey with the box's name (such as mill.local), not a number.");
      return { rpId: u.hostname, origin: u.origin };
    }
    const host = String(req.headers.host ?? "");
    const rpId = host.replace(/:\d+$/, "");
    if (!rpId || /^[\d.]+$/.test(rpId) || rpId.includes(":")) throw new DeskError(400, "A phone can only use a passkey with the box's name (such as mill.local), not a number. Open the desk by its name.");
    return { rpId, origin: `${opts.tls ? "https" : "http"}://${host}` };
  };
  /** MW-OVS-006: "the owner at the laptop" is a person on this computer, not anyone who knows the owner passcode. Loopback or one of this computer's own addresses. */
  const ownAddresses = () => new Set(Object.values(networkInterfaces()).flatMap((l) => (l ?? []).map((i) => i.address)));
  const fromThisComputer = (req: IncomingMessage) => {
    if (opts.thisComputer) return opts.thisComputer(req);
    const a = (req.socket.remoteAddress ?? "").replace(/^::ffff:/, "");
    return a === "127.0.0.1" || a === "::1" || ownAddresses().has(a);
  };
  const atLaptop = (req: IncomingMessage, token: string | undefined, tier: string) => tier === "owner" && !(token && desk.deviceOf(token)) && fromThisComputer(req);
  /**
   * Who may open what the owner marked private (Shuck, 2026-12-19; overseer gate recheck H1, H2): the owner at the laptop, and the family or
   * operator only when the owner allowed that tier. Anyone else (a paired phone, the owner's passcode from another device, the family
   * without the allowance, an appraiser) is answered as if the record did not exist: the same words as a missing id, so ids can't be probed.
   */
  const mayOpenPrivate = (req: IncomingMessage, token: string | undefined, tier: string) => atLaptop(req, token, tier) || ((tier === "family" || tier === "operator") && desk.read().privateFor?.[tier] === true);
  /** "No values" is kept by the museum's own build, so one that doesn't know it yet would publish everything (Andrew, 2026-12-29: it holds back more). */
  const knowsNoValues = () => { try { return readFileSync(join(dir, "scripts/lib/public.ts"), "utf8").includes("lessWorth("); } catch { return false; } };
  const NEEDS_TOOLS = "This museum's own tools don't leave the values out yet, so nothing was changed. Update the museum's tools first (Desk, Both Stand).";
  /** An item visitors can see: a photograph that joins it is copied to the site with it. */
  const isShown = (id: string) => itemsIn(dir).some((r) => r.id === id && (r.visibility ?? "private") !== "private");
  const privateIds = () => new Set(readMuseum(dir).records.filter((r) => (r as { visibility?: string }).visibility === "private").map((r) => r.id));
  /** The photographs of private records: by the id in the sealed file's name, and by what each private record lists. */
  const privateMedia = () => { const out = new Set<string>(); for (const r of readMuseum(dir).records) if ((r as { visibility?: string }).visibility === "private") for (const m of (r.media ?? []) as string[]) out.add(m); return out; };
  const hiddenFrom = (req: IncomingMessage, token: string | undefined, tier: string, id: string) => !mayOpenPrivate(req, token, tier) && privateIds().has(id);
  const loopback = (req: IncomingMessage) => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket.remoteAddress ?? "");
  /** DNS rebinding: a page on an attacker's name can reach this port from the owner's own browser, and its Host and Origin then agree with each other. So the Host must be a name this box answers to: an address (no name to rebind), localhost, the box's own name, this computer's name, or the public address it was told. */
  const hostServed = (req: IncomingMessage) => {
    const raw = String(req.headers.host ?? "");
    const m = /^(\[[0-9a-f:.]+\]|[^:\/@\s]+)(?::\d+)?$/i.exec(raw);
    if (!m) return false;
    const h = m[1].toLowerCase();
    if (h.startsWith("[") || /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h === "localhost") return true;
    const mine = new Set<string>([osHostname().toLowerCase(), `${osHostname().toLowerCase().replace(/\.local$/, "")}.local`]);
    if (opts.app?.boxName) mine.add(opts.app.boxName.toLowerCase());
    if (opts.publicUrl) mine.add(new URL(opts.publicUrl).hostname.toLowerCase());
    return mine.has(h);
  };
  const uploads = new Uploads(join(desk.dir, "intake"));
  const copyRoot = join(desk.dir, "copying");
  clearUnfinished(copyRoot);
  const checks = checkRoot(dir, desk.dir);
  for (const d of new Set([checks, checkRoot(dir)])) clearChecks(d); // the second is where `mw sync` checks

  // One write at a time: two curators deciding at once take turns.
  let queue: Promise<unknown> = Promise.resolve();
  const exclusive = <T>(fn: () => Promise<T> | T): Promise<T> => {
    const run = queue.then(fn, fn);
    queue = run.catch(() => undefined);
    return run;
  };

  const send = (res: ServerResponse, status: number, data: unknown) => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...SECURITY_HEADERS });
    const m = maskStore.getStore();
    res.end(JSON.stringify(m ? swapDeep(data, m.out) : data));
  };

  /**
   * The notes gate for hand-written pages the box serves from public/ (Andrew, 2026-12-21; sealed words, S2 ruled by Andrew, 2026-12-21).
   * A page is judged against what is committed and, while the box is unlocked (an owner signed in with the passcode), what is sealed too:
   * OCR, face names, sealed Both Stand entries, register values. While the box is locked it can't read the sealed words, so it serves a
   * hand-written page only if this box judged that very page clean against them while unlocked, and neither the page, the records nor
   * the sealed files have changed since; any other page answers as missing (fails closed). Verdicts are kept in memory only, so after the
   * box restarts a hand-written page waits for the owner to unlock. The index is rebuilt when the records, the sealed files or whether the
   * box is unlocked change, looked at most once a second and at once after any desk write, so an ordinary request costs a few stats.
   */
  /** The index, or undefined when what it is made from can't be read: then no hand-written page is cleared (MW-OVS-052). */
  const indexIf = (key?: Buffer) => { try { return museumIndex(dir, key); } catch (e) { if (e instanceof Unreadable) return undefined; throw e; } };
  type PageVerdict = { clean: boolean; sealedChecked: boolean };
  let pages: { looked: number; sig: string; unlocked: boolean; idx: ReturnType<typeof museumIndex> | undefined; verdicts: Map<string, PageVerdict> } | undefined;
  // Look again on the next request (not drop: a verdict judged with the sealed words stays good while they and the page are unchanged).
  const pagesStale = () => { if (pages) pages.looked = 0; if (shownBy) shownBy.looked = 0; };
  let shownBy: { looked: number; sig: string; key?: Buffer; idx: ReturnType<typeof museumIndex> } | undefined;
  /** What a session that is given only cleared words is judged against, as `state` judges it; kept while nothing it is made from changes. */
  const shownIndex = (key?: Buffer) => {
    const now = Date.now();
    if (!shownBy || now - shownBy.looked > 1000 || shownBy.key !== key) {
      const sig = `${hiddenSignature(dir)}#${sealedSignature(dir)}`;
      shownBy = shownBy?.sig === sig && shownBy.key === key ? { ...shownBy, looked: now } : { looked: now, sig, key, idx: indexIf(key) ?? committedIndex(dir) };
    }
    return shownBy.idx;
  };
  /** A photograph of a record held back because its words name one that isn't shown: held back with it, as `state` holds the record. */
  const wordsHold = (path: string, key?: Buffer) => readMuseum(dir).records.some((r) => ((r.media ?? []) as string[]).includes(path) && !wordsCleared("record", r as never, shownIndex(key)));
  function pageHeld(real: string, top: string): boolean {
    const rel = relative(top, real).split(sep).join("/");
    if (!isHandWritten(rel)) return false;
    const st = statSync(real);
    if (!st.isFile()) return false;
    const key = desk.unlockedKey();
    const sealedExists = vaultExists(dir);
    const now = Date.now();
    if (!pages || now - pages.looked > 1000 || pages.unlocked !== !!key) {
      const sig = `${hiddenSignature(dir)}#${sealedSignature(dir)}`;
      const keep = pages && pages.sig === sig;
      // Verdicts judged with the sealed words survive a lock (the words can't be read, but they haven't changed); the index is rebuilt.
      pages = keep && pages!.unlocked === !!key ? { ...pages!, looked: now } : { looked: now, sig, unlocked: !!key, idx: indexIf(key), verdicts: keep ? pages!.verdicts : new Map() };
    }
    const k = `${rel}|${st.size}|${st.mtimeMs}`;
    if (!pages.idx) return true;
    const known = pages.verdicts.get(k);
    if (sealedExists && !key) return !(known?.sealedChecked && known.clean); // locked: only a page already judged clean against the sealed words
    if (known !== undefined && (known.sealedChecked || !sealedExists)) return !known.clean;
    const held = scanFile(rel, st.size, (n) => firstBytes(real, n), pages.idx) !== "clean"; // one too big to check answers as missing too
    if (pages.verdicts.size > 5000) pages.verdicts.clear();
    pages.verdicts.set(k, { clean: !held, sealedChecked: !!key });
    return held;
  }

  function serveFile(res: ServerResponse, root: string, path: string, extra: Record<string, string> = {}) {
    let file = normalize(join(root, path));
    if (!file.startsWith(root.endsWith(sep) ? root : root + sep) && file !== root) return res.writeHead(403).end();
    if (existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
    // MW-OVS-034: only a plain file is sent. A folder named index.html (or anything else that isn't a plain file) answers as missing, and a
    // read error mid-send ends that one answer instead of taking the box down (an unhandled stream error is an uncaught exception).
    if (!existsSync(file) || !statSync(file).isFile()) return res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
    res.writeHead(200, { "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream", ...SECURITY_HEADERS, ...extra });
    createReadStream(file).on("error", () => res.destroy()).pipe(res);
  }

  const cookie = (req: IncomingMessage) => /(?:^|;\s*)mw_desk=([^;]+)/.exec(req.headers.cookie ?? "")?.[1];
  const setCookie = (res: ServerResponse, token: string, maxAge: number) =>
    res.setHeader("set-cookie", `mw_desk=${token}; HttpOnly; SameSite=Strict; Path=/desk; Max-Age=${maxAge}${opts.tls ? "; Secure" : ""}`);

  async function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
    let size = 0;
    const chunks: Buffer[] = [];
    for await (const c of req) {
      size += (c as Buffer).length;
      if (size > 1 << 20) throw new DeskError(413, "That request is too large.");
      chunks.push(c as Buffer);
    }
    const text = Buffer.concat(chunks).toString("utf8");
    let parsed: unknown;
    try {
      parsed = text ? JSON.parse(text) : {};
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error();
    } catch {
      throw new DeskError(400, "That request isn't JSON the desk can read.");
    }
    const m = maskStore.getStore();
    if (!m) return parsed as Record<string, unknown>;
    // MW-OVS-036 (S1, Andrew, 2026-12-21): a session away from the laptop is given handles for evidence and links, never their IDs, so a
    // raw ev- or ln- ID it sends is one it guessed. Every such ID answers as unknown, before anything looks it up: otherwise a write
    // naming an old ev-002 that rests on a private record would save where one naming no evidence is refused, and the difference would
    // say which old IDs exist behind private records, and how many. Checked here, before handles are turned back into IDs.
    const words = (v: unknown): string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(words) : v && typeof v === "object" ? [...Object.keys(v), ...Object.values(v).flatMap(words)] : []);
    // MW-OVS-037 (S1 draft, 2026-12-21): looked for anywhere in each value, after NFKC and lower case, not as the whole value: the save
    // trims what it is sent, so " ev-002" or "ev-002\n" would otherwise pass here and be read as ev-002 there.
    if (words(parsed).some((w) => GUESSED_ID.test(idText(w)))) throw new DeskError(404, "No such record.");
    return swapDeep(parsed, m.in) as Record<string, unknown>;
  }

  const str = (v: unknown, what: string) => {
    if (typeof v !== "string") throw new DeskError(400, `Missing ${what}.`);
    return v;
  };

  function needMuseum() {
    if (!isMuseum(dir)) throw new DeskError(409, "There is no museum here yet. Create one first.");
  }

  /** "New word?": words on an item's photographs the library has never seen. Computed here, for a session holding the key, and never written anywhere: the owner's answer is what is. */
  function newWordsOf(r: { kind?: string; passages?: { text: string }[]; sealedPassages?: { text: string }[] }) {
    if (r.kind !== "object" || !r.sealedPassages?.length) return [];
    const lib = loadLibrary(dir);
    const pack = packFor(dir);
    const base = baseFor(pack?.name);
    return newWords(lib, base, r.sealedPassages.map((p) => p.text), { allow: allowNormalized(allowlist(lib, base)) }).map((w) => w.word);
  }

  /** Front/back suggestions: items whose words and kept fields agree. Computed for a keyed session, never written; the owner confirms every pair. */
  function pairHintsOf(records: { id: string; kind?: string; fields?: Record<string, unknown>; sealedPassages?: { text: string }[] }[]) {
    const items = records.filter((r) => r.kind === "object" && r.sealedPassages?.length);
    if (items.length < 2 || !enabledStage("pairing")) return [];
    const lib = loadLibrary(dir);
    const base = baseFor(packFor(dir)?.name);
    return suggestPairs(items.map((r) => ({ id: r.id, signals: signalsOf(r.sealedPassages!.map((p) => p.text), lib, base, r.fields ?? {}) })));
  }

  /** An item the retry breaker has quarantined: counts and a kind only. The desk offers manual entry and a retry. */
  function heldOf(r: { kind?: string; source?: unknown }) {
    if (r.kind !== "object") return {};
    const src = r.source as { input_hash?: string; bytes_hashes?: string[] } | undefined;
    const held = heldHashes(dir);
    if (!held.size) return {};
    const hit = [src?.input_hash, ...(src?.bytes_hashes ?? [])].map((h) => (h ? held.get(h) : undefined)).find(Boolean);
    return hit ? { readHeld: hit } : {};
  }

  /** An item whose best open proposal ranks below this collection's re-shoot line: the photograph, not the reading, is likely the trouble. */
  function reshootOf(r: { id: string; kind?: string }, corrections: { kind?: string; status?: string; rank?: number; field?: { record?: string } }[]) {
    if (r.kind !== "object") return {};
    const mine = corrections.filter((c) => c.kind === "field" && c.status === "proposed" && c.field?.record === r.id);
    if (!mine.length) return {};
    const best = Math.max(...mine.map((c) => c.rank ?? 0));
    return best < cutoffsOf(dir).reshoot ? { reshoot: true } : {};
  }

  /**
   * The whole desk, as one read: what the curator sees on every screen.
   *
   * `limited` is every session that is not the owner at the laptop: the family,
   * the operator, the appraiser and a paired phone. A Both Stand entry the
   * owner has not released, or that has a sealed side, never reaches them
   * through this read, nor one resting on a record the owner marked private.
   * Private records are the owner's at the laptop. The family and the operator
   * see them only when the owner has allowed that tier; a paired phone never
   * does (Shuck, 2026-12-19): it is told only how many there are, kept on the laptop.
   * (Independent privacy attack, 2026-12-18, finding 1.)
   */
  /**
   * MW-DEFECT-003: a backup is written a piece at a time without stopping the box, one at a time, and how far it has got is kept here for
   * the Desk to show. A failure is told in plain words (never the engine's message); nothing is saved and an earlier backup is untouched.
   */
  let backupJob: { done: number; total: number } | undefined;
  async function runBackup(key: Buffer, outFile: string) {
    if (backupJob) throw new DeskError(409, "A backup is already being made. Wait for it to finish, then try again.");
    backupJob = { done: 0, total: 0 };
    try {
      return await writeBackup(dir, key, outFile, (done, total) => (backupJob = { done, total }));
    } catch (e) {
      throw new DeskError(500, backupFailure(e).message);
    } finally {
      backupJob = undefined;
    }
  }

  /**
   * MW-OVS-035 (draft S1, designers' QoS sample run, 2026-12-21): the entities a session that can't open private records is sent, judged
   * as the public slice and the shareable copy judge them (MW-OVS-017). An anchor or alias source on a private record goes; an alias left
   * with no source goes; an entity left with no anchor goes; and one that lost an anchor is named only as its shown records spell it
   * (its label, or else an alias they spell), or goes if they spell none. Otherwise a person only a private record names reaches a phone,
   * the family or the operator, label and aliases both.
   */
  function entitiesShownTo(full: ReturnType<typeof readMuseum>, hiddenIds: Set<string>) {
    if (!hiddenIds.size) return full.entities;
    const recOf = (s: unknown) => String(s ?? "").split("#")[0].replace(/^plate:/, "");
    const shown = new Map(full.records.filter((r) => !hiddenIds.has(r.id)).map((r) => {
      const x = r as unknown as Record<string, unknown>;
      const passages = Array.isArray(x.passages) ? (x.passages as { text?: unknown }[]).map((p) => String(p?.text ?? "")) : [];
      return [r.id, [x.title, x.caption, x.credit, x.alt].map((t) => (typeof t === "string" ? t : "")).concat(passages).join("\n")] as [string, string];
    }));
    return full.entities.flatMap((e) => {
      const anchors = (e.anchors ?? []) as string[];
      const kept = anchors.filter((a) => !hiddenIds.has(recOf(a)));
      if (anchors.length && !kept.length) return [];
      const raw = (e as { aliases?: { name?: unknown; sources?: unknown }[] }).aliases;
      const aliases = Array.isArray(raw) ? raw.flatMap((a) => {
        const src = Array.isArray(a?.sources) ? (a.sources as unknown[]) : [];
        const ks = src.filter((x) => !hiddenIds.has(recOf(x)));
        return src.length && !ks.length ? [] : [{ ...a, ...(Array.isArray(a?.sources) ? { sources: ks } : {}) }];
      }) : undefined;
      const base = { ...e, anchors: kept, ...(aliases ? { aliases } : {}) } as typeof e;
      if (kept.length === anchors.length && (!raw || aliases!.length === raw.length)) return [base];
      const named = kept.length ? nameByShown(base as unknown as Record<string, unknown>, kept, shown) : base;
      return named ? [named as unknown as typeof e] : [];
    });
  }

  /** What "Show it, no values" would leave out of each record, worked out again only when the record changes: a refresh asks for them all. */
  const noValuesSeen = new Map<string, { is: string; said: { noValues: string[]; noValuesTitle?: unknown } }>();
  function noValuesOf(r: { id: string }) {
    const is = JSON.stringify(r), was = noValuesSeen.get(r.id);
    if (was?.is === is) return was.said;
    const x = lessWorth<Record<string, unknown>>({ ...r, visibility: "public-no-value" });
    const said = { noValues: x.left, ...(x.left.includes("title") ? { noValuesTitle: x.row.title } : {}) };
    noValuesSeen.set(r.id, { is, said });
    return said;
  }

  function state(who: string, keyed = true, limited = false, seesPrivate = true, phone = false, own: Set<string> = new Set(), key?: Buffer) {
    if (!isMuseum(dir)) return { who, museum: null, path: dir };
    const full = readMuseum(dir);
    // Records the owner marked private are the owner's: another way in sees them only when the owner has allowed that tier.
    // One whose title, text or public details name a record that isn't shown is held back with them, as on the published site.
    const cleared = limited || !seesPrivate;
    let idx: ReturnType<typeof museumIndex> | undefined;
    // A session that is given only cleared words gets none when what is sealed can't be read, as if it held no key: its desk still opens.
    if (cleared) idx = indexIf(key);
    const blind = cleared && !idx;
    const noteIdx = () => (idx ??= blind ? committedIndex(dir) : museumIndex(dir, key));
    const hiddenIds = new Set(seesPrivate ? [] : full.records.filter((r) => (r as { visibility?: string }).visibility === "private" || !wordsCleared("record", r as never, noteIdx())).map((r) => r.id));
    // A phone, or the owner's passcode from another device, is told nothing of the private records: not how many there are, not their ids
    // or kinds (Shuck, 2026-12-19: no private count anywhere; the phone count finding, 2026-12-21). The one exception is what this very
    // session photographed, so it can add a back: it knows those already. Stubs are not records: they are listed apart and counted nowhere.
    const privateStub = phone ? { note: "Private records are kept on the laptop and open only there.", records: full.records.filter((r) => hiddenIds.has(r.id) && own.has(r.id)).map((r) => ({ id: r.id, kind: r.kind })) } : undefined;
    // The notes gate (Shuck, 2026-12-21; scope, Andrew, 17:23 PT): only cleared free text reaches anyone but the owner at the laptop, as on
    // the published site: a record's notes, an entity's notes, a question, an evidence link, a Both Stand entry's history. Judged against
    // what is committed and, when this session holds the key, what is sealed.
    // With a vault and no key (the operator, a phone signed in without the passcode), the sealed words are out of reach, so the gate
    // can't judge: no free text goes at all, only rows with none, or ones the owner overrode for exactly that text (Andrew, 2026-12-21).
    const keyless = blind || (cleared && vaultExists(dir) && !key);
    const ok = (kind: Gated, row: unknown) => !cleared || clearedFor(kind, row as Record<string, unknown>, noteIdx, keyless);
    // MW-OVS-039: a retired record may have been private, and nothing says so once it is gone. A decided proposal still names and quotes it,
    // so a session that can't open private records isn't given one that rests on a retired record.
    const live = new Set(full.records.map((r) => r.id));
    const away = new Set([...hiddenIds, ...(seesPrivate ? [] : full.tombstones.map((t) => t.id).filter((id) => !live.has(id)))]);
    const hiddenLinks = new Set(readLinks(dir).filter((l) => [l.from, l.to, ...((l.cites as { span: string }[] | undefined) ?? []).map((c) => spanRecord(c.span))].some((i) => !!i && away.has(String(i)))).map((l) => l.id));
    const m0 = !away.size ? full : {
      ...full,
      records: full.records.filter((r) => !hiddenIds.has(r.id)),
      entities: entitiesShownTo(full, away),
      corrections: full.corrections.filter((x) => {
        const c = x as unknown as { target: string; cites?: { span: string }[]; pair?: { a: string; b: string }; field?: { record: string }; question?: { record: string }; gap?: { record: string } };
        return ![spanRecord(c.target), ...(c.cites ?? []).map((q) => spanRecord(q.span)), c.pair?.a, c.pair?.b, c.field?.record, c.question?.record, c.gap?.record].some((i) => !!i && away.has(i));
      }),
      questions: full.questions.filter((q) => !((q as unknown as { last_known_source?: string[] }).last_known_source ?? []).some((s) => away.has(spanRecord(s)))),
      evidence: (full.evidence as unknown as { record: string; claim: { span: string } }[]).filter((e) => !away.has(e.record) && !away.has(spanRecord(e.claim.span))) as unknown as typeof full.evidence,
    };
    // Fields left out of a row, keeping the words sealed off its photographs (a hidden property, see withOcr) for whoever holds the key.
    const strip = <T,>(row: T, ...keys: string[]): T => {
      const r = row as Record<string, unknown>;
      if (!keys.some((k) => k in r)) return row;
      const out: Record<string, unknown> = { ...r };
      for (const k of keys) delete out[k];
      const sealed = (r as { sealedPassages?: unknown }).sealedPassages;
      if (sealed) Object.defineProperty(out, "sealedPassages", { value: sealed, enumerable: false });
      return out as T;
    };
    // Every other word of a row is held to the same (Chief's V2 of #134): the row goes, or, of where a record came from, what names the ID.
    const said = (kind: Gated, row: unknown) => !cleared || wordsCleared(kind, row as Record<string, unknown>, noteIdx());
    const pointsAt = <T,>(r: T): T => {
      const row = r as Record<string, unknown>, less = lessSources(row, noteIdx());
      const from = row.found_in, gone = from !== undefined && (hiddenIds.has(String(from)) || (!seesPrivate && !live.has(String(from))));
      const out = strip(r, ...(gone ? ["found_in"] : []), ...(less === row ? [] : SOURCES)) as Record<string, unknown>;
      if (less !== row) for (const k of SOURCES) if (less[k] !== undefined) out[k] = less[k];
      return out as T;
    };
    const m = !cleared ? m0 : {
      ...m0,
      records: m0.records.map((r0) => {
        const r = pointsAt(r0);
        if (!ok("record", r)) return strip(r, "notes", ...NEVER);
        const less = seesPrivate ? r : lessMerges(r as Record<string, unknown>);
        const { notes: kept } = less as { notes?: unknown };
        const out = strip(r, ...NEVER, ...(less === r ? [] : ["notes"]));
        if (less !== r && kept) (out as { notes?: unknown }).notes = kept;
        return out;
      }),
      museum: m0.museum && (said("museum", m0.museum) ? strip(m0.museum, ...NEVER) : lessNamed(strip(m0.museum, ...NEVER), noteIdx())!),
      entities: m0.entities.filter((e) => said("entity", e)).map((e) => strip(e, ...NEVER)).map((e) => (Array.isArray((e as { notes?: unknown }).notes) ? { ...e, notes: ((e as { notes: { note?: unknown }[] }).notes).filter((n) => !(typeof n?.note === "string" && (keyless || overlaps(n.note, noteIdx())))) } : e)),
      questions: m0.questions.filter((q) => ok("question", q) && said("question", q)).map((q) => strip(q, ...NEVER)),
      evidence: (m0.evidence as Record<string, unknown>[]).filter((e) => ok("evidence", e) && said("evidence", e)).map((e) => strip(e, ...NEVER)) as unknown as typeof full.evidence,
    };
    // A pair is withheld from a limited session if it is unreleased, has a sealed side, or rests on a record this session may not see.
    const touchesHidden = (...ids: (string | undefined)[]) => ids.some((i) => !!i && away.has(i));
    const withheldPairs = !limited ? [] : [...readBothStand(dir).filter((b) => !(b.released === true && !isSealed(b as unknown as Pair))).map((b) => b.id), ...hiddenIds];
    const pairsOf = () => {
      const all = readBothStand(dir).filter((b) => said("bothstand", b));
      if (!limited) return all;
      return all.filter((b) => {
        const spans = [(b as { claim_a?: { span: string } }).claim_a?.span, (b as { claim_b?: { span: string } }).claim_b?.span];
        return b.released === true && !isSealed(b as unknown as Pair) && !touchesHidden(...spans.map((x) => (x ? spanRecord(x) : undefined)));
      }).map((b) => (ok("bothstand", b) ? strip(b, ...NEVER) : strip(b, "history", "settled_note", ...NEVER)));
    };
    const text = spans(m.records);
    // Words read off a photograph are sealed: only an owner or family session holding the vault key has them (see withOcr);
    // anyone else sees a citation's span id and nothing of what the span says, not even the quote.
    const sealedSpan = (k: string) => /#ocr(-\d+)?$/.test(k);
    const seen = (_key: string, t: string | undefined | null) => t ?? null;
    const unsealed = (k: string) => !sealedSpan(k) || text.has(k);
    const hide = <C extends { span: string; quote?: string }>(c: C) => (unsealed(c.span) ? c : ({ span: c.span, sealed: true } as unknown as C));
    const byId = new Map(m.records.map((r) => [r.id, r]));
    const anchored = new Set(m.entities.flatMap((e) => e.anchors ?? []));
    const s = desk.read();
    const c = check(dir);
    return {
      who,
      path: dir,
      museum: m.museum,
      ...(privateStub ? { privateStub } : {}),
      ...(keyed ? { pairHints: pairHintsOf(m.records as never) } : {}),
      queue: m.corrections
        .map((x) => {
          const rid = spanRecord(x.target);
          const span = text.get(x.target);
          return {
            ...x,
            ...(x.status === "proposed" && (x as { kind?: string }).kind === "field" ? { triage: labelOf((x as { rank?: number }).rank, cutoffsOf(dir)) } : {}),
            span: { key: x.target, text: seen(x.target, span), record: rid, recordTitle: byId.get(rid)?.title ?? null, kind: x.target.startsWith("plate:") ? "caption" : "passage" },
            ...(((x as { cites?: unknown[] }).cites ?? []).length ? { cites: ((x as unknown as { cites: { span: string; quote: string }[] }).cites).map(hide) } : {}),
            holds: x.kind === "name" ? span !== undefined && span.includes(x.proposed_text) : ((x as { cites?: { span: string; quote: string }[] }).cites ?? []).every((ct) => (unsealed(ct.span) ? !!text.get(ct.span)?.includes(ct.quote) : null)),
            citations: ((x as { cites?: { span: string; quote: string }[] }).cites ?? []).map((ct) => ({ ...hide(ct), text: seen(ct.span, text.get(ct.span)), record: spanRecord(ct.span), recordTitle: byId.get(spanRecord(ct.span))?.title ?? null })),
          };
        })
        .sort((a, b) => (a.status === "proposed" ? 0 : 1) - (b.status === "proposed" ? 0 : 1) || ((b as { rank?: number }).rank ?? 0) - ((a as { rank?: number }).rank ?? 0) || a.id.localeCompare(b.id, "en", { numeric: true })),
      collector: museumIntake(dir) === "item",
      triage: { ...cutoffsOf(dir), changes: readTriage(dir).log.length },
      records: m.records.map((r) => ({ ...r, ...noValuesOf(r), ...heldOf(r), ...reshootOf(r, m.corrections), ...(keyed ? { newWords: newWordsOf(r) } : {}), passages: [...(r.passages ?? []), ...(((r as { sealedPassages?: { id: string; text: string }[] }).sealedPassages ?? []).map((p) => ({ ...p, machine_read: true })))], passageCount: (r.passages ?? []).length, files: r.media ?? [], media: (r.media ?? []).filter((p) => keyed || !p.startsWith("private/media/")).map((p) => (p.startsWith("private/media/") ? mediaAddress(p) : "/" + p.replace(/^public\//, "").replace(/^media\/uploads\//, "images/uploads/"))) })),
      entities: m.entities,
      unanchored: m.records.filter((r) => (r.kind === "image" || r.kind === "document") && !anchored.has(r.id)).map((r) => r.id),
      questions: m.questions,
      pairingAttempts: pairing.stats(),
      bothStand: pairsOf(),
      sealedMove: limited || !seesPrivate ? undefined : { canSeal: vaultExists(dir), waiting: toMove(dir, readBothStand(dir) as never, readBothStandGit(dir) as never).map((e) => e.id) },
      bothStandNotes: limited ? { weights: {}, toolsCurrent: true, toolFiles: [], waiting: [] } : bothStandNotes(dir, readBothStand(dir) as unknown as Pair[], m.evidence as never, (id) => { const r = m.records.find((x) => x.id === id); return r ? [r.caption ?? "", ...(r.passages ?? []).map((q) => q.text)].join("\n") : ""; }),
      // A link to a private record says the record exists and what it is joined to: hidden with it, as the evidence and the queue are.
      links: readLinks(dir).filter((l) => ![l.from, l.to, ...((l.cites as { span: string }[] | undefined) ?? []).map((c) => spanRecord(c.span))].some((i) => !!i && away.has(String(i))) && said("link", l)).map((l) => (cleared ? strip(l, ...NEVER) : l)),
      evidence: m.evidence,
      site: { ...site(), exposure: limited ? undefined : exposure(dir), uploads: limited ? undefined : uploadsNeedMoving(dir) },
      // The next ID, less the records shown, would be the private count (the phone count finding): a session that can't open private
      // records is told the prefix only, and neither the claimed inputs nor the retired IDs, which would close the sum.
      ids: seesPrivate
        ? { record: m.sequences?.record ?? null, correction: m.sequences?.correction ?? null, claims: Object.keys(m.sequences?.claims ?? {}).length, tombstones: m.tombstones }
        : { record: m.sequences?.record ? { prefix: m.sequences.record.prefix } : null, correction: m.sequences?.correction ? { prefix: m.sequences.correction.prefix } : null, claims: null, tombstones: [] },
      // A problem that names something withheld from this session is withheld with it (it can quote the words).
      // A problem line can quote a private record, or a link to one (retest finding 3): it is withheld by the same rule as the record, for everyone who can't open it.
      check: ((problems) => ({ ok: !away.size && !limited ? c.ok : problems.length === 0, problems }))(c.problems.filter((p) => !(limited && withheldPairs.some((t) => p.includes(t))) && ![...away, ...hiddenLinks].some((id) => new RegExp(`(^|[^\\w-])${id}([^\\w-]|$)`).test(p)))),
      git: { log: limited ? G.log(dir).map(({ hash, author, date }) => ({ hash, author, date, subject: "A saved change" })) : G.log(dir), dirty: limited ? [] : G.dirty(dir), ...G.sync(dir), repo: s.remote?.repo ?? null, token: !!s.remote?.token, tokenKind: tokenKind(s.remote?.token) },
      modelUrl: opts.modelUrl ?? process.env.MW_MODEL_URL ?? DEFAULT_MODEL_URL,
    };
  }

  /** What visitors see right now: the public slice as last built, against the museum as it stands. */
  /** The items each session has itself photographed (never persisted): the only private ones it may add a back to. */
  const madeHere = new Map<string, Set<string>>();

  function site() {
    const file = join(dir, "public/data/museum.json");
    if (!existsSync(file)) return { built: false };
    const slice = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown[]>;
    return {
      built: true,
      bytes: statSync(file).size,
      at: statSync(file).mtime.toISOString(),
      records: slice.records?.length ?? 0,
      entities: slice.entities?.length ?? 0,
      questions: slice.questions?.length ?? 0,
      evidence: slice.evidence?.length ?? 0,
    };
  }

  /** A plan, previewed or kept. */
  /** The notes gate for the request being answered (set around every desk action): `planned` applies it to whatever the action writes. */
  const gateStore = new AsyncLocalStorage<Gate>();
  function planned(plan0: Plan, preview: boolean, who: string) {
    const g = gateStore.getStore();
    const plan = g ? gated(plan0, g) : plan0;
    // Private Both Stand entries are sealed, not committed: split the plan, commit the public part, then seal.
    const routed = routePairs(dir, plan);
    if (preview) return { preview: true, summary: plan.summary, warning: cantUndo(dir, routed.git), diff: [...diffOf(dir, routed.git), ...describeSealed(routed.sealed)] };
    if (!routed.git.writes.length) { writeSealed(dir, routed.sealed); return { ok: true as const, commit: undefined, summary: plan.summary }; }
    const r = apply(dir, routed.git, who);
    if (r.ok) writeSealed(dir, routed.sealed);
    return r;
  }

  /**
   * The notes S1 gate at the desk (Shuck, 2026-12-21 16:31 PT). A record that is, or would be, on the published site, whose notes mention a
   * hidden record (its title or its words, sealed words included when the desk is unlocked) or a private value, is refused in the ruled
   * words, never naming or quoting what matched. Only the owner at the laptop may publish anyway, and only by asking for it: the record then
   * holds `note_override` for exactly these notes, with the time, and the audit log notes it by record id (no words). Any edit of the notes,
   * or a change of visibility, voids an override and the scan runs again. Phones and the family can't override.
   */
  type Gate = { override: boolean; atLaptop: boolean; who: string; tier: string; key?: Buffer; republish?: boolean; preview?: boolean };
  /**
   * One gated row: refused in the ruled words when its free text overlaps, unless the owner at the laptop asked to publish it anyway (then
   * stamped with `note_override` for exactly this text, and logged). Rows visitors never see (a hidden record, an unreleased entry, an
   * evidence link resting on a hidden record) aren't gated: nothing of them is published.
   */
  function gateRow(kind: Gated, after: Record<string, unknown>, g: Gate): Record<string, unknown> {
    const r = { ...after };
    const o = r.note_override as { notes?: unknown } | undefined;
    if ((kind === "record" && g.republish) || (o && !overridden(kind, r, secretFields(dir)))) delete r.note_override;
    if (kind === "record" && visitorHidden(r)) return r;
    if (kind === "bothstand" && hiddenEntry(r)) return r;
    // An entry resting on a record visitors never see isn't shown to them either: not gated.
    if (kind === "bothstand" && [r.claim_a, r.claim_b].some((c) => { const id = String((c as { span?: unknown } | undefined)?.span ?? "").split("#")[0].replace(/^plate:/, ""); try { return visitorHidden(JSON.parse(readFileSync(join(dir, "src/model/records", `${id}.json`), "utf8"))); } catch { return false; } })) return r;
    if (kind === "evidence" || kind === "link") {
      const shownRec = (id: unknown) => { try { return !visitorHidden(JSON.parse(readFileSync(join(dir, "src/model/records", `${String(id ?? "").split("#")[0]}.json`), "utf8"))); } catch { return false; } };
      if (kind === "link" ? !shownRec(r.from) || !shownRec(r.to) : !shownRec(r.record) || !shownRec((r.claim as { span?: unknown } | undefined)?.span)) return r;
    }
    let idx: ReturnType<typeof museumIndex>;
    try { idx = museumIndex(dir, g.key, kind === "record" || kind === "bothstand" ? String(r.id) : undefined); }
    catch (e) { if (e instanceof Unreadable) throw new DeskError(409, g.atLaptop ? e.message : UNREADABLE); throw e; }
    const words = !wordsCleared(kind, r, idx);
    if (!words && rowCleared(kind, r, idx)) return r;
    const refusal = words ? (kind !== "record" || rowCleared(kind, r, idx) ? wordsRefusal(kind) : WORDS_REFUSAL.replace("This record's title, text or public details mention", "This record's notes, and its title, text or public details, mention")) : kind === "record" ? NOTE_REFUSAL : NOTE_REFUSAL.replace("This note", kind === "question" ? "This question" : kind === "evidence" ? "This evidence note" : "This history note").replace("this record", kind === "question" ? "this question" : kind === "evidence" ? "this evidence link" : "this entry");
    if (!g.override) throw new DeskError(409, refusal, { noteGate: true, ...(g.atLaptop ? { [kind]: String(r.id), overrideLabel: words ? WORDS_OVERRIDE_LABEL : NOTE_OVERRIDE_LABEL } : {}) });
    if (!g.atLaptop) throw new DeskError(403, "Only the owner, at the laptop, can publish a note like this anyway.");
    if (!g.preview && vaultExists(dir)) audit(dir, { who: g.who, tier: g.tier, action: "note-override", item: String(r.id) });
    return { ...r, note_override: { notes: words ? wordsPrint(kind, r, idx.secret) : rowPrint(kind, r), at: new Date().toISOString() } };
  }
  const gateRecord = (after: Record<string, unknown>, g: Gate) => gateRow("record", after, g);
  /** The gate over a plan: every record, question, Both Stand entry and evidence link it writes (an evidence row only if it changed). */
  function gated(plan: Plan, g: Gate): Plan {
    return {
      ...plan,
      writes: plan.writes.map((w) => {
        if (w.delete || w.after === undefined) return w;
        const kind: Gated | undefined = /^src\/model\/records\/[^/]+\.json$/.test(w.path) ? "record" : /^src\/model\/questions\/[^/]+\.json$/.test(w.path) ? "question" : /^src\/model\/both-stand\/[^/]+\.json$/.test(w.path) ? "bothstand" : /^src\/model\/entities\/[^/]+\.json$/.test(w.path) ? "entity" : w.path === "src/model/museum.json" ? "museum" : undefined;
        // An entity whose words don't change (a record it is anchored to goes, say) isn't stopped for them here: the site and a push are.
        if (kind === "entity" || kind === "museum") { try { const was = JSON.parse(readFileSync(join(dir, w.path), "utf8")), now = JSON.parse(w.after); if (JSON.stringify([was.note_override, publicWords(kind, was)]) === JSON.stringify([now.note_override, publicWords(kind, now)])) return w; } catch { /* a new one */ } }
        if (kind) return { ...w, after: body(gateRow(kind, JSON.parse(w.after), g)) };
        if (w.path === "src/model/evidence.json" || w.path === "src/model/links.json") {
          const before = new Map(((): Record<string, unknown>[] => { try { return JSON.parse(readFileSync(join(dir, w.path), "utf8")); } catch { return []; } })().map((e) => [String(e.id), JSON.stringify(e)]));
          const rows = JSON.parse(w.after) as Record<string, unknown>[];
          return { ...w, after: body(rows.map((e) => (before.get(String(e.id)) === JSON.stringify(e) ? e : gateRow(w.path.endsWith("links.json") ? "link" : "evidence", e, g)))) };
        }
        return w;
      }),
    };
  }

  /** OCR an older version left in item records in the clear is sealed out of them (no key needed), committed, and noted in the audit log: no values. */
  function sealOldOcr() {
    if (!isMuseum(dir) || !vaultExists(dir)) return;
    try {
      const tidy = !G.dirty(dir).length; // never sweep someone's uncommitted work into this commit
      const changed = migrateOcr(dir);
      if (!changed.length) return;
      audit(dir, { who: "box", tier: "owner", action: "ocr-migrated", field: `${changed.length} record${changed.length === 1 ? "" : "s"}` });
      if (!tidy) return;
      const r = settle(dir, `Seal OCR text out of ${changed.length} item record${changed.length === 1 ? "" : "s"}`, "box");
      if (!r.ok && !opts.quiet) console.error(`Sealing OCR: ${r.refusal}`);
    } catch (e) {
      if (!opts.quiet) console.error(`Sealing OCR: ${(e as Error).message}`);
    }
  }

  /** Whenever the vault key is in hand: give an older vault its media keys, and seal any photograph an older version left in the clear. */
  function afterUnlock(key: Buffer | undefined) {
    if (!key || !isMuseum(dir)) return;
    sealOldOcr();
    try {
      ensureMediaKeys(dir, key);
      migrateMedia(dir, key);
    } catch (e) {
      if (!opts.quiet) console.error(`Sealing photographs: ${(e as Error).message}`);
    }
  }
  /** Said to the owner at sign-in when the key file in place isn't the museum's, or their passcode doesn't open it. */
  function keyWarning(key: Buffer | undefined): string | undefined {
    if (!isMuseum(dir) || !vaultExists(dir)) return undefined;
    let is: ReturnType<typeof keyInPlace>;
    try { is = keyInPlace(dir); } catch { return "The key file here (private/vault.json) can't be read, so nothing private can be opened or added. Restore that file from a backup."; }
    if (is === "other" || (key && is === "unknown")) return OTHER_KEY;
    return key ? undefined : "Your passcode doesn't open the key file here (private/vault.json), so nothing private can be opened. If that file was changed or replaced, put this museum's own back, or restore from a backup.";
  }
  /** A collection's photographs are sealed from the first one, so its vault is made when the owner first signs in with a passcode; the recovery code is shown once. */
  function vaultForCollection(token: string, passcode: string): string | undefined {
    if (!isMuseum(dir) || museumIntake(dir) !== "item" || vaultExists(dir) || desk.tier(token) !== "owner") return undefined;
    if (sealedHere(dir)) return undefined; // its key file is lost: a new key would only hide that
    const made = createVault(dir, passcode);
    desk.setKey(token, made.key);
    audit(dir, { who: desk.who(token) ?? "owner", tier: "owner", action: "vault-created" });
    return made.recovery;
  }

  /** A new museum in the folder: generated, checked, committed. The collector pack is a choice, not a hand-edit of museum.json. */
  function makeMuseum(name: string, title: string | undefined, repo: string | undefined, collector: boolean, who: string) {
    const log = new RunLog(true);
    try {
      init(name, { repo: repo && /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : undefined, title, dir, install: false, git: false }, log);
    } catch (e) {
      throw new DeskError(422, (e as Error).message);
    }
    if (collector) {
      const f = join(dir, "src/model/museum.json");
      writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), ...COLLECTOR_SETTINGS }, null, 2) + "\n");
    }
    museumScript(dir, "scripts/build-public.ts");
    G.initRepo(dir, who, `Generate the museum (mw init ${name})`);
    if (repo && /^[\w.-]+\/[\w.-]+$/.test(repo)) {
      G.setRemote(dir, repo);
      desk.write({ ...desk.read(), remote: { repo } });
    }
    return { log: log.lines };
  }

  /** Is a suggestion model answering? Asked at most every thirty seconds, so the screens never wait on it. */
  let modelSeen: { at: number; r: Awaited<ReturnType<typeof reach>> } | undefined;
  async function modelNow() {
    if (!modelSeen || Date.now() - modelSeen.at > 30_000) modelSeen = { at: Date.now(), r: await reach(opts.modelUrl ?? process.env.MW_MODEL_URL ?? DEFAULT_MODEL) };
    return modelSeen.r;
  }

  /** What the status screen shows. The folder and log paths are for this computer only. */
  async function appStatus(req: IncomingMessage) {
    const a = opts.app;
    if (!a) return { ok: true, app: false };
    const here = fromThisComputer(req);
    const model = await modelNow();
    return {
      ok: true,
      app: true,
      running: true,
      version: a.version,
      build: a.build,
      name: a.boxName,
      phone: a.phone(),
      phoneProblem: a.phoneProblem?.(),
      port: a.port(),
      addresses: a.phone() ? a.addresses() : [],
      update: a.update(),
      ocr: a.ocr(),
      git: a.git(),
      model: "model" in model ? model.model : null,
      warnings: a.warnings(),
      sync: a.move?.sync() ?? null,
      move: a.move ? { ...a.move.status(), blocked: a.move.blocked(), ...(here ? { suggest: a.move.suggest() } : {}), ...(here ? {} : { from: undefined, to: undefined, oldFolder: undefined }) } : null,
      startAtLogin: here ? a.startAtLogin() : undefined,
      dataDir: here ? a.dataDir : undefined,
      logFile: here ? a.logFile : undefined,
      sleep: "While this computer sleeps or is closed, phones cannot reach the archive. Keep it awake and plugged in while you are photographing.",
    };
  }

  /** The packaged app's own acts: only the owner at the desk, never a paired phone. Each is on the audit log, with no value. */
  async function appRoutes(req: IncomingMessage, res: ServerResponse, path: string, method: string, token: string, who: string, tier: string) {
    const a = opts.app;
    if (!a) throw new DeskError(404, "This desk isn't running in the packaged app.");
    if (!atLaptop(req, token, tier)) throw new DeskError(403, "That is done at the desk on the laptop, by the owner.");
    const note = (action: string) => {
      if (vaultExists(dir)) audit(dir, { who, tier, action });
    };
    if (method !== "POST") throw new DeskError(405, "Not a thing the desk does.");
    const b = await readJson(req);
    if (path === "app-stop") {
      note("app-stop");
      send(res, 200, { ok: true, summary: "The server is stopping. Everything is saved; start it again from the app." });
      setTimeout(() => a.stop(), 200);
      return;
    }
    if (path === "app-backup") {
      const k = desk.key(token);
      if (!k) throw new DeskError(423, "Sign in with the owner passcode to make a backup.");
      try {
        mkdirSync(a.backupsDir, { recursive: true });
      } catch (e) {
        throw new DeskError(500, backupFailure(e).message);
      }
      const stamp = new Date().toISOString().slice(0, 19).replace(/[-:T]/g, "");
      const base = join(a.backupsDir, `${readMuseum(dir).museum?.slug ?? "collection"}-${stamp}`);
      let file = `${base}.mwbackup`;
      for (let n = 2; existsSync(file); n++) file = `${base}-${n}.mwbackup`; // never over an earlier backup
      await runBackup(k, file);
      note("backup"); // only once the file is whole: the last-backup date moves on success alone
      const anchor = vaultExists(dir) ? recordAnchor(dir, k) : undefined;
      return send(res, 200, { ok: true, summary: `Backup saved: ${file}`, file, ...(anchor ? { anchor } : {}) });
    }
    if (path === "app-phone") {
      const on = b.on === true;
      if (on && !desk.isOwnerPasscode(str(b.passcode, "your passcode"))) throw new DeskError(403, "That isn't the owner passcode.");
      if (on === a.phone()) return send(res, 200, { ok: true, phone: on });
      note(on ? "phone-access-on" : "phone-access-off");
      // The listener is rebuilt (loopback only, or the network with a secure address); every pairing window goes with the old one and everyone signs in again.
      send(res, 200, { ok: true, phone: on, summary: on ? "Phone access is on. This page will reload on the secure address." : "Phone access is off. The archive is on this computer only." });
      setTimeout(() => void a.setPhone(on), 200);
      return;
    }
    if (path === "app-move-check" || path === "app-move" || path === "app-move-delete") {
      const m = a.move;
      if (!m) throw new DeskError(404, "Moving the collection isn't available here.");
      if (m.blocked()) throw new DeskError(409, m.blocked()!);
      if (path === "app-move-delete") {
        if (!desk.isOwnerPasscode(str(b.passcode, "your passcode"))) throw new DeskError(403, "That isn't the owner passcode.");
        const r = m.deleteOld();
        if (!r.ok) throw new DeskError(409, r.why);
        note("old-collection-deleted");
        return send(res, 200, { ok: true, summary: "The old folder is deleted. Your collection runs from its new place." });
      }
      const dest = str(b.dest, "the folder to move to");
      const verdict = m.check(dest);
      if (!verdict.ok) throw new DeskError(422, verdict.why);
      if (path === "app-move-check") return send(res, 200, { ok: true, summary: "That folder will do." });
      if (!desk.isOwnerPasscode(str(b.passcode, "your passcode"))) throw new DeskError(403, "That isn't the owner passcode.");
      // MW-OVS-003: the work in hand finishes in the old folder, so a move waits for it (and an intake waits for a move, below).
      if (ingesting) throw new DeskError(409, "Photographs are being taken in. Wait for that to finish, then move the collection.");
      if (faceJob?.state === "working") throw new DeskError(409, "The people scan is still working. Wait for it to finish, then move the collection.");
      const started = m.start(dest, desk.key(token));
      if (!started.ok) throw new DeskError(422, started.why);
      note("move-collection-started");
      return send(res, 200, { ok: true, summary: "Moving your collection. This takes a minute. The desk will come back by itself; you will sign in again." });
    }
    if (path === "app-login-item") {
      a.setStartAtLogin(b.on === true);
      note(b.on === true ? "start-at-login-on" : "start-at-login-off");
      return send(res, 200, { ok: true, startAtLogin: a.startAtLogin() });
    }
    throw new DeskError(404, "No such thing here.");
  }

  /** Who may reach what. The operator runs the archive but never the register; the family reads; the appraiser's way in is off. */
  function allowed(tier: string, method: string, path: string): boolean {
    if (path === "logout" || path === "session" || path === "lock") return true;
    if (tier === "owner") return true;
    if (tier === "appraiser") return method === "GET" && path === "state"; // no new one signs in; one signed in before an update sees nothing
    if (tier === "family") return method === "GET" && ["state", "media", "register", "locations", "vault"].includes(path);
    return !/^(vault|register|location|insurance|tier|audit|backup|pair-open|pair-close|device|app-|faces|both-stand-release|both-stand-seal-move|both-stand-migrate|tools-update|uploads-move|both-stand-agenda)/.test(path);
  }


  /** Faces in the photographs: grouped, never identified. Owner only, and only with the vault key; everything it holds is sealed. */
  let ingesting = false;
  const plainHashes = new Map<string, { sig: string; hash: string }>();
  const plainHash = (rel: string): string | undefined => {
    try {
      const st = statSync(join(dir, rel));
      const sig = `${st.size}:${st.mtimeMs}`;
      const have = plainHashes.get(rel);
      if (have?.sig === sig) return have.hash;
      const hash = bytesHash(readFileSync(join(dir, rel)));
      plainHashes.set(rel, { sig, hash });
      return hash;
    } catch {
      return undefined;
    }
  };
  let faceJob: (ScanProgress & { state: "working" | "done" | "failed" | "stopped"; message?: string }) | null = null;
  function faceRoutes(req: IncomingMessage, res: ServerResponse, path: string, method: string, token: string, who: string, tier: string): Promise<void> | undefined {
    if (!path.startsWith("faces")) return undefined;
    return (async () => {
      needMuseum();
      if (!atLaptop(req, token, tier)) throw new DeskError(403, "People in photographs are the owner's, at the desk.");
      const k = desk.key(token);
      if (!k) throw new DeskError(423, vaultExists(dir) ? "Sign in with the owner passcode to see the people in your photographs." : "Turn on the private register first: faces are kept sealed in it.");
      const logged = (action: string) => audit(dir, { who, tier, action });
      const b = method === "POST" ? ((await readJson(req)) as Record<string, unknown>) : {};
      const keys = () => (Array.isArray(b.keys) ? b.keys.map(String) : []);
      const save = (st: F.FaceState) => F.writeState(dir, st);
      const all = () => F.allFaces(dir, k);
      const fstate = () => F.readState(dir, k);
      if (path === "faces" && method === "GET") return send(res, 200, { ok: true, ...facesView() });
      if (path === "faces-scan" && method === "POST") {
        const engine = faceEngine();
        if (!engine) throw new DeskError(409, "This computer has no face reader yet, so no photograph can be looked at. Nothing else is affected.");
        if (faceJob?.state === "working") return send(res, 200, { ok: true, summary: "Already looking." });
        faceJob = { state: "working", done: 0, total: 0, faces: 0, failed: 0 };
        logged("faces-scan");
        void scanPhotographs(dir, () => desk.peekKey(token), engine, (p) => void (faceJob = { ...p, state: "working" }))
          .then((p) => void (faceJob = p.halted ? { ...p, state: "failed", message: p.halted } : { ...p, state: p.stopped ? "stopped" : "done" }))
          .catch((e) => void (faceJob = { state: "failed", done: 0, total: 0, faces: 0, failed: 0, message: `The scan stopped on an unexpected problem: ${(e as Error).message}`, summary: `The scan stopped on an unexpected problem: ${(e as Error).message}` }));
        return send(res, 200, { ok: true, summary: "Looking at your photographs. Nothing leaves this computer." });
      }
      if (path === "faces-diagnose" && method === "GET") {
        return send(res, 200, { ok: true, report: diagnosticReport(dir, ((a) => ({ version: a ? `${a.version} (build ${a.build})` : "run from a terminal", packaged: !!a, synced: a?.move?.sync(), vaultKey: true }))(opts.app)) });
      }
      if (path === "faces-selftest" && method === "POST") {
        const engine = faceEngine();
        if (!engine) throw new DeskError(409, "This computer has no face reader, so there is nothing to test.");
        const probes: ProbeResult[] = await selfTest(engine);
        return send(res, 200, { ok: true, probes, summary: probes.every((x) => x.ok) ? `The face reader started and opened both test pictures (${probes.map((x) => `${x.name.split(" ")[0]} ${x.ms} ms`).join(", ")}).` : `The face reader has a problem: ${probes.filter((x) => !x.ok).map((x) => `${x.name}: ${x.reason}`).join("; ")}` });
      }
      try {
        if (path === "faces-name" && method === "POST") {
          const r = F.name(fstate(), all(), keys(), { person: typeof b.person === "string" ? b.person : undefined, name: typeof b.name === "string" ? b.name : undefined });
          save(r.state);
          logged("faces-named");
          return send(res, 200, { ok: true, summary: `${keys().length} face${keys().length === 1 ? "" : "s"} now ${r.person.name}.` });
        }
        if (path === "faces-answer" && method === "POST") {
          save(F.answer(fstate(), all(), keys(), str(b.person, "the person"), b.yes === true));
          logged(b.yes === true ? "faces-confirmed" : "faces-dismissed");
          return send(res, 200, { ok: true, summary: b.yes === true ? "Kept." : "Noted: it isn't them." });
        }
        if (path === "faces-separate" && method === "POST") {
          save(F.separate(fstate(), all(), keys()));
          logged("faces-separated");
          return send(res, 200, { ok: true, summary: "Separated, and they will not be grouped together again." });
        }
        if (path === "faces-merge" && method === "POST") {
          save(F.merge(fstate(), str(b.keep, "the person to keep"), str(b.gone, "the person to fold in")));
          logged("faces-merged");
          return send(res, 200, { ok: true, summary: "Merged." });
        }
        if (path === "faces-rename" && method === "POST") {
          save(F.rename(fstate(), str(b.id, "the person"), str(b.name, "a name")));
          logged("faces-renamed");
          return send(res, 200, { ok: true, summary: "Renamed." });
        }
        if (path === "faces-forget" && method === "POST") {
          save(F.forget(dir, fstate(), str(b.id, "the person"), b.embeddings === true));
          logged(b.embeddings === true ? "faces-forgotten-with-data" : "faces-forgotten");
          return send(res, 200, { ok: true, summary: b.embeddings === true ? "Forgotten, and the face data of their photographs is deleted." : "Forgotten. The face data stays until you delete it." });
        }
        if (path === "faces-captions" && method === "GET") return send(res, 200, { ok: true, ...captionView() });
        if (path === "faces-caption-keep" && method === "POST") {
          const view = captionView();
          const s = view.suggestions.find((x) => x.id === str(b.id, "the suggestion"));
          if (!s) throw new DeskError(404, "That suggestion isn't there any more.");
          const st = fstate();
          const ref = FCAP.newReadingRef();
          const pair = FCAP.newPairId();
          const plan = planSealedReading(dir, { id: pair, record: s.record, quote: s.quote, ref }, who);
          if (b.preview === true) return send(res, 200, { ok: true, ...(planned(plan, true, who) as object) });
          const done = planned(plan, false, who) as { ok?: boolean };
          const caps = ensureCaps(st);
          save({ ...st, captions: { ...caps, readings: [...caps.readings, { id: s.id, ref, at: new Date().toISOString(), record: s.record, quote: s.quote, person: s.person, text: s.reading, pair }] } });
          logged("faces-caption-kept");
          return send(res, 200, { ok: true, summary: "Kept beside the caption, sealed. The caption itself is unchanged and nothing is public.", ...(done as object) });
        }
        if (path === "faces-caption-migrate" && method === "POST") {
          const st = fstate();
          const caps = ensureCaps(st);
          const old = caps.readings.filter((r) => r.pair === r.id);
          if (!old.length) throw new DeskError(409, "Nothing is waiting to be re-filed.");
          const renamed = old.map((r) => ({ r, pair: FCAP.newPairId(), ref: FCAP.newReadingRef() }));
          const plan = planRefile(dir, readBothStand(dir) as unknown as Pair[], renamed.map((x) => ({ from: x.r.pair, to: x.pair, ref: x.ref })), who);
          if (b.preview === true) return send(res, 200, { ok: true, ...(planned(plan, true, who) as object) });
          planned(plan, false, who);
          save({ ...st, captions: { ...caps, readings: caps.readings.map((r) => { const n = renamed.find((x) => x.r === r); return n ? { ...r, pair: n.pair, ref: n.ref } : r; }) } });
          logged("faces-caption-refiled");
          return send(res, 200, { ok: true, summary: `${old.length} sealed reading${old.length === 1 ? "" : "s"} filed under new random names. Earlier commits in the museum's history still hold the old names.` });
        }
        if (path === "faces-caption-dismiss" && method === "POST") {
          const s = captionView().suggestions.find((x) => x.id === str(b.id, "the suggestion"));
          if (!s) throw new DeskError(404, "That suggestion isn't there any more.");
          const st = fstate();
          const caps = ensureCaps(st);
          save({ ...st, captions: { ...caps, dismissals: [...caps.dismissals, { id: s.id, at: new Date().toISOString(), record: s.record, hash: s.hash, phrase: s.phrase, person: s.person }] } });
          logged("faces-caption-dismissed");
          return send(res, 200, { ok: true, summary: "Dismissed. It won't be suggested again for this photograph." });
        }
        if (path === "faces-caption-undo" && method === "POST") {
          const st = fstate();
          const caps = ensureCaps(st);
          const id = str(b.id, "the dismissal");
          if (!caps.dismissals.some((d) => d.id === id)) throw new DeskError(404, "That dismissal isn't there.");
          save({ ...st, captions: { ...caps, dismissals: caps.dismissals.filter((d) => d.id !== id) } });
          logged("faces-caption-undone");
          return send(res, 200, { ok: true, summary: "Brought back." });
        }
        if (path === "faces-caption-restore" && method === "POST") {
          const st = fstate();
          const caps = ensureCaps(st);
          const key = FCAP.pairKey(str(b.phrase, "the phrase"), str(b.person, "the person"));
          if (!FCAP.stopped(caps).some((x) => FCAP.pairKey(x.phrase, x.person) === key)) throw new DeskError(404, "That pairing isn't stopped.");
          save({ ...st, captions: { ...caps, restored: [...caps.restored, key] } });
          logged("faces-caption-restored");
          return send(res, 200, { ok: true, summary: "Suggested again." });
        }
        if (path === "faces-count" && method === "GET") {
          const st = fstate();
          const person = new URL(req.url ?? "", "http://x").searchParams.get("person") ?? st.counting?.person ?? "";
          const people = st.people.map((p) => ({ id: p.id, name: p.name }));
          if (!st.counting || st.counting.person !== person) return send(res, 200, { ok: true, people, sheet: null });
          const where = photoMap();
          const live = all().filter((f) => where.has(f.hash));
          const sh = FC.sheet(st, st.counting, live, F.group(live, st));
          const show = (h: string) => where.get(h) ?? { record: null, media: null };
          return send(res, 200, { ok: true, people, started: st.counting.started, sheet: {
            person: sh.person,
            grouped: sh.grouped.map((g, n) => ({ n: n + 1, hash: g.hash, box: g.face.box, ...show(g.hash), notThem: g.notThem })),
            others: sh.others.map((o, n) => ({ n: n + 1, hash: o.hash, boxes: o.faces.map((f) => f.box), ...show(o.hash), missed: o.missed })),
            clusters: sh.clusters.map((c) => ({ key: c.key, photographs: c.photographs.map((h) => ({ hash: h, ...show(h), box: c.faces.find((f) => f.hash === h)!.box })), same: c.same })),
          }, footer: FC.footer(st.counting, { build: opts.app ? `${opts.app.version} (build ${opts.app.build})` : "development", cutoff: st.threshold, looked: F.scannedHashes(dir).length, date: new Date().toISOString().slice(0, 10) }) });
        }
        if (path === "faces-count-footer" && method === "GET") {
          const st = fstate();
          if (!st.counting) throw new DeskError(409, "Start a counting sheet first.");
          const named = new URL(req.url ?? "", "http://x").searchParams.get("name") === "1";
          const f = FC.footer(st.counting, { build: opts.app ? `${opts.app.version} (build ${opts.app.build})` : "development", cutoff: st.threshold, looked: F.scannedHashes(dir).length, date: new Date().toISOString().slice(0, 10), name: named ? st.people.find((p) => p.id === st.counting!.person)?.name : undefined });
          logged("faces-counts-copied");
          return send(res, 200, { ok: true, footer: f, text: FC.text(f) });
        }
        if (path === "faces-count-start" && method === "POST") {
          const st = fstate();
          const where = photoMap();
          const live = all().filter((f) => where.has(f.hash));
          try {
            save({ ...st, counting: FC.begin(st, F.group(live, st), str(b.person, "the person")) });
          } catch (e) {
            throw new DeskError(404, (e as Error).message);
          }
          logged("faces-count-started");
          return send(res, 200, { ok: true, summary: "Counting started. Taps here only count; nothing moves." });
        }
        if (path === "faces-count-mark" && method === "POST") {
          const st = fstate();
          if (!st.counting) throw new DeskError(409, "Start a counting sheet first.");
          try {
            save({ ...st, counting: FC.mark(st.counting, str(b.hash, "the photograph"), b.kind === "missed" ? "missed" : "notThem", b.on !== false) });
          } catch (e) {
            throw new DeskError(422, (e as Error).message);
          }
          return send(res, 200, { ok: true });
        }
        if (path === "faces-count-cluster" && method === "POST") {
          const st = fstate();
          if (!st.counting) throw new DeskError(409, "Start a counting sheet first.");
          save({ ...st, counting: FC.markCluster(st.counting, str(b.key, "the cluster"), b.same === true ? true : b.same === false ? false : null) });
          return send(res, 200, { ok: true });
        }
        if (path === "faces-count-clear" && method === "POST") {
          const { counting: _c, ...rest } = fstate();
          save(rest as F.FaceState);
          logged("faces-count-cleared");
          return send(res, 200, { ok: true, summary: "The counting sheet is cleared." });
        }
        if (path === "faces-revert" && method === "POST") {
          save(F.revertThreshold(fstate()));
          logged("faces-cutoff-reverted");
          return send(res, 200, { ok: true, summary: "The cutoff is back where it was." });
        }
      } catch (e) {
        if (e instanceof VaultError) throw new DeskError(422, e.message);
        throw e;
      }
      throw new DeskError(404, "No such action.");

      /** Where each scanned photograph is, by hash: its record and a link to show it. */
      function photoMap() {
        const where = new Map<string, { record: string; media: string }>();
        const records = readMuseum(dir).records; // read once: this ran again for every picture, which made a large collection take over half a minute
        const byMedia = new Map<string, (typeof records)[number]>();
        for (const r of records) for (const m of r.media ?? []) if (!byMedia.has(m)) byMedia.set(m, r);
        for (const r of records) {
          const hs = ((r as { source?: { bytes_hashes?: string[] } }).source?.bytes_hashes ?? []).map((h) => h.replace(/^sha256:/, ""));
          (r.media ?? []).forEach((m, i) => hs[i] && m.startsWith("private/media/") && where.set(hs[i], { record: r.id, media: mediaAddress(m) }));
        }
        // Plain pictures (a pulled page's images) are found by the hash of their file, remembered until the file changes.
        const plain = candidates(dir).list.filter((c) => !c.sealed);
        for (const c of plain) {
          const rec = byMedia.get(c.show ?? c.rel);
          const h = plainHash(c.rel);
          if (h && rec && !where.has(h)) where.set(h, { record: rec.id, media: mediaAddress(c.show ?? c.rel) });
        }
        return where;
      }
      /** The caption state, with its random secret made (and saved) the first time it is needed. */
      function ensureCaps(st: F.FaceState): FCAP.CaptionState {
        if (st.captions?.salt) return st.captions;
        const made = { ...FCAP.emptyCaptions(), ...(st.captions ?? {}) } as FCAP.CaptionState;
        if (!made.salt) made.salt = FCAP.emptyCaptions().salt;
        save({ ...st, captions: made });
        return made;
      }
      /** Suggestions for captions from named faces; everything here is for the owner at the desk and nothing is stored in the clear. */
      function captionView() {
        const st = fstate();
        const caps = ensureCaps(st);
        const where = photoMap();
        const rs = readMuseum(dir).records;
        const byHash = new Map<string, FCAP.OnPhoto[]>();
        for (const f of all()) if (where.has(f.hash)) byHash.set(f.hash, [...(byHash.get(f.hash) ?? []), { key: f.key, box: f.box, ...(st.people.some((p) => p.id === st.assigned[f.key]) ? { person: st.assigned[f.key] } : {}) }]);
        const photos: FCAP.Photo[] = [...byHash].map(([hash, faces]) => ({ hash, record: where.get(hash)!.record, caption: rs.find((r) => r.id === where.get(hash)!.record)?.caption ?? "", faces }));
        const nameOf = (id: string) => st.people.find((p) => p.id === id)?.name;
        const { suggestions, asks } = FCAP.suggest(photos, nameOf, caps);
        return {
          suggestions: suggestions.map((s) => ({ ...s, name: nameOf(s.person) ?? "", media: where.get(s.hash)?.media ?? null })),
          asks: asks.map((a) => ({ ...a, media: where.get(a.hash)?.media ?? null })),
          dismissed: caps.dismissals.map((d) => ({ id: d.id, record: d.record, phrase: d.phrase, name: nameOf(d.person) ?? "" })),
          stopped: FCAP.stopped(caps).map((s) => ({ ...s, name: nameOf(s.person) ?? "" })),
          kept: caps.readings.map((r) => ({ id: r.id, record: r.record, text: r.text, pair: r.pair })),
          // Entries the first build filed under names anyone could recompute: listed, and re-filed only when the owner confirms.
          migrate: caps.readings.filter((r) => r.pair === r.id).map((r) => ({ record: r.record, pair: r.pair })),
          phrases: [...FCAP.PHRASES],
        };
      }
      function facesView() {
        const st = fstate();
        const fs = all();
        // A photograph's hash is in its item's record, in the order of its media: that is how a face finds its photograph without opening any.
        const where = photoMap();
        const view = (f: F.Located) => ({ key: f.key, box: f.box, ...(where.get(f.hash) ?? { record: null, media: null }) });
        const live = fs.filter((f) => where.has(f.hash));
        const groups = F.group(live, st);
        return {
          engine: faceEngine()?.name ?? null,
          threshold: st.threshold,
          bounds: F.BOUNDS.threshold,
          cutoffChanges: st.log,
          scanned: F.scannedHashes(dir).length,
          job: faceJob ? { ...faceJob, idleMs: faceJob.at ? Math.max(0, Date.now() - faceJob.at) : 0 } : null,
          people: st.people.map((p) => {
            const mine = (groups.find((g) => g.person === p.id)?.faces ?? []).filter((f) => st.assigned[f.key] === p.id);
            return { ...p, faces: mine.map(view), photographs: new Set(mine.map((f) => f.hash)).size };
          }),
          proposals: F.proposals(live, st).map((p) => ({ ...p, faces: p.faces.map(view) })),
        };
      }
    })();
  }

  /** The vault and the register: opened with the key this session holds, every act on the audit log. */
  function registerRoutes(req: IncomingMessage, res: ServerResponse, path: string, method: string, token: string, who: string, tier: string): Promise<void> | undefined {
    const route = ["vault", "vault-init", "tier-set", "register-private-share", "register", "register-set", "register-add", "register-release", "locations", "location-save", "audit", "audit-check", "audit-anchor-now", "backup", "backup-progress", "lock", "insurance.pdf", "passcode-change", "vault-rotate", "pair-open", "pair-close", "devices", "device-revoke", "session-key"];
    if (!route.includes(path)) return undefined;
    return (async () => {
      needMuseum();
      const q = new URL(req.url ?? "", "http://x").searchParams;
      const keyed = () => {
        const k = desk.key(token);
        if (vaultExists(dir)) { let other = false; try { other = keyInPlace(dir) === "other"; } catch { /* a damaged one is told of below */ } if (other) throw new DeskError(409, OTHER_KEY); }
        if (!k) throw new DeskError(423, vaultExists(dir) ? "The register is locked for this sign-in. Sign in with the owner passcode." : "There is no vault yet: turn on the private register first.");
        return k;
      };
      const logged = (action: string, item?: string, field?: string) => audit(dir, { who, tier, action, item, field });
      if (desk.deviceOf(token) && ["pair-open", "tier-set", "register-private-share", "device-revoke", "vault-rotate", "passcode-change"].includes(path)) throw new DeskError(403, "That is done at the desk with your passcode, not from a phone.");
      // Private details open only at the desk on the laptop (Shuck, 2026-12-19). A paired phone, or the owner's passcode from any other device, is told they exist and nothing more.
      const offLaptop = tier === "owner" && !atLaptop(req, token, tier);
      if (offLaptop && ["register-set", "register-add", "register-release", "locations", "location-save", "insurance.pdf", "backup", "backup-progress", "audit", "audit-anchor-now", "audit-check"].includes(path)) throw new DeskError(403, "Private details open only at the desk on the laptop. From anywhere else you are told they exist, nothing more.");
      if (offLaptop && path === "register" && method === "GET") return send(res, 200, { ok: true, stub: true, register: { id: q.get("id") ?? "", fields: {} }, locations: [], note: "Private details open only at the desk on the laptop." });
      // A direct id is no way round the owner's choice: a private record's register is as missing to a session that may not open it as an id that was never made.
      if (path === "register" && method === "GET" && hiddenFrom(req, token, tier, q.get("id") ?? "")) throw new DeskError(404, `No item ${q.get("id") ?? ""}.`);
      if (path === "vault" && method === "GET")
        return send(res, 200, { present: vaultExists(dir), unlocked: !!desk.key(token), tier, tiers: { family: desk.read().tiers?.family ? "set" : "unset", appraiser: desk.read().tiers?.appraiser || olderWayIn(dir) ? "set" : "unset", operator: desk.read().tiers?.operator ? "set" : "unset" }, bind: bindNote });
      if (path === "lock" && method === "POST") {
        pairing.stopFor(token);
        desk.signOut(token);
        setCookie(res, "", 0);
        return send(res, 200, { ok: true });
      }
      if (path === "register" && method === "GET") {
        const id = q.get("id") ?? "";
        const out = regGet(dir, keyed(), id, tier);
        logged("read-register", id);
        return send(res, 200, { ok: true, register: out, locations: tier === "owner" || tier === "family" ? locationsView(dir, keyed(), mayOpenPrivate(req, token, tier) ? new Set() : privateIds()).locations.map(({ id: i, name, detail }) => ({ id: i, name, detail })) : [] });
      }
      if (path === "locations" && method === "GET") {
        logged("read-locations");
        return send(res, 200, { ok: true, ...locationsView(dir, keyed(), mayOpenPrivate(req, token, tier) ? new Set() : privateIds()) });
      }
      if (path === "insurance.pdf" && method === "GET") {
        if (tier !== "owner") throw new DeskError(403, "Only the owner opens the insurance report.");
        // `items`: a report to hand to someone, of the items the owner picked and nothing private (S1 stopgap). Each is noted. Without it, the owner's own.
        const picked = q.has("items") ? [...new Set((q.get("items") ?? "").split(",").filter(Boolean))] : undefined;
        if (picked && !picked.length) throw new DeskError(400, "Pick at least one item.");
        const bytes = insuranceReport(dir, keyed(), who, new Date(), picked);
        if (picked) for (const id of picked) logged("report-shared", id);
        else logged("insurance-report");
        res.writeHead(200, { "content-type": "application/pdf", "content-disposition": 'attachment; filename="' + (picked ? "items-report.pdf" : "insurance-report.pdf") + '"', "cache-control": "no-store", ...SECURITY_HEADERS });
        return void res.end(bytes);
      }
      if (path === "session-key" && method === "POST") {
        const dev = desk.deviceOf(token);
        if (!dev) throw new DeskError(400, "Only a paired phone hands over a key.");
        const b = await readJson(req);
        const k = Buffer.from(String(b.key ?? ""), "base64");
        if (!vaultExists(dir) || !keyOpensVault(dir, k)) {
          logged("device-key-refused", dev);
          throw new DeskError(409, "This phone's saved key is out of date, so it can't open the private details. Sign in with your passcode, and pair the phone again.");
        }
        desk.setKey(token, k);
        afterUnlock(k);
        logged("device-unlocked", dev);
        return send(res, 200, { ok: true });
      }
      if (path === "devices" && method === "GET") {
        if (tier !== "owner") throw new DeskError(403, "Only the owner manages phones.");
        return send(res, 200, { ok: true, devices: desk.read().devices ?? [], pairing: pairing.isOpen, secure: !!opts.tls });
      }
      if (path === "audit" && method === "GET") return send(res, 200, { ok: true, ...readAudit(dir), ...(vaultExists(dir) ? { anchor: auditAnchor(dir, desk.key(token)), anchors: recentAnchors(dir) } : {}) });
      if (path === "backup-progress" && method === "GET") {
        if (tier !== "owner") throw new DeskError(403, "Only the owner makes backups.");
        return send(res, 200, { ok: true, working: !!backupJob, done: backupJob?.done ?? 0, total: backupJob?.total ?? 0 });
      }
      if (path === "backup" && method === "GET") {
        const k = keyed();
        // Sealed into a private temporary folder first, a piece at a time, so the box keeps answering and a failure sends no partial file.
        let held: string;
        try {
          held = mkdtempSync(join(tmpdir(), "mw-backup-"));
        } catch (e) {
          throw new DeskError(500, backupFailure(e).message);
        }
        const file = join(held, "backup.mwbackup");
        const clean = () => rmSync(held, { recursive: true, force: true });
        try {
          await runBackup(k, file);
        } catch (e) {
          clean();
          throw e;
        }
        // The backup date gap (designers' V2 of #113, 2026-12-21): the last-backup date moves only when the whole file has gone out. A download
        // abandoned partway (the page closed, the connection dropped) is noted as abandoned, and the date stays where it was.
        logged("backup-sealed"); // the file is made; the date waits for "backup", below
        const anchor = recordAnchor(dir, desk.key(token)); // taken after this backup's own line, so it covers it
        const size = statSync(file).size;
        res.writeHead(200, { "x-mw-audit-anchor": anchor, "content-type": "application/octet-stream", "content-length": String(size), "content-disposition": `attachment; filename="${readMuseum(dir).museum?.slug ?? "museum"}-private.mwbackup"`, "cache-control": "no-store" });
        const rs = createReadStream(file);
        let sent = 0;
        // Nobody is waiting on these two lines: a log that can't be written leaves the date where it was, and must not take the box down.
        const noted = (action: string) => { try { logged(action); } catch (e) { console.error(`The backup's end couldn't be noted: ${(e as Error).message}`); } };
        rs.on("data", (c) => (sent += c.length));
        rs.on("error", () => res.destroy());
        rs.on("close", clean);
        res.on("finish", () => { if (sent === size) noted("backup"); });
        res.on("close", () => { if (!res.writableFinished) noted("backup-abandoned"); rs.destroy(); });
        return void rs.pipe(res);
      }
      if (method !== "POST") throw new DeskError(405, "Not a thing the desk does.");
      const b = await readJson(req);
      if (path.startsWith("register-") && path !== "register-private-share" && hiddenFrom(req, token, tier, String(b.id ?? ""))) throw new DeskError(404, `No item ${String(b.id ?? "")}.`);
      if (path === "audit-anchor-now") {
        if (!atLaptop(req, token, tier)) throw new DeskError(403, "Anchors are the owner's, at the desk.");
        return send(res, 200, { ok: true, anchor: encodeAnchor(auditAnchor(dir, desk.key(token))) });
      }
      if (path === "audit-check") {
        if (!atLaptop(req, token, tier)) throw new DeskError(403, "Checking the audit log is the owner's, at the desk.");
        let anchor;
        try {
          anchor = decodeAnchor(str(b.anchor, "the anchor"));
        } catch (e) {
          if (e instanceof VaultError) throw new DeskError(400, e.message);
          throw e;
        }
        { const v = verifyAnchor(dir, anchor, desk.key(token)); return send(res, 200, { ok: true, agrees: v.ok, why: v.why, count: anchor.count, at: anchor.at }); }
      }
      return exclusive(() => {
        try {
          if (path === "vault-init") {
            if (vaultExists(dir)) throw new DeskError(409, "The private register is already on.");
            const pass = str(b.passcode, "your passcode");
            if (!desk.isOwnerPasscode(pass)) throw new DeskError(403, "That isn't the owner passcode.");
            const made = createVault(dir, pass);
            desk.setKey(token, made.key);
            afterUnlock(made.key);
            logged("vault-created");
            return send(res, 200, { ok: true, recovery: made.recovery });
          }
          if (path === "passcode-change") {
            desk.changePasscode(dir, str(b.current, "your current passcode"), str(b.next, "a new passcode"));
            logged("passcode-changed");
            return send(res, 200, { ok: true });
          }
          const key = keyed();
          const rotateNow = () => {
            if (tier !== "owner") throw new DeskError(403, "Only the owner can change the key.");
            if (!desk.isOwnerPasscode(str(b.passcode, "your passcode"))) throw new DeskError(403, "That isn't the owner passcode.");
            const next = rotateVault(dir, key);
            desk.setKey(token, next);
            desk.dropOthers(token);
            desk.forgetAppraiser();
            // a pairing window opened before the key changed would hand out a key that no longer opens anything
            pairing.stop();
            tickets.clear();
          };
          if (path === "vault-rotate") {
            rotateNow();
            logged("key-rotated");
            return send(res, 200, { ok: true });
          }
          if (path === "pair-open") {
            if (tier !== "owner") throw new DeskError(403, "Only the owner pairs a phone.");
            const w = pairing.start(who, token);
            logged("pair-window-opened");
            const base = opts.publicUrl ?? `${opts.tls ? "https" : "http"}://${req.headers.host}`;
            const boot = opts.bootstrap?.();
            const setupUrl = boot ? `${boot.url}/setup#c=${w.code.replace(/\D/g, "")}&f=${boot.fingerprint}&to=${encodeURIComponent(boot.https)}` : null;
            return send(res, 200, { ok: true, ...w, url: `${base}/desk/#/pair/${w.code}`, caUrl: opts.tls ? `${base}/desk/ca.crt` : null, setupUrl, secure: !!opts.tls });
          }
          if (path === "pair-close") {
            pairing.stop();
            logged("pair-window-closed");
            return send(res, 200, { ok: true });
          }
          if (path === "device-revoke") {
            const st = desk.read();
            const dev = (st.devices ?? []).find((d) => d.id === b.id);
            if (!dev) throw new DeskError(404, "No such phone.");
            rotateNow();
            desk.write({ ...desk.read(), devices: (desk.read().devices ?? []).filter((d) => d.id !== dev.id) });
            // (rotateNow already closed any pairing window)
            logged("device-revoked", dev.id);
            return send(res, 200, { ok: true });
          }
          if (path === "register-private-share") {
            const t = str(b.tier, "the way in");
            if (t !== "family" && t !== "operator") throw new DeskError(400, "Family or operator.");
            // It opens every private record to that way in, so the owner says so with the passcode; taking it back needs none.
            if (b.on === true && !desk.isOwnerPasscode(str(b.passcode, "your passcode"))) throw new DeskError(403, "That isn't the owner passcode.");
            desk.write({ ...desk.read(), privateFor: { ...(desk.read().privateFor ?? {}), [t]: b.on === true } });
            logged("private-share", undefined, `${t}:${b.on === true ? "on" : "off"}`);
            return send(res, 200, { ok: true, privateFor: desk.read().privateFor ?? {} });
          }
          if (path === "tier-set") {
            const t = str(b.tier, "the way in");
            if (!["family", "appraiser", "operator"].includes(t)) throw new DeskError(400, "Family, appraiser or operator.");
            desk.setTierPasscode(t as "family", str(b.passcode, "a passcode"));
            if ((KEYED_TIERS as readonly string[]).includes(t)) setTier(dir, key, t as "family", str(b.passcode, "a passcode"));
            logged("tier-set", undefined, t);
            return send(res, 200, { ok: true });
          }
          const id = typeof b.id === "string" ? b.id : "";
          if (path === "register-set") {
            regSet(dir, key, id, str(b.name, "the field"), b.value);
            logged("register-set", id, String(b.name));
            return send(res, 200, { ok: true });
          }
          if (path === "register-add") {
            regAdd(dir, key, id, str(b.list, "the list"), (b.entry ?? {}) as Record<string, unknown>);
            logged("register-add", id, String(b.list));
            return send(res, 200, { ok: true });
          }
          if (path === "register-release") {
            regRelease(dir, key, id);
            logged("estate-released", id);
            return send(res, 200, { ok: true });
          }
          if (path === "location-save") {
            locationSave(dir, key, typeof b.locationId === "string" ? b.locationId : undefined, str(b.name, "a name"), typeof b.detail === "string" ? b.detail : undefined);
            logged("location-save");
            return send(res, 200, { ok: true });
          }
          throw new DeskError(404, "No such desk action.");
        } catch (e) {
          if (e instanceof VaultError) throw new DeskError(422, e.message);
          throw e;
        }
      });
    })();
  }

  /** The key that opens sealed words, for owner and family sessions only; every opening is on the audit log by kind, never by content. */
  const ocrSeen = new Map<string, number>();
  function ocrAccessFor(req: IncomingMessage, path: string): OcrAccess | undefined {
    const token = cookie(req);
    const tier = desk.tier(token);
    const key = desk.key(token);
    if (!token || !key || (tier !== "owner" && tier !== "family") || !vaultExists(dir)) return undefined;
    let logged = false;
    return {
      key,
      opened: () => {
        if (logged) return;
        logged = true;
        // A desk that polls its state is logged once in a while, not on every poll.
        if (path === "state") {
          if (Date.now() - (ocrSeen.get(token) ?? 0) < 5 * 60_000) return;
          ocrSeen.set(token, Date.now());
        }
        audit(dir, { who: desk.who(token) ?? "?", tier, action: "ocr-read", field: path.slice(0, 40) });
      },
    };
  }

  const museumTitle = () => {
    try {
      return readMuseum(dir).museum?.title ?? "Museumwright";
    } catch {
      return "Museumwright";
    }
  };

  async function api(req: IncomingMessage, res: ServerResponse, path: string) {
    const method = req.method ?? "GET";
    if (method !== "GET") {
      // Writes come from the desk's own page: a custom header no cross-site form can send, and our own origin.
      const origin = req.headers.origin;
      const sameOrigin = (() => {
        if (!origin) return true;
        try {
          return new URL(origin).host === req.headers.host;
        } catch {
          return false; // "null", from a sandboxed frame or a file
        }
      })();
      if (req.headers["x-mw-desk"] !== "1" || !sameOrigin) throw new DeskError(403, "Not from the desk.");
    }
    const token = cookie(req);

    // The phone setup page (plain http, another port) asks whether this secure address is reachable and trusted. The default policy
    // (same-site) makes Chrome refuse that answer, since http and https are different sites, so the check read as "doesn't trust".
    // This one carries nothing and says so: it is allowed across origins, and nothing else is.
    if (path === "reachable" && method === "GET") {
      res.writeHead(200, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...SECURITY_HEADERS, "cross-origin-resource-policy": "cross-origin" });
      return void res.end('{"ok":true}');
    }
    if (path === "session" && method === "GET") return send(res, 200, { configured: desk.configured, who: desk.who(token) ?? null });
    if (path === "pair-claim" && method === "POST") {
      const b = await readJson(req);
      const w = where(req);
      const got = pairing.claim(str(b.code, "the pairing code"));
      if (!got) throw new DeskError(403, pairing.refusal(str(b.code, "the pairing code")));
      // The window is the opener's, and only while they are still signed in and unlocked.
      if (!desk.peekKey(got.token)) throw new DeskError(403, "The desk was locked while this phone was pairing. Open it again and ask for a new code.");
      const ticket = randomBytes(16).toString("base64url");
      const name = str(b.name, "a name for this phone").slice(0, 40);
      tickets.set(ticket, { name, opener: got.opener, token: got.token, until: Date.now() + 2 * 60_000 });
      // No key yet: it is released only once this phone's passkey has been registered.
      return send(res, 200, { ok: true, ticket, name, challenge: challenges.make(), rp: { id: w.rpId, name: museumTitle() }, user: { id: randomBytes(16).toString("base64url"), name } });
    }
    if (path === "pair-register" && method === "POST") {
      const b = await readJson(req);
      const w = where(req);
      const t = tickets.get(str(b.ticket, "the ticket"));
      tickets.delete(String(b.ticket));
      if (!t || t.until < Date.now()) throw new DeskError(403, "That pairing took too long. Start again with a new code.");
      const key = desk.peekKey(t.token);
      if (!key) throw new DeskError(403, "The desk was locked while this phone was pairing. Open it again and ask for a new code.");
      let cred;
      try {
        cred = verifyRegistration((b.credential ?? {}) as { clientDataJSON: string; attestationObject: string }, w, challenges);
      } catch (e) {
        if (e instanceof WebAuthnError) throw new DeskError(403, e.message);
        throw new DeskError(400, "That answer couldn't be read.");
      }
      const id = newDeviceId();
      const st = desk.read();
      desk.write({ ...st, devices: [...(st.devices ?? []), { id, name: t.name, created: new Date().toISOString(), cred }] });
      if (vaultExists(dir)) audit(dir, { who: t.opener, tier: "owner", action: "device-paired", item: id });
      // Only now, with a registered passkey, and only over TLS (or from this computer itself), does the phone get the key to wrap.
      return send(res, 200, { ok: true, id, name: t.name, ...(opts.tls || loopback(req) ? { key: key.toString("base64") } : {}) });
    }
    if (path === "passkey-begin" && method === "POST") {
      const w = where(req);
      // Twenty a minute for each client, and a hundred a minute for the whole box as a backstop. The phone already knows its own passkey, so none is listed here.
      if (!begun.take(clientOf(req))) throw new DeskError(429, "Too many sign-in attempts. Wait a minute.");
      return send(res, 200, { ok: true, challenge: challenges.make(), rpId: w.rpId });
    }
    if (path === "passkey-finish" && method === "POST") {
      const b = await readJson(req);
      const w = where(req);
      const st = desk.read();
      const dev = (st.devices ?? []).find((d) => d.cred && d.cred.id === b.id);
      if (!dev?.cred) throw new DeskError(403, "This phone isn't paired (or has been revoked). Sign in with your passcode.");
      let counter;
      try {
        counter = verifyAssertion(dev.cred, (b.assertion ?? {}) as { clientDataJSON: string; authenticatorData: string; signature: string }, w, challenges);
      } catch (e) {
        if (e instanceof WebAuthnError) throw new DeskError(403, e.message);
        throw new DeskError(400, "That answer couldn't be read.");
      }
      desk.write({ ...st, devices: (st.devices ?? []).map((d) => (d.id === dev.id ? { ...d, last: new Date().toISOString(), cred: { ...d.cred!, counter } } : d)) });
      const t = desk.openDevice(dev.name, dev.id);
      if (vaultExists(dir)) audit(dir, { who: dev.name, tier: "owner", action: "device-sign-in", item: dev.id });
      setCookie(res, t, 12 * 3600);
      return send(res, 200, { ok: true, who: dev.name });
    }
    if (path === "setup" && method === "POST") {
      const b = await readJson(req);
      const t = desk.setUp(str(b.code, "the setup code"), str(b.passcode, "a passcode"), str(b.name, "your name"), dir);
      const recovery = vaultForCollection(t, String(b.passcode));
      afterUnlock(desk.key(t));
      setCookie(res, t, 12 * 3600);
      return send(res, 200, { ok: true, ...(recovery ? { recovery } : {}) });
    }
    if (path === "login" && method === "POST") {
      const b = await readJson(req);
      const t = await desk.signIn(str(b.passcode, "the passcode"), str(b.name, "your name"), dir, clientOf(req));
      const recovery = vaultForCollection(t, String(b.passcode));
      afterUnlock(desk.key(t));
      if (vaultExists(dir)) audit(dir, { who: String(b.name).slice(0, 80), tier: desk.tier(t) ?? "?", action: "sign-in" });
      setCookie(res, t, 12 * 3600);
      const warning = desk.tier(t) === "owner" ? keyWarning(desk.key(t)) : undefined;
      return send(res, 200, { ok: true, ...(recovery ? { recovery } : {}), ...(warning ? { warning } : {}) });
    }
    if (path === "recover" && method === "POST") {
      const b = await readJson(req);
      if (!vaultExists(dir)) throw new DeskError(404, "There is no vault here to recover.");
      const t = desk.recover(dir, str(b.code, "the recovery code"), str(b.passcode, "a new passcode"), str(b.name, "your name"), typeof b.setupCode === "string" ? b.setupCode : "", clientOf(req));
      afterUnlock(desk.key(t));
      audit(dir, { who: String(b.name).slice(0, 80), tier: "owner", action: "recovered-with-code" });
      setCookie(res, t, 12 * 3600);
      return send(res, 200, { ok: true });
    }
    if (path === "app" && method === "GET") return send(res, 200, await appStatus(req));
    if (path === "first-run" && method === "GET") {
      // Only the packaged app has a wizard; the setup code is handed to the wizard on this computer alone, and only before the first passcode.
      const a = opts.app;
      return send(res, 200, { ok: true, app: !!a, configured: desk.configured, museum: isMuseum(dir), ...(a ? { boxName: a.boxName, version: a.version, warnings: a.warnings(), ocr: a.ocr(), git: a.git(), dataDir: fromThisComputer(req) ? a.dataDir : undefined } : {}), model: a ? "model" in (await modelNow()) : undefined });
    }
    if (path === "first-run" && method === "POST") {
      const a = opts.app;
      if (!a || !fromThisComputer(req)) throw new DeskError(403, "The first-run wizard runs on the computer that hosts the archive.");
      if (desk.configured) throw new DeskError(409, "This archive is already set up. Sign in.");
      const b = await readJson(req);
      const title = str(b.title, "a name for the collection").trim();
      const passcode = str(b.passcode, "a passcode");
      if (passcode.length < 8) throw new DeskError(400, "A passcode needs at least eight characters.");
      const who = str(b.name, "your name").trim().slice(0, 80);
      if (typeof b.boxName === "string" && b.boxName.trim()) a.setBoxName(b.boxName.trim());
      return await exclusive(async () => {
        if (!isMuseum(dir)) makeMuseum(title, title, undefined, b.pack !== "general", who);
        const t = desk.setUp(desk.setupCode, passcode, who, dir);
        const recovery = vaultForCollection(t, passcode);
        afterUnlock(desk.key(t));
        setCookie(res, t, 12 * 3600);
        return send(res, 200, { ok: true, ...(recovery ? { recovery } : {}) });
      });
    }
    if (path === "logout" && method === "POST") {
      pairing.stopFor(token);
      desk.signOut(token);
      setCookie(res, "", 0);
      return send(res, 200, { ok: true });
    }

    const who = desk.who(token);
    if (!who) throw new DeskError(401, "Sign in at the desk first.");
    const tier = desk.tier(token)!;
    if (!allowed(tier, method, path)) throw new DeskError(403, tier === "appraiser" ? APPRAISER_OFF : tier === "family" ? "This way in reads; it doesn't change anything." : "This way in doesn't reach the private register.");
    if (path.startsWith("app-")) return appRoutes(req, res, path, method, token!, who, tier);
    const fcs = faceRoutes(req, res, path, method, token!, who, tier);
    if (fcs) return fcs;
    const reg = registerRoutes(req, res, path, method, token!, who, tier);
    if (reg) return reg;

    if (path === "both-stand-agenda" && method === "GET") {
      needMuseum();
      if (!atLaptop(req, token, tier)) throw new DeskError(403, "The list of disagreements is the owner's, at the desk.");
      const m = readMuseum(dir);
      return send(res, 200, { ok: true, ...agenda(readBothStand(dir) as unknown as Pair[], m.evidence as never, (id) => { const r = m.records.find((x) => x.id === id); return r ? [r.caption ?? "", ...(r.passages ?? []).map((q) => q.text)].join("\n") : ""; }) });
    }
    if (path === "state" && method === "GET") return send(res, 200, tier === "appraiser" ? { who, tier, museum: isMuseum(dir) ? { title: readMuseum(dir).museum?.title } : null } : { ...state(who, !!desk.key(token) || !vaultExists(dir), !atLaptop(req, token, tier), mayOpenPrivate(req, token, tier), tier === "owner" && !atLaptop(req, token, tier), madeHere.get(token ?? "") ?? new Set(), desk.key(token)), tier, /* MW-OVS-005: the page can tell a laptop from a phone, and a paired phone from one signed in with the passcode */ device: !!desk.deviceOf(token), here: fromThisComputer(req), pack: packFor(dir), privateFor: tier === "owner" ? desk.read().privateFor ?? {} : undefined, vault: { present: vaultExists(dir), tiers: Object.fromEntries(["family", "appraiser", "operator"].map((t) => [t, desk.read().tiers?.[t as "family"] || (t === "appraiser" && tier === "owner" && olderWayIn(dir)) ? "set" : "not set"])), unlocked: !!desk.key(token), lastBackup: tier === "owner" && vaultExists(dir) ? readAudit(dir).entries.filter((e) => e.action === "backup").at(-1)?.t ?? null : null, ocrHistory: tier === "owner" && vaultExists(dir) && readAudit(dir).entries.some((e) => e.action === "ocr-migrated") } });
    if (path === "media" && method === "GET") {
      // A photograph of an item not shown: sealed on disk, opened here for a session that holds the vault key, and for no one else.
      const p = new URL(req.url ?? "", "http://x").searchParams.get("path") ?? "";
      // A photograph of a private record answers as missing to a session that may not open private records (the id in a sealed file's name is the record's).
      const ofRecord = /^private\/media\/(r-[0-9a-z]+)[-.]/.exec(p)?.[1];
      if (!mayOpenPrivate(req, token, tier) && (privateMedia().has(p) || (ofRecord && privateIds().has(ofRecord)) || wordsHold(p, desk.key(token)))) throw new DeskError(404, "No such photograph.");
      if (!/^(private\/media|public\/images\/uploads|media\/uploads)\/[\w.-]+$/.test(p) || p.includes("..") || !existsSync(join(dir, p))) throw new DeskError(404, "No such photograph.");
      const k = desk.key(token);
      if (!k) throw new DeskError(423, "Photographs open only for a signed-in owner or family member.");
      let bytes: Buffer;
      try {
        bytes = !p.startsWith("private/") ? readFileSync(join(dir, p)) : openMedia(dir, k, readFileSync(join(dir, p)));
      } catch (e) {
        throw new DeskError(422, (e as Error).message);
      }
      res.writeHead(200, { "content-type": TYPES[extname(p).toLowerCase()] ?? "application/octet-stream", "cache-control": "private, no-store", ...SECURITY_HEADERS });
      return void res.end(bytes);
    }
    if (path === "export" && method === "GET") {
      needMuseum();
      if (!G.log(dir, 1).length) throw new DeskError(409, "Nothing is committed yet.");
      const slug = readMuseum(dir).museum?.slug ?? "museum";
      // The owner's own copy is everything; any other session, or the owner asking for a shareable one, gets it without what is kept private.
      const shareable = !atLaptop(req, token, tier) || new URL(req.url ?? "", "http://x").searchParams.get("shareable") === "1";
      // MW-OVS-016: a shareable copy also drops every row and file that quotes or names a held-back record, not just its own file.
      let copy: ReturnType<typeof G.archive>;
      try {
        copy = shareable ? shareableArchive(dir, (into) => G.extractHead(dir, into), desk.key(token), table(dir, hkey, { keepPrefix: true }), copyRoot, desk.key(token) ?? desk.unlockedKey()) : G.archive(dir);
      } catch (e) {
        if (e instanceof Unreadable) throw new DeskError(409, tier === "owner" && atLaptop(req, token, tier) ? e.message : UNREADABLE);
        if (e instanceof Locked) throw new DeskError(423, tier === "owner" ? "A copy to share is checked against your private details first, and they are locked. Sign in with your passcode, then try again." : "A copy has to be checked before it is made, and that needs the owner. Ask them to sign in with their passcode, then try again.");
        if (!(e instanceof Unchecked)) throw e;
        // Only the owner is told which file: its name may say something too.
        throw new DeskError(409, tier === "owner" && e.links ? `${e.files.slice(0, 12).join(", ")} ${e.files.length === 1 ? "is a link" : "are links"} where the museum keeps its own files, so no copy was made. Put the real ${e.files.length === 1 ? "file or folder" : "files or folders"} there instead.` : tier === "owner" ? `${tooBig(e.files.slice(0, 12))}, so no copy was made. Make ${e.files.length === 1 ? "it" : "them"} smaller, or take ${e.files.length === 1 ? "it" : "them"} out of the museum.` : "No copy can be made just now. The owner has a file to see to first.");
      }
      res.writeHead(200, { "content-type": "application/gzip", "content-disposition": `attachment; filename="${slug}-${G.log(dir, 1)[0].hash}.tar.gz"` });
      return res.end(copy);
    }
    if (path === "upload" && method === "POST") {
      // One file per request, streamed into the intake folder, outside the museum until it is ingested.
      const url = new URL(req.url ?? "", "http://x");
      const intake = url.searchParams.get("intake") ?? "";
      if (!/^[\w-]{6,40}$/.test(intake)) throw new DeskError(400, "Name the file and its intake.");
      const nth = url.searchParams.get("nth") || undefined;
      if (nth && !/^\d{1,9}$/.test(nth)) throw new DeskError(400, "A file's place in its upload is a number of up to 9 digits."); // refused, never shortened: two places could become one (MW-OVS-042)
      const got = await uploads.receive(req, intake, url.searchParams.get("name") ?? "", nth);
      return send(res, 200, { ok: true, name: got.name, bytes: got.size, sameName: got.sameName });
    }

    const b = method === "POST" ? await readJson(req) : {};
    const preview = b.preview === true;
    /** The notes gate for this request: the owner's explicit "publish anyway" is `noteOverride: true`, never a default. */
    const noteGate = (): Gate => ({ override: b.noteOverride === true, atLaptop: atLaptop(req, token, tier), who, tier, preview, key: desk.key(token) });
    // No write reaches a record the session may not open (overseer gate recheck M8): a stub is read-only, and an id is no way round the owner's choice.
    // A photograph a phone adds to its own new item (ingest, by the owner tier) is the one thing a session does to a record it can't read.
    // The exception has an edge: a back added to a private item is for one this session itself photographed, never one named by its id (retest finding 2).
    // A private record and one that doesn't exist answer alike to a session that can't open private records: otherwise each ID asked
    // about says whether it is private, and the private count follows (the phone count finding, 2026-12-21).
    if (path === "ingest" && tier === "owner" && typeof b.attach === "string" && !mayOpenPrivate(req, token, tier) && !madeHere.get(token ?? "")?.has(b.attach) && (privateIds().has(b.attach) || !readMuseum(dir).records.some((r) => r.id === b.attach))) throw new DeskError(404, `No item ${b.attach}.`);
    if (method === "POST" && !(path === "ingest" && tier === "owner") && !mayOpenPrivate(req, token, tier)) {
      const hid = privateIds();
      {
        const m0 = readMuseum(dir);
        const known = new Set(m0.records.map((r) => r.id));
        const word = (v: unknown): string[] => (typeof v === "string" ? [v] : Array.isArray(v) ? v.flatMap(word) : v && typeof v === "object" ? Object.values(v).flatMap(word) : []);
        // MW-OVS-037: every ID-shaped run in each value, after NFKC and lower case, not only a value that is wholly an ID: the save
        // trims what it is sent, so a padded " r-0003" would otherwise pass here and be read as r-0003 there.
        for (const w0 of word(b)) for (const w of idRuns(w0)) {
          // A handle the box never gave (handles.ts) answers as an unknown record does: a guessed one can't be told from a private one.
          if (/^h-[0-9a-z]{10}(?:#|$)/.test(w)) throw new DeskError(404, "No such record.");
          const rec = /^(r-[0-9a-z]+)(?:#|$)/.exec(w)?.[1];
          const c = /^c-[0-9a-z]+$/.test(w) ? m0.corrections.find((x) => x.id === w) as unknown as { target: string; cites?: { span: string }[]; pair?: { a: string; b: string }; field?: { record: string }; question?: { record: string }; gap?: { record: string } } | undefined : undefined;
          const via = c ? [spanRecord(c.target), ...(c.cites ?? []).map((q) => spanRecord(q.span)), c.pair?.a, c.pair?.b, c.field?.record, c.question?.record, c.gap?.record] : [];
          if ((rec && (hid.has(rec) || !known.has(rec))) || via.some((i) => !!i && hid.has(i)) || (/^c-[0-9a-z]+$/.test(w) && !c)) throw new DeskError(404, `No such ${rec ? "record" : "proposal"}.`);
        }
      }
    }
    // Not queued behind the one running: the owner is told now, rather than left waiting on a button.
    if (path === "ingest" && opts.app?.move?.status().state === "working") throw new DeskError(409, "Your collection is being moved. Wait for that to finish, then add these.");
    if (path === "ingest" && ingesting) throw new DeskError(409, "Photographs are already being taken in. Wait for that to finish, then add these.");

    return send(
      res,
      200,
      // Every plan this request writes passes the notes gate (`planned`), whichever action made it.
      await exclusive(async () => gateStore.run(noteGate(), async () => {
        switch (path) {
          case "create": {
            if (isMuseum(dir)) throw new DeskError(409, "There is already a museum here.");
            if (existsSync(dir) && readdirSync(dir).length) throw new DeskError(409, `${dir} isn't empty, and isn't a museum.`);
            if (b.mode === "clone") {
              const repo = str(b.repo, "the repository").trim();
              const tokenV = typeof b.token === "string" && b.token.trim() ? b.token.trim() : undefined;
              const r = G.cloneInto(G.remoteUrl(repo), dir, tokenV);
              if (!r.ok) throw new DeskError(502, `Couldn't clone ${repo}: ${r.out}`);
              if (!isMuseum(dir)) {
                rmSync(dir, { recursive: true, force: true });
                throw new DeskError(422, `${repo} isn't a museum repository (no meta/sequences.json).`);
              }
              desk.write({ ...desk.read(), remote: { repo, token: tokenV } });
              museumScript(dir, "scripts/build-public.ts");
              return { ok: true, summary: `Cloned ${repo}` };
            }
            const name = str(b.name, "a name").trim();
            if (!name) throw new DeskError(400, "A museum needs a name.");
            const made = makeMuseum(name, typeof b.title === "string" && b.title.trim() ? b.title.trim() : undefined, typeof b.repo === "string" && b.repo.trim() ? b.repo.trim() : undefined, b.pack === "collector", who);
            return { ok: true, summary: "Created the museum", log: made.log };
          }
          case "pull": {
            needMuseum();
            const url = str(b.url, "a page address").trim();
            if (!/^https?:\/\//i.test(url)) throw new DeskError(400, "A page address starts with http:// or https://.");
            if (G.dirty(dir).length) throw new DeskError(409, "The museum has uncommitted changes. Commit or discard them on the Sync desk first.");
            const log = new RunLog(true);
            try {
              const out = await pull(dir, url, { propose: b.propose === true, modelUrl: (b.modelUrl as string) || opts.modelUrl || process.env.MW_MODEL_URL || DEFAULT_MODEL_URL }, log);
              log.say(`claimed ${out.new.length} new IDs; ${out.unchanged.length} unchanged`);
            } catch (e) {
              G.discard(dir);
              throw new DeskError(502, `The pull didn't finish, and nothing was kept: ${(e as Error).message}`);
            }
            return { ...settle(dir, `Pull ${url}`, who), log: log.lines };
          }
          case "ingest": {
            needMuseum();
            const intake = str(b.intake, "the intake");
            if (typeof b.attach === "string" && b.showToo !== true && isShown(b.attach)) throw new DeskError(409, `PUBLIC: ${b.attach} is on the site, so what you add to it is public at once. Nothing was added. Hide it first, or say that this is what you want.`);
            const folder = uploads.ready(intake);
            if (G.dirty(dir).length) throw new DeskError(409, "The museum has uncommitted changes. Commit or discard them on the Sync desk first.");
            const log = new RunLog(true);
            let made: string[] = [];
            const told: Told = { added: 0, already: 0, deleted: 0, skipped: [] };
            const sent = readdirSync(folder).length;
            ingesting = true;
            try {
              const out = await batch(dir, folder, { propose: b.propose === true, attach: typeof b.attach === "string" ? b.attach : undefined, key: desk.key(token), modelUrl: opts.modelUrl || process.env.MW_MODEL_URL || DEFAULT_MODEL_URL, told }, log);
              made = out.new;
              if (token) madeHere.set(token, new Set([...(madeHere.get(token) ?? []), ...made]));
              log.say(`claimed ${out.new.length} new IDs; ${out.unchanged.length} unchanged`);
              // A curator's word on a file ("what this is") is a dated note on its record, never its caption.
              const notes = (b.notes ?? {}) as Record<string, string>;
              for (const r of readMuseum(dir).records) {
                const note = typeof r.source?.file === "string" ? notes[r.source.file as string] : undefined;
                if (note?.trim() && out.new.includes(r.id)) for (const w of planNote(dir, r.id, `${who}: ${note}`).writes) if (!w.delete && w.after !== undefined) writeFileSync(join(dir, w.path), w.after);
              }
            } catch (e) {
              G.discard(dir);
              throw new DeskError(422, `The files weren't taken in, and nothing was kept: ${(e as Error).message}`);
            } finally {
              ingesting = false;
            }
            const kept = settle(dir, `Take in ${told.added} of ${sent} files`, who);
            if (kept.ok) rmSync(folder, { recursive: true, force: true });
            return { ...kept, ...(kept.ok ? { summary: tellTaken(sent, told) } : {}), sent, added: told.added, skipped: told.skipped, log: log.lines, made };
          }
          case "keep": {
            needMuseum();
            const id = str(b.id, "the proposal");
            const kind = readMuseum(dir).corrections.find((c) => c.id === id)?.kind;
            const plan =
              kind === "contradiction" ? planKeepContradiction(dir, id, typeof b.title === "string" ? b.title : "", who)
              : kind === "question" || kind === "gap" ? planKeepQuestion(dir, id, (b.question ?? {}) as QuestionFields, who)
              : kind === "field" ? planKeepFields(dir, [id], who)
              : kind === "link" ? planKeepLink(dir, id, who)
              : kind === "duplicate" ? planKeepDuplicate(dir, id, who)
              : planKeep(dir, id, b.as as KeepAs, who);
            return planned(plan, preview, who);
          }
          case "term-keep":
          case "term-dismiss": {
            needMuseum();
            const word = str(b.word, "the word").trim();
            if (!/^[A-Za-z][A-Za-z'-]{2,39}$/.test(word)) throw new DeskError(400, "That isn't a word the library can remember.");
            const keep = path === "term-keep";
            const field = typeof b.field === "string" && b.field ? b.field : undefined;
            const plan = teach(dir, { summary: keep ? `Remember “${word}”${field ? ` as a ${field}` : ""}` : `Don't remember “${word}”`, writes: [] }, [keep ? { type: "word-kept", word, field } : { type: "word-dismissed", word }], packFor(dir));
            if (!plan.writes.length) throw new DeskError(422, "That field isn't one the library may learn.");
            return planned(plan, preview, who);
          }
          case "edit-field":
            needMuseum();
            return planned(planEditField(dir, str(b.id, "the item"), str(b.name, "the field"), str(b.value, "a value"), who), preview, who);
          case "visibility":
          case "pair": {
            needMuseum();
            if (G.dirty(dir).length) throw new DeskError(409, "The museum has changes no commit holds. Commit or discard them on the Sync desk first.");
            // A private photograph paired into a shown item is on the site at once, so that is asked for by itself, never a side effect.
            if (path === "visibility" && b.visibility === "public-no-value" && !knowsNoValues()) throw new DeskError(409, NEEDS_TOOLS);
            if (path === "pair" && b.showToo !== true && isShown(str(b.into, "the item it joins")) && !isShown(str(b.id, "the item"))) throw new DeskError(409, `PUBLIC: ${b.into} is on the site, so the photographs of ${b.id} would be public at once. Nothing was changed. Hide ${b.into} first, or say that this is what you want.`);
            if (path === "pair" && b.confirmConflict !== true && enabledStage("pairing")) {
              const k = desk.key(token);
              const [x, y] = [str(b.id, "the item"), str(b.into, "the item it joins")].map((id) => itemsIn(dir).find((r) => r.id === id));
              if (k && x && y) {
                const lib = loadLibrary(dir);
                const base = baseFor(packFor(dir)?.name);
                const sig = (r: typeof x) => signalsOf(readOcr(dir, k, String(r.source?.input_hash)).map((o) => o.text), lib, base, (r.fields as Record<string, unknown>) ?? {});
                const v = scorePair(sig(x), sig(y));
                if (v.verdict === "conflicted") {
                  throw new DeskError(409, conflictMessage(v));
                }
              }
            }
            let paired: ReturnType<typeof pair> | undefined;
            try {
              if (path === "pair") paired = pair(dir, str(b.id, "the item"), str(b.into, "the item it joins"), desk.key(token));
              else {
                setVisibility(dir, str(b.id, "the item"), str(b.visibility, "private, public or public-no-value"), desk.key(token));
                const f = join(dir, "src/model/records", `${str(b.id, "the item")}.json`);
                if (existsSync(f)) writeFileSync(f, body(gateRecord(JSON.parse(readFileSync(f, "utf8")), { ...noteGate(), republish: true })));
              }
            } catch (e) {
              G.discard(dir);
              if (e instanceof DeskError) throw e;
              throw new DeskError(e instanceof VaultError ? 423 : 422, (e as Error).message);
            }
            const done = settle(dir, path === "pair" ? `Pair ${b.id} into ${b.into}` : `Show ${b.id} as ${b.visibility}`, who);
            if (done.ok) paired?.kept();
            else paired?.refused();
            return done;
          }
          case "visibility-many": {
            needMuseum();
            if (tier !== "owner") throw new DeskError(403, "Only the owner decides what visitors see.");
            if (G.dirty(dir).length) throw new DeskError(409, "The museum has changes no commit holds. Commit or discard them on the Sync desk first.");
            const ids = Array.isArray(b.ids) ? (b.ids as unknown[]).map((x) => String(x)) : [];
            if (!ids.length || ids.length > 1000) throw new DeskError(400, "Name the records (1 to 1000).");
            const v = str(b.visibility, "private, public or public-no-value");
            if (v === "public-no-value" && !knowsNoValues()) throw new DeskError(409, NEEDS_TOOLS);
            try {
              for (const id of ids) {
                if (!/^[\w.-]+$/.test(id)) throw new Error(`${id} isn't a record.`);
                if (itemsIn(dir).some((r) => r.id === id)) {
                  setVisibility(dir, id, v, desk.key(token));
                  const f = join(dir, "src/model/records", `${id}.json`);
                  if (existsSync(f)) writeFileSync(f, body(gateRecord(JSON.parse(readFileSync(f, "utf8")), { ...noteGate(), republish: true })));
                  continue;
                }
                // A record that is not a photographed item (a hand-made museum's): its own file says it.
                const file = join(dir, "src/model/records", `${id}.json`);
                if (!existsSync(file)) throw new Error(`${id} isn't a record.`);
                if (!["private", "public", "public-no-value"].includes(v)) throw new Error("Visibility is private, public or public-no-value.");
                const rec = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
                rec.visibility = v;
                neutralNames(dir, rec as typeof rec & { id: string });
                writeFileSync(file, body(gateRecord(rec, { ...noteGate(), republish: true })));
              }
            } catch (e) { G.discard(dir); if (e instanceof DeskError) throw e; throw new DeskError(e instanceof VaultError ? 423 : 422, (e as Error).message); }
            return settle(dir, `Show ${ids.length} record${ids.length === 1 ? "" : "s"} as ${v}`, who);
          }
          case "triage-revert": {
            needMuseum();
            if (tier !== "owner") throw new DeskError(403, "Only the owner changes how the desk ranks.");
            const w = revertWrite(dir);
            if (!w) throw new DeskError(409, "Nothing has been retuned yet.");
            return planned({ summary: "Put the ranking cutoffs back as they were", writes: [w] }, preview, who);
          }
          case "retry-read": {
            needMuseum();
            const it = itemsIn(dir).find((r) => r.id === str(b.id, "the item"));
            if (!it) throw new DeskError(404, "No such item.");
            const src = it.source as { input_hash?: string; bytes_hashes?: string[] };
            const lifted = [src.input_hash, ...(src.bytes_hashes ?? [])].filter((h): h is string => !!h).map((h) => release(dir, h, who, it.id)).some(Boolean);
            return send(res, 200, { ok: true, summary: lifted ? `${it.id} will be read again the next time a photograph is added to it.` : `${it.id} was not held.` });
          }
          case "keep-confirmed":
            needMuseum();
            return planned(planKeepFields(dir, null, who), preview, who);
          case "merge":
            needMuseum();
            return planned(planMerge(dir, str(b.id, "the proposal"), str(b.keep, "the record to keep"), who), preview, who);
          case "settle":
            needMuseum();
            return planned(planSettle(dir, str(b.id, "the entry"), str(b.note, "a note"), who, b.resolution === "evidence" ? "evidence" : "decision", Array.isArray(b.cites) ? (b.cites as { span: string; quote: string }[]) : []), preview, who);
          case "both-stand-seal-move": {
            needMuseum();
            // Entries that are private but still sit in git move into sealed storage, listed first, only when the owner confirms.
            if (!pairKeyHeld()) throw new DeskError(423, "Sign in with the owner passcode at the laptop to move entries into sealed storage.");
            const waiting = toMove(dir, readBothStand(dir) as never, readBothStandGit(dir) as never);
            if (!waiting.length) throw new DeskError(409, "Nothing is waiting to be moved.");
            const plan: Plan = { summary: `Move ${waiting.length} private Both Stand entr${waiting.length === 1 ? "y" : "ies"} into sealed storage, with a random name where the name was made from the title. Earlier commits in the museum's history, and any copy already pushed or exported, still hold what was there before; that cannot be undone from here.`, writes: waiting.flatMap((e) => {
              // Each moved entry gets a random name (never one made from its title); one already named at random keeps it.
              const id = RANDOM_ID.test(e.id) ? e.id : newEntryId();
              const renamed = id !== e.id;
              return [...(renamed ? [{ path: `src/model/both-stand/${e.id}.json`, delete: true as const }] : []), { path: `src/model/both-stand/${id}.json`, after: JSON.stringify(renamed ? { ...e, id, history: [...((e.history as unknown[]) ?? []), { on: today(), by: who, change: "moved to sealed storage under a random name (listed migration)" }] } : e, null, 2) + "\n" }];
            }) };
            return planned(plan, preview, who);
          }
          case "both-stand-release":
            needMuseum();
            return planned(planRelease(dir, readBothStand(dir) as unknown as Pair[], str(b.id, "the entry"), b.released === true, who), preview, who);
          case "both-stand-reopen":
            needMuseum();
            return planned(planReopen(readBothStand(dir) as unknown as Pair[], str(b.id, "the entry"), who, typeof b.note === "string" ? b.note : ""), preview, who);
          case "both-stand-leaning":
            needMuseum();
            return planned(planLeaning(readBothStand(dir) as unknown as Pair[], str(b.id, "the entry"), b.side === "a" || b.side === "b" ? b.side : null, who), preview, who);
          case "both-stand-believed":
            needMuseum();
            return planned(planBelieved(readBothStand(dir) as unknown as Pair[], str(b.id, "the entry"), b.side === "b" ? "b" : "a", typeof b.when === "string" ? b.when : "", who), preview, who);
          case "both-stand-migrate":
            needMuseum();
            return planned(planMigration(dir, readBothStand(dir) as unknown as Pair[], Array.isArray(b.keepPublic) ? (b.keepPublic as string[]) : [], who), preview, who);
          case "tools-update":
            needMuseum();
            return planned(planToolsUpdate(dir), preview, who);
          case "uploads-move":
            needMuseum();
            return planned(planUploadsMove(dir), preview, who);
          case "keep-group": {
            needMuseum();
            const ids = Array.isArray(b.ids) ? (b.ids as string[]).filter((x) => typeof x === "string") : [];
            return planned(planKeepGroup(dir, ids, b.as as KeepAs, who), preview, who);
          }
          case "queue-undo": {
            needMuseum();
            if (preview) return { preview: true, summary: "Put the museum back exactly as it was before those decisions.", diff: [] };
            return undoDecisions(dir, str(b.before, "the point to go back to"), who);
          }
          case "decide": {
            needMuseum();
            const ids = Array.isArray(b.ids) ? (b.ids as string[]) : [];
            if (!ids.length) throw new DeskError(400, "Pick at least one proposal.");
            const status = b.status === "rejected" ? "rejected" : b.status === "held" ? "held" : b.status === "accepted" ? "accepted" : undefined;
            if (!status) throw new DeskError(400, "A decision is accepted, held or rejected.");
            return planned(planDecide(dir, ids, status, who, typeof b.note === "string" ? b.note : undefined), preview, who);
          }
          case "status":
            needMuseum();
            return planned((planStatus(dir, str(b.id, "the record"), b.status === "verified" ? "verified" : "unverified", str(b.note, "a note"))), preview, who);
          case "note":
            needMuseum();
            return planned(planNote(dir, str(b.id, "the record"), str(b.note, "a note")), preview, who);
          case "save": {
            needMuseum();
            const data = (b.data ?? {}) as Record<string, unknown>;
            const plan =
              b.collection === "records" ? planSaveRecord(dir, data)
              : b.collection === "entities" ? planSaveEntity(dir, data)
              : b.collection === "questions" ? planSaveQuestion(dir, data, who)
              : b.collection === "evidence" ? planAddEvidence(dir, data, who)
              : b.collection === "corrections" ? planProposeText(dir, data, who)
              : undefined;
            if (!plan) throw new DeskError(400, "Records, entities, questions, evidence or corrections.");
            return planned(plan, preview, who);
          }
          case "apply":
            needMuseum();
            return planned(planApply(dir, str(b.id, "the correction"), who), preview, who);
          case "retire":
            needMuseum();
            return planned(planRetire(dir, str(b.id, "the record"), str(b.reason, "a reason")), preview, who);
          case "check": {
            needMuseum();
            const c = check(dir);
            if (mayOpenPrivate(req, token, tier)) return c;
            // As in the desk's own read: a problem that names a private record goes with it, and "ok" is said of what is left.
            const hid = privateIds();
            const problems = c.problems.filter((p) => ![...hid].some((id) => new RegExp(`(^|[^\\w-])${id}([^\\w-]|$)`).test(p)));
            return { ok: problems.length === 0, problems, out: problems.join("\n") }; // the raw output counts every record
          }
          case "discard": {
            needMuseum();
            const d = G.discard(dir);
            if (!d.ok) throw new DeskError(500, `Couldn't go back to the last commit, so nothing was changed. If the box has just been restarted, try again in a few seconds. (${d.out})`);
            return { ok: true, summary: "Discarded the uncommitted changes" };
          }
          case "remote": {
            needMuseum();
            // Where the museum's own commits go, and the token that goes with them, are the owner's at the laptop: an operator who could point the remote at their own server and ask for a pull would be sent the saved token (retest 2026-12-20, finding 1).
            if (!atLaptop(req, token, tier)) throw new DeskError(403, "Only the owner, at the laptop, sets where the museum is sent.");
            const repo = str(b.repo, "the repository").trim();
            const tokenV = typeof b.token === "string" ? b.token.trim() : undefined;
            G.setRemote(dir, repo);
            const prev = desk.read().remote;
            // A saved token belongs to the repository it was saved for: a different repository without a new token starts with none.
            const sameRepo = prev?.repo === repo;
            desk.write({ ...desk.read(), remote: { repo, token: tokenV === undefined ? (sameRepo ? prev?.token : undefined) : tokenV || undefined } });
            const kind = tokenKind(tokenV);
            return { ok: true, summary: `GitHub: ${repo}${kind === "classic" ? ". That is a classic token: it can reach every repository you own. Make a fine-grained token for this one repository instead." : ""}` };
          }
          case "sync": {
            needMuseum();
            // Pulling or pushing uses the saved token, and "I've looked" lets undecided records out: the owner at the laptop only (retest findings 1 and 2).
            if (!atLaptop(req, token, tier)) throw new DeskError(403, "Only the owner, at the laptop, sends or takes the museum's commits.");
            const remote = desk.read().remote;
            if (!remote) throw new DeskError(409, "Set the GitHub repository first.");
            if (b.action === "pull") {
              if (G.dirty(dir).length) throw new DeskError(409, "Commit or discard the uncommitted changes before taking GitHub's.");
              const r = G.pullRemote(dir, remote.token);
              if (!r.ok) throw new DeskError(502, /ff-only|Not possible to fast-forward|diverg/i.test(r.out) ? "The box and GitHub have both moved on. Nothing was merged: settle it in git, then sync again." : `Couldn't reach GitHub: ${r.out}`);
              const c = check(dir);
              museumScript(dir, "scripts/build-public.ts");
              return { ok: true, summary: "Took GitHub's commits", check: c };
            }
            if (b.action === "push") {
              // A public repository must never be sent what the owner keeps private; one we can't read the visibility of needs the owner's word.
              const commit = commitToSend(dir);
              if (!commit) throw new DeskError(409, "Nothing is committed on main yet, so there is nothing to send.");
              const odd = oddFiles(dir); // before anything is read: a pipe would hold the desk for ever
              if (odd.length) throw new DeskError(409, sayRefused({ odd }, "so nothing was sent").join(" "));
              const held = withheldToSend(dir, commit);
              if (anyWithheld(held)) {
                const seen = await (opts.repoVisibility ?? repoVisibility)(remote.repo);
                const what = describeWithheld(held);
                if (seen === "public") throw new DeskError(409, `${remote.repo} is a public repository, and this museum holds ${what}. Sending would publish them. Make the repository private on GitHub first. Showing or deleting something doesn't take it out of the saved history.`);
                if (seen === "unknown" && b.confirmPrivate !== true) return { ok: false, needsConfirm: true, refusal: `Museumwright can't tell whether ${remote.repo} is private, and this museum holds ${what}. Sending puts them on that repository. Only continue if it is private.` };
              }
              // The visitor view shows every record nobody has decided on, unverified ones and ones that may be sensitive included: the owner decides first.
              const ex = exposure(dir);
              if (ex.undecided.length && b.exposureOk !== true) return { ok: false, needsExposure: true, refusal: `${describeExposure(ex)} would reach the visitor view. Nothing was sent. Keep them off it, or say you have looked, on the Site screen.` };
              // The notes gate beyond the desk (Andrew, 2026-12-21): what would be published (records' notes, questions, evidence notes,
              // hand-written pages in public/) is checked against what is committed and what is sealed, so a hand edit is caught here.
              const sealedKey = desk.key(token);
              const lost = (e: unknown) => (e instanceof Unreadable ? new DeskError(409, `${atLaptop(req, token, tier) ? e.message : UNREADABLE} Nothing was sent.`) : e);
              try { needKeyFile(dir); } catch (e) { throw lost(e); }
              if (vaultExists(dir) && !sealedKey) throw new DeskError(423, "Sign in with your passcode first, so what would be published can be checked against what is sealed. Nothing was sent.");
              let bad: ReturnType<typeof pushBreaches>;
              try { bad = pushBreaches(dir, commit, sealedKey, checks); }
              catch (e) { throw lost(e); }
              if (bad.length) throw new DeskError(409, describeBreaches(bad), { noteGate: true, breaches: bad });
              const r = G.pushRemote(dir, commit, remote.token);
              if (!r.ok) throw new DeskError(502, /rejected|non-fast-forward|fetch first/i.test(r.out) ? "GitHub has commits the box doesn't. Take them first (Pull), then push." : `Couldn't reach GitHub: ${r.out}`);
              return { ok: true, summary: "Sent the box's commits to GitHub" };
            }
            throw new DeskError(400, "Sync is pull or push.");
          }
          default:
            throw new DeskError(404, "No such desk action.");
        }
      })),
    );
  }

  /** The citation API reads the public slice as last built, so it can say only what visitors can read. */
  let citeAt = 0;
  let citeNow: ReturnType<typeof createCite> | null = null;
  function citing() {
    const file = join(dir, "public/data/museum.json");
    if (!existsSync(file)) return null;
    const at = statSync(file).mtimeMs;
    if (!citeNow || at !== citeAt) {
      citeNow = createCite(JSON.parse(readFileSync(file, "utf8")) as Slice);
      citeAt = at;
    }
    return citeNow;
  }
  async function citeRoute(req: IncomingMessage, res: ServerResponse, path: string) {
    // MW-OVS-015: the box's live lookup answers only its own pages. Any site the owner opens could otherwise read a museum that was
    // never published. The published museum's static cite.json stays open to everyone.
    const origin = req.headers.origin;
    if (origin && origin !== `${opts.tls ? "https" : "http"}://${req.headers.host ?? ""}`) return send(res, 403, { error: "The box's lookup answers only its own pages." });
    const c = citing();
    if (!c) return send(res, 404, { error: "The public slice isn't built yet (npm run build)." });
    const body = req.method === "POST" ? Buffer.concat(await collect(req, 20_001)) : undefined;
    const request = new Request(`http://${req.headers.host ?? "box"}${req.url}`, { method: req.method, headers: { "content-type": "application/json" }, body });
    const out = path.startsWith("/api/mcp") ? await handleMcp(c, request) : handleCite(c, request, path.slice("/api/cite".length));
    res.writeHead(out.status, { ...Object.fromEntries([...out.headers].filter(([k]) => !k.toLowerCase().startsWith("access-control-"))), ...SECURITY_HEADERS });
    res.end(Buffer.from(await out.arrayBuffer()));
  }
  async function collect(req: IncomingMessage, max: number) {
    const chunks: Buffer[] = [];
    let n = 0;
    for await (const c of req) {
      n += (c as Buffer).length;
      if (n > max) break;
      chunks.push(c as Buffer);
    }
    return chunks;
  }

  const handler = async (req: IncomingMessage, res: ServerResponse) => {
    const url = new URL(req.url ?? "/", "http://x");
    let path = decodeURIComponent(url.pathname);
    // A photograph's address as a phone was given it names a handle (handles.ts): read as the file's own name, then judged as ever.
    if (!path.startsWith("/desk/") && /(?<![0-9A-Za-z])h-[0-9a-z]{10}(?![0-9a-z])/.test(path)) path = table(dir, hkey).in(path);
    if (!hostServed(req)) return void res.writeHead(421, { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" }).end("This box does not answer to that name.");
    try {
      if (path === "/desk") return res.writeHead(301, { location: "/desk/" }).end();
      if (path === "/desk/ca.crt" && opts.tls) return void res.writeHead(200, { "content-type": "application/x-x509-ca-cert", "content-disposition": 'attachment; filename="museumwright-local-ca.crt"' }).end(opts.tls.ca);
      if (path.startsWith("/desk/api/")) {
        // Only the owner at the laptop can open a sealed Both Stand entry; every other session reads git alone.
        const t = cookie(req);
        const pairKey = t && atLaptop(req, t, desk.tier(t) ?? "") && vaultExists(dir) ? desk.key(t) : undefined;
        // MW-OVS-025: a Desk write may change what is hidden; the next public request works it out again.
        // The page check's verdicts too: a write may change the sealed words (a sign-in may unlock the box), so they are judged again.
        if (req.method !== "GET" && req.method !== "HEAD") res.once("close", () => { forgetHidden(dir); pagesStale(); });
        // Away from the owner's laptop, IDs go out as handles and come back as IDs: in the answer, the request's JSON and its query.
        const masked = !(t && atLaptop(req, t, desk.tier(t) ?? ""));
        if (masked) {
          const m = table(dir, hkey);
          // MW-OVS-036: a raw evidence or link ID in the query is one this session guessed, as in a request's JSON (readJson).
          if (GUESSED_ID.test(idText(decodeURIComponent((req.url ?? "").split("?")[1] ?? "")))) throw new DeskError(404, "No such record.");
          req.url = m.in(req.url ?? "");
          return await maskStore.run(m, () => withPairKey(pairKey, () => withOcr(ocrAccessFor(req, path.slice("/desk/api/".length)), () => api(req, res, path.slice("/desk/api/".length)))));
        }
        return await withPairKey(pairKey, () => withOcr(ocrAccessFor(req, path.slice("/desk/api/".length)), () => api(req, res, path.slice("/desk/api/".length))));
      }
      if (path.startsWith("/desk/"))
        return serveFile(res, DESK_DIR, path.slice("/desk/".length) || "index.html", {
          "content-security-policy": "default-src 'self'; img-src 'self' data: blob:; style-src 'self'; script-src 'self'; frame-ancestors 'none'",
          "cache-control": "no-store",
        });
      if (path === "/api/cite" || path.startsWith("/api/cite/") || path === "/api/mcp") return await citeRoute(req, res, path);
      if (req.method !== "GET" && req.method !== "HEAD") return res.writeHead(405).end();
      // The Desk is the admin. No third-party editor is ever served from the box, so no one meets its error screen.
      if (path === "/admin" || path.startsWith("/admin/")) {
        const page = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta http-equiv="refresh" content="0; url=/desk/"><title>Opening the Desk</title><p>Editing happens at the Desk. <a href="/desk/">Open the Desk</a>.</p>';
        return void res.writeHead(302, { location: "/desk/", "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }).end(req.method === "HEAD" ? undefined : page);
      }
      if (!isMuseum(dir) || !existsSync(join(dir, "public"))) return serveFile(res, DESK_DIR, "setting-up.html");
      // A record held off the visitor view keeps its file off it too (MW-OVS-018): intake put it at /images/uploads/<id>.<ext>, and ids run in order.
      // Windows opens "name.txt.", "name.txt " and "name.txt::$DATA" as name.txt: compared without them.
      const asked = relative(dir, normalize(join(dir, "public", path))).split(sep).map((p) => p.replace(/:.*$/, "").replace(/[. ]+$/, "")).join("/").toLowerCase();
      // /images/uploads/<name> is served from media/uploads when the file is there, so it is judged under both names.
      const alsoHeld = asked.replace(/^public\/images\/uploads\//, "media/uploads/");
      const hidden = (rel: string) => namedForHidden(dir, rel.split("/").pop() ?? "") || [...hiddenFiles(dir)].some((f) => f.toLowerCase() === rel);
      if (hidden(asked) || hidden(alsoHeld)) return res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
      // MW-OVS-012: the public museum shares the Desk's origin, so it gets the published page policy, and an SVG is sandboxed (no script).
      // Held files live in media/uploads (MW-OVS-018); the box serves them from there at /images/uploads/, so a new photograph shows before the next build.
      const held = /^\/images\/uploads\/([^/]+)$/.exec(path)?.[1];
      const fromMedia = !!held && existsSync(join(dir, "media/uploads", held)) && statSync(join(dir, "media/uploads", held)).isFile();
      const [root, rel] = fromMedia ? [join(dir, "media/uploads"), held!] : [join(dir, "public"), path];
      // MW-OVS-032: a folder is answered with its index.html, so that is the file judged below and the file whose kind sets the policy.
      const asIs = normalize(join(root, rel));
      const opened = existsSync(asIs) && statSync(asIs).isDirectory() ? join(asIs, "index.html") : asIs;
      // MW-OVS-026: anything under /images/ is a picture or a document someone added, never a page or a script. It is sandboxed with no
      // script, and a page, script or XML there goes out as plain text to download, so nothing a person can upload (the editor, a pull)
      // runs on the Desk's origin. An SVG stays an image (an <img> never runs its script; opened on its own, the sandbox stops it), so
      // pictures still show. A PDF keeps the museum's policy unsandboxed: browsers won't show a PDF in a sandboxed page.
      const underImages = /^\/images\//i.test(path);
      const live = /\.(html?|xhtml|xht|js|mjs|cjs|xml|xsl|xslt)$/i.test(opened);
      const policy: Record<string, string> = !underImages
        ? { "content-security-policy": /\.svgz?$/i.test(path) ? `${MUSEUM_CSP}; sandbox` : MUSEUM_CSP }
        : /\.pdf$/i.test(path)
          ? { "content-security-policy": MUSEUM_CSP }
          : { "content-security-policy": "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox", ...(live ? { "content-type": "text/plain; charset=utf-8", "content-disposition": "attachment" } : {}) };
      // MW-OVS-023/029: judge the file a link opens, not only the name asked for. A link (git keeps them; a pull brings them) that leaves
      // the folder it is served from, or lands on a hidden record's file, answers as missing.
      if (existsSync(opened)) {
        const real = realpathSync(opened);
        const top = realpathSync(root);
        const inside = real === top || real.startsWith(top + sep);
        const realRel = relative(realpathSync(dir), real).split(sep).join("/").toLowerCase();
        if (!inside || hidden(realRel)) return res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
        // The notes gate (Andrew, 2026-12-21): a hand-written page in public/ that mentions something kept private answers as missing.
        if (!fromMedia && pageHeld(real, realpathSync(root))) return res.writeHead(404, { "content-type": "text/plain" }).end("Not found");
      }
      return serveFile(res, root, rel, policy);
    } catch (e) {
      const err = e as DeskError;
      if (e instanceof Unreadable && !res.headersSent) send(res, 409, { ok: false, refusal: UNREADABLE }); // whoever asks: its own words name private items
      else if (!res.headersSent) send(res, err.status ?? 500, { ...(e instanceof DeskError ? err.extra : undefined), ok: false, refusal: err.message });
      if (!(e instanceof DeskError) && !opts.quiet) console.error(e);
    }
  };
  const server = opts.tls ? createHttps({ cert: opts.tls.cert, key: opts.tls.key }, handler) : createHttp(handler);

  sealOldOcr();
  return { server, desk, dir, pairing };
}
