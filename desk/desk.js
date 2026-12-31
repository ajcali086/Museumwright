/**
 * The desk: the curator's side of the museum box. Every screen reads the
 * museum's state from the server; every button that changes something
 * shows the change first (the files, before and after), then writes it,
 * and the museum's own check decides whether it stays. Words from the
 * archive are set as text, never markup.
 */

const view = document.getElementById("view");
const notice = document.getElementById("notice");
let S = null; // the last state read
let queueFilter = "proposed";
let queueSearch = "";
let queueKind = "";
let queueGroup = "none";
let queueMode = "names"; // names: one card per name (the default); all: one card per proposal
const nq = { search: "", sort: "mentions", filter: "all", page: 0, picked: new Set(), exclude: new Set(), moved: {}, kinds: {}, notNames: new Set(), undo: null };
let APP = null; // the packaged app's status, when this desk is its own
let lastLog = null; // the last pull or intake's run log, kept across re-renders

/* ── small things ─────────────────────────────────────────────── */

// A conditional child that is null must draw nothing, wherever it is placed: the DOM would print the word "null" (seen on People and Both Stand).
for (const m of ["replaceChildren", "append", "prepend"]) {
  const native = Element.prototype[m];
  Element.prototype[m] = function (...nodes) { return native.apply(this, nodes.flat(Infinity).filter((n) => n !== null && n !== undefined && n !== false)); };
}

function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat(Infinity)) if (c !== undefined && c !== null && c !== false) el.append(c instanceof Node ? c : String(c));
  return el;
}

const SVG_PATHS = {
  lock: [["rect", { x: "3", y: "11", width: "18", height: "11", rx: "2" }], ["path", { d: "M7 11V7a5 5 0 0 1 10 0v4" }]],
  unlock: [["rect", { x: "3", y: "11", width: "18", height: "11", rx: "2" }], ["path", { d: "M7 11V7a5 5 0 0 1 9.9-1" }]],
  globe: [["circle", { cx: "12", cy: "12", r: "10" }], ["line", { x1: "2", y1: "12", x2: "22", y2: "12" }], ["path", { d: "M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z" }]],
  shield: [["path", { d: "M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" }]],
  alert: [["path", { d: "M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" }], ["line", { x1: "12", y1: "9", x2: "12", y2: "13" }], ["line", { x1: "12", y1: "17", x2: "12.01", y2: "17" }]],
  check: [["path", { d: "M22 11.08V12a10 10 0 1 1-5.93-9.14" }], ["polyline", { points: "22 4 12 14.01 9 11.01" }]],
  user: [["path", { d: "M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" }], ["circle", { cx: "12", cy: "7", r: "4" }]],
  git: [["circle", { cx: "18", cy: "18", r: "3" }], ["circle", { cx: "6", cy: "6", r: "3" }], ["path", { d: "M13 6h3a2 2 0 0 1 2 2v7" }], ["line", { x1: "6", y1: "9", x2: "6", y2: "21" }]],
};
function mwIcon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "2");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "mw-icon");
  for (const [tag, attrs] of SVG_PATHS[name] ?? []) {
    const el = document.createElementNS(ns, tag);
    for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
    svg.appendChild(el);
  }
  return svg;
}

let activeShowTooCancel = null;
/**
 * Inline confirmation panel for showToo (attaching/pairing a private photo to an already-shown item).
 * Default focus is on Cancel. Clicking away, Esc, Enter on load, focus loss, hash navigation,
 * and re-render all cancel cleanly. No request is sent until an explicit click on the confirm button.
 */
function confirmShowToo({ slot, message, confirmLabel, onConfirm, onCancel }) {
  if (activeShowTooCancel) activeShowTooCancel();
  let settled = false;
  const host = slot ?? view;
  const cancelBtn = h("button", { type: "button", "data-showtoo-cancel": "1" }, "Cancel");
  const confirmBtn = h("button", { type: "button", class: "warn-btn", "data-showtoo-confirm": "1" }, confirmLabel);
  const panel = h("section", { class: "card", "data-showtoo": "1", role: "dialog", "aria-label": "Confirm making photograph public" },
    h("h4", {}, mwIcon("alert"), " This photograph will be public"),
    h("p", { class: "warn" }, message),
    h("div", { class: "actions" }, cancelBtn, confirmBtn));

  const cleanup = () => {
    document.removeEventListener("keydown", onKey, true);
    document.removeEventListener("pointerdown", onPointer, true);
    window.removeEventListener("hashchange", onHash);
    panel.removeEventListener("focusout", onFocusOut);
    if (activeShowTooCancel === doCancel) activeShowTooCancel = null;
    if (panel.parentNode) panel.remove();
  };
  const doCancel = () => {
    if (settled) return;
    settled = true;
    cleanup();
    onCancel?.();
  };
  const onKey = (e) => {
    if (e.key === "Escape") { e.preventDefault(); doCancel(); }
  };
  const onPointer = (e) => {
    if (!panel.contains(e.target)) doCancel();
  };
  const onHash = () => doCancel();
  const onFocusOut = (e) => {
    if (settled) return;
    const next = e.relatedTarget;
    if (!next || !panel.contains(next)) doCancel();
  };

  cancelBtn.addEventListener("click", doCancel);
  confirmBtn.addEventListener("click", (e) => {
    if (settled || !e.isTrusted && e.detail === 0 && document.activeElement !== confirmBtn) return;
    settled = true;
    cleanup();
    onConfirm();
  });
  panel.addEventListener("focusout", onFocusOut);
  document.addEventListener("keydown", onKey, true);
  document.addEventListener("pointerdown", onPointer, true);
  window.addEventListener("hashchange", onHash);
  activeShowTooCancel = doCancel;

  if (slot) slot.replaceChildren(panel);
  else host.prepend(panel);
  cancelBtn.focus();
}

function setShellChrome(visible) {
  document.getElementById("bar").hidden = !visible;
  const sb = document.getElementById("sidebar");
  const sh = document.getElementById("shell");
  if (sb) sb.hidden = !visible;
  if (sh) sh.classList.toggle("no-sidebar", !visible);
}

/**
 * Privacy-safe HUD status pills: strictly derived from S (already tier-scoped by the server). Zero prices/values/grades/serials/certs/places.
 * "The owner at the laptop" is the owner on this computer, not a paired phone and not the owner's passcode from another device
 * (src/serve/server.ts:160). Only that session is sent the private records (src/serve/server.ts:166), so only it may show a private count.
 */
const ownerAtLaptop = () => S.tier === "owner" && S.here !== false && S.device !== true;
function updateHud() {
  const box = document.getElementById("hud-pills");
  if (!box || !S) return;
  const pills = [];
  const tierLabels = { owner: "Owner", family: "Family", operator: "Operator", appraiser: "Appraiser" };
  const roleClass = S.tier === "owner" ? "role-owner" : S.tier === "family" ? "role-family" : "role-operator";
  pills.push(h("span", { class: `hud-pill ${roleClass}`, id: "hud-role" }, mwIcon("user"), tierLabels[S.tier] ?? S.tier));

  const items = (S.records ?? []).filter(isItem);
  const priv = items.filter((r) => (r.visibility ?? "private") === "private").length;
  // Private records are held back from this session: the owner away from the laptop is sent a stub instead (src/serve/server.ts:426, 511).
  const heldBack = S.here === false || S.device === true || !!S.privateStub;

  if (S.vault?.present) {
    if (S.tier === "owner" && !ownerAtLaptop()) {
      pills.push(h("span", { class: "hud-pill priv", id: "hud-vault" }, mwIcon("lock"), "Private details open only at the laptop"));
    } else if ((S.tier === "owner" || S.tier === "family") && S.vault.unlocked === true) {
      pills.push(h("span", { class: "hud-pill good", id: "hud-vault" }, mwIcon("unlock"), "Private register unlocked"));
    } else if (S.tier === "owner" || S.tier === "family") {
      pills.push(h("span", { class: "hud-pill priv", id: "hud-vault" }, mwIcon("lock"), "Private register locked"));
    } else if (S.tier === "operator") {
      // The operator never reaches the register (src/serve/server.ts:824-830); private records show only when the owner allowed it (src/serve/server.ts:166).
      pills.push(priv > 0
        ? h("span", { class: "hud-pill priv", id: "hud-vault" }, mwIcon("shield"), "Private records shown · values & locations hidden")
        : h("span", { class: "hud-pill priv", id: "hud-vault" }, mwIcon("shield"), "Values & locations hidden"));
    }
  }

  if (S.tier !== "appraiser") {
    const pub = items.filter((r) => (r.visibility ?? "private") !== "private").length;
    if (S.collector || items.length > 0) {
      pills.push(h("span", { class: "hud-pill good", id: "hud-public-count" }, mwIcon("globe"), `${pub} public`));
      // The private count only where this session is sent the private records: the owner at the laptop, or another tier that can already list them (priv > 0).
      if (S.tier === "owner" ? ownerAtLaptop() && !heldBack : priv > 0) {
        pills.push(h("span", { class: "hud-pill priv", id: "hud-private-count" }, mwIcon("lock"), `${priv} private`));
      } else if (S.tier === "owner" && heldBack) {
        pills.push(h("span", { class: "hud-pill priv", id: "hud-private-note" }, mwIcon("lock"), "Private count shown only at the laptop"));
      }
    }
    if (S.tier === "owner" && ownerAtLaptop()) {
      if (S.vault?.lastBackup) pills.push(h("span", { class: "hud-pill good", id: "hud-backup" }, mwIcon("check"), `Backup ${S.vault.lastBackup.slice(0, 10)}`));
      else pills.push(h("a", { href: "#/register", class: "hud-pill warn", id: "hud-backup" }, mwIcon("alert"), "No backup yet"));
    } else if (S.tier === "owner") {
      if (S.vault?.lastBackup) pills.push(h("span", { class: "hud-pill good", id: "hud-backup" }, mwIcon("check"), `Backup ${S.vault.lastBackup.slice(0, 10)}`));
    } else if (S.tier === "operator" && !S.vault?.lastBackup) {
      pills.push(h("span", { class: "hud-pill warn", id: "hud-backup" }, mwIcon("alert"), "Backup: ask owner"));
    }
    const g = S.git;
    if (g) {
      const syncLabel = !g.remote ? "GitHub: Not connected" : g.ahead ? `GitHub: ${g.ahead} to send` : "GitHub: Synced";
      pills.push(h("a", { href: "#/sync", class: "hud-pill", id: "hud-sync" }, mwIcon("git"), syncLabel));
    }
    if (S.check) {
      pills.push(h("a", { href: "#/check", class: `hud-pill ${S.check.ok ? "good" : "bad"}`, id: "hud-check" }, mwIcon(S.check.ok ? "check" : "alert"), S.check.ok ? "Check: OK" : "Check: problems"));
    }
  }
  box.replaceChildren(...pills);
}

async function call(path, body, { method = body === undefined ? "GET" : "POST", timeoutMs: asked = 60000 } = {}) {
  const timeoutMs = globalThis.mwCallTimeoutMs ?? asked; // a test shortens it
  // No request may sit silent for ever: when Museumwright does not answer, say so in plain words and give the button back.
  let res;
  try {
    res = await fetch(`/desk/api/${path}`, {
      method,
      headers: method === "GET" ? {} : { "content-type": "application/json", "x-mw-desk": "1" },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const slow = e?.name === "TimeoutError";
    return { status: 0, ok: false, refusal: slow ? `Museumwright did not answer in ${Math.round(timeoutMs / 1000)} seconds. It may be busy, or its window may have closed: check that the program is still running, then try again. If this was a change, look before you repeat it.` : "Museumwright could not be reached. Check that the program is still running on this computer, then try again." };
  }
  const data = await res.json().catch(() => ({ ok: false, refusal: `The server answered ${res.status}.` }));
  // The notes gate (Shuck, 2026-12-21): remember what was asked, so the owner's explicit "publish anyway" can ask it again with the override.
  if (data?.noteGate && method !== "GET") data.retry = { path, body: { ...(body ?? {}), preview: false, noteOverride: true } };
  // Signed out underneath (a restart, an expired session): back to the gate.
  if (res.status === 401 && path !== "state") {
    S = null;
    refresh();
  }
  return { status: res.status, ...data };
}

function say(result) {
  notice.hidden = false;
  if (result.ok === false || result.refusal) {
    notice.className = "bad";
    const msg = result.refusal ?? "That didn't work.";
    notice.textContent = msg;
    // A refusal that points at the tools update has nowhere to go from here: put the way there in the notice.
    if (/publishing tools are older/.test(msg)) notice.append(" ", h("a", { href: "#/both-stand" }, "Update them now"));
    // Fix 1: Only when the server itself reports restoring from a backup (owner at laptop; src/notegate.ts:29, src/serve/server.ts:615,676,678), offer a link to Register. Never invent causes or add detail for generic UNREADABLE.
    if (S && ownerAtLaptop() && /Restore (?:it|them|that file|from a backup)/i.test(msg)) notice.append(" ", h("a", { href: "#/register" }, "Open Private register"));
    // Fix 2: Only when the vault exists (src/serve/server.ts:1482) and the owner passcode was rejected, point to the verified recovery path (desk/desk.js:231-244, src/serve/server.ts:1480-1488).
    if (msg === "That isn't the owner passcode." && S?.vault?.present) notice.append(" If you lost your passcode, sign out and use your recovery code on the sign-in screen.");
    // Only offered to the owner at the laptop (the box sends the label only then); never a default, and logged by the box.
    if (result.noteGate && result.overrideLabel && result.retry) notice.append(" ", h("button", { type: "button", class: "danger", id: "note-override", onclick: async (e) => {
      const done = busy(e.currentTarget, "Publishing…");
      const r = await call(result.retry.path, result.retry.body);
      done();
      say(r);
      if (r.ok !== false && !r.refusal) await refresh(false);
    } }, result.overrideLabel));
  } else {
    notice.className = "ok";
    notice.textContent = [result.summary, result.commit ? `committed ${result.commit}` : ""].filter(Boolean).join(" · ") || "Done.";
  }
  notice.scrollIntoView({ block: "nearest" });
}

const busy = (button, label = "Working…") => {
  const was = button.textContent;
  button.disabled = true;
  button.textContent = label;
  return () => {
    button.disabled = false;
    button.textContent = was;
  };
};

/**
 * MW-DEFECT-003: while a backup is sealed, the button shows how far it has got (the box keeps answering while it works).
 * Returns the function that stops showing it.
 */
const backupProgress = (button) => {
  const t = setInterval(async () => {
    const p = await fetch("/desk/api/backup-progress", { credentials: "same-origin" }).then((r) => r.json()).catch(() => null);
    if (p?.working && p.total > 0) button.textContent = `Sealing… ${Math.min(99, Math.floor((p.done * 100) / p.total))}%`;
  }, 700);
  return () => clearInterval(t);
};

/** The name, marked where the span spells it. */
function highlighted(text, name) {
  if (text === null || text === undefined) return h("span", { class: "quiet" }, "(the span isn't in the museum)");
  if (!text) return h("span", { class: "quiet" }, "(empty)");
  const at = name ? text.indexOf(name) : -1;
  if (at < 0) return text;
  return [text.slice(0, at), h("mark", {}, name), text.slice(at + name.length)];
}

/** Several quotes marked in one text, in the order they appear. */
function markAll(text, quotes) {
  if (!text) return h("span", { class: "quiet" }, "(the span isn't in the museum)");
  const hits = quotes.map((q) => [text.indexOf(q), q]).filter(([i]) => i >= 0).sort((a, b) => a[0] - b[0]);
  const out = [];
  let at = 0;
  for (const [i, q] of hits) {
    if (i < at) continue;
    out.push(text.slice(at, i), h("mark", {}, q));
    at = i + q.length;
  }
  out.push(text.slice(at));
  return out;
}

/** Lines added and removed, by the longest common run: what the repository will say. */
function lineDiff(before, after) {
  const a = before === null ? [] : before.split("\n");
  const b = after.split("\n");
  const n = a.length, m = b.length;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) out.push([" ", a[i++]]), j++;
    else if (L[i + 1][j] >= L[i][j + 1]) out.push(["-", a[i++]]);
    else out.push(["+", b[j++]]);
  }
  while (i < n) out.push(["-", a[i++]]);
  while (j < m) out.push(["+", b[j++]]);
  return out.filter(([, l], k, all) => !(k === all.length - 1 && l === ""));
}

function diffView(diff) {
  return diff.map((d) =>
    h("div", { class: "diff" }, h("div", { class: "path mono" }, d.before === null ? `new file: ${d.path}` : d.path),
      h("pre", {}, lineDiff(d.before, d.after).map(([t, l]) => h("span", { class: `l${t === "+" ? " add" : t === "-" ? " del" : ""}` }, `${t} ${l}`)))),
  );
}

/** Changes to the museum's own machinery are not text the owner reads line by line: say what changes in words, and keep the exact lines one click away. */
const PLAIN_PREVIEW = new Set(["tools-update", "both-stand-seal-move", "both-stand-migrate", "uploads-move"]);
function plainDiff(diff) {
  const fresh = diff.filter((d) => d.before === null).length;
  return [
    h("p", {}, `${diff.length} file${diff.length === 1 ? "" : "s"} will be written${fresh ? `, ${fresh} of them new` : ""}. Nothing else changes, and your records are not touched.`),
    h("ul", { class: "plan-list" }, diff.slice(0, 30).map((d) => h("li", {}, h("span", { class: "mono" }, d.path), h("span", { class: "meta" }, d.before === null ? " · new" : " · replaced with the newer version")))),
    diff.length > 30 ? h("p", { class: "meta" }, `and ${diff.length - 30} more`) : null,
    h("details", {}, h("summary", {}, "Show the exact lines (for someone who maintains the museum)"), ...diffView(diff)),
  ];
}

/**
 * Preview, then write: the change is shown in `slot`; "Write it" sends the
 * same request without `preview` and the check has the last word.
 */
async function previewThenWrite(slot, path, body, button) {
  const done = busy(button, "Reading…");
  const p = await call(path, { ...body, preview: true });
  done();
  slot.replaceChildren();
  if (p.ok === false || p.refusal) return slot.append(h("div", { class: "refusal" }, p.refusal));
  const write = h("button", { type: "button", class: "primary", onclick: async () => {
    const d = busy(write, "Writing…");
    const r = await call(path, body);
    d();
    say(r);
    if (r.ok !== false) await refresh();
    else slot.append(h("div", { class: "refusal" }, r.refusal));
  } }, "Write it");
  slot.append(h("p", { class: "meta" }, p.summary), p.warning ? h("p", { class: "warn", id: "cant-undo" }, p.warning) : null, path === "apply" ? h("p", { class: "warn", id: "apply-warning" }, "This changes the record's own text. The old wording stays in the museum's history, and anything pushed to GitHub keeps both.") : null, ...(PLAIN_PREVIEW.has(path) ? plainDiff(p.diff) : diffView(p.diff)), h("div", { class: "actions" }, write, h("button", { type: "button", onclick: () => slot.replaceChildren() }, "Cancel")));
}

/* ── the gate ─────────────────────────────────────────────────── */

function gate(configured) {
  setShellChrome(false);
  if (!configured) {
    call("first-run").then((fr) => {
      if (fr.app) return view.replaceChildren(wizard(fr));
      gateForm(configured);
    });
    return;
  }
  gateForm(configured);
}

function gateForm(configured) {
  const form = h("form", { class: "card" },
    configured
      ? [h("h1", {}, "Sign in to the desk"), h("p", { class: "quiet" }, "Visitors see the museum; the desk is the curator's.")]
      : [h("h1", {}, "Set up the desk"), h("p", { class: "quiet" }, "The server printed a setup code in its console when it started. Type it here once, with the passcode the desk will ask for from now on.")],
    configured ? null : h("label", { class: "field" }, h("span", {}, "Setup code"), h("input", { type: "text", name: "code", autocomplete: "off", required: true })),
    h("label", { class: "field" }, h("span", {}, configured ? "Passcode" : "Choose a passcode (eight characters or more)"), h("input", { type: "password", name: "passcode", autocomplete: configured ? "current-password" : "new-password", required: true })),
    h("label", { class: "field" }, h("span", {}, "Your name (decisions are recorded under it)"), h("input", { type: "text", name: "name", autocomplete: "name", required: true, value: localStorageGet("mw-name") })),
    h("div", { class: "actions" }, h("button", { type: "submit", class: "primary" }, configured ? "Sign in" : "Set up")),
  );
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(form);
    localStorageSet("mw-name", f.get("name"));
    const r = await call(configured ? "login" : "setup", Object.fromEntries(f));
    if (r.ok === false) return say(r);
    notice.hidden = true;
    if (r.recovery) return view.replaceChildren(h("h1", {}, "One thing before you start"), recoveryCard(r.recovery, () => refresh()));
    await refresh();
    if (r.warning) say({ ok: false, refusal: r.warning });
  });
  view.className = "narrow";
  const recover = configured ? h("details", { class: "card" }, h("summary", {}, "Lost your passcode? Use your recovery code"),
    h("p", { class: "meta" }, "The recovery code printed when the private register was turned on opens it again and sets a new passcode."),
    h("form", { class: "recover" },
      h("label", { class: "field" }, h("span", {}, "Recovery code"), h("input", { type: "text", name: "code", autocomplete: "off", required: true })),
      h("label", { class: "field" }, h("span", {}, "A new one to sign in with (eight characters or more)"), h("input", { type: "password", name: "passcode", autocomplete: "new-password", required: true })),
      h("label", { class: "field" }, h("span", {}, "Name to record in the log"), h("input", { type: "text", name: "name", required: true })),
      h("button", { type: "submit" }, "Recover"))) : null;
  recover?.querySelector("form").addEventListener("submit", async (e) => {
    e.preventDefault();
    const r = await call("recover", Object.fromEntries(new FormData(e.target)));
    if (r.ok === false) return say(r);
    notice.hidden = true;
    await refresh();
  });
  view.replaceChildren(form, recover);
  if (window.PublicKeyCredential) {
    kv("get", "device").then((d) => {
      if (!d) return;
      const b = h("button", { type: "button", class: "primary big", id: "fingerprint", onclick: () => phoneSignIn() }, "Sign in with fingerprint");
      view.prepend(h("div", { class: "card" }, h("h1", {}, "Welcome back"), h("p", { class: "meta" }, "This phone is paired."), h("div", { class: "actions" }, b)));
    }).catch(() => {});
  }
}

function localStorageGet(k) {
  try { return localStorage.getItem(k) ?? ""; } catch { return ""; }
}
function localStorageSet(k, v) {
  try { localStorage.setItem(k, v); } catch { /* a private window: fine */ }
}

/* ── creating the museum ──────────────────────────────────────── */

function create() {
  const fresh = h("form", { class: "card" },
    h("h2", {}, "Start a new museum"),
    h("p", { class: "meta" }, "Generated from the Museumwright structure: empty, correct, checked. Its history starts on this box."),
    h("label", { class: "field" }, h("span", {}, "Name"), h("input", { type: "text", name: "name", required: true, placeholder: "The Mill Museum" })),
    h("label", { class: "field" }, h("span", {}, "Title, if different"), h("input", { type: "text", name: "title" })),
    h("label", { class: "field" }, h("span", {}, "GitHub repository for it, if any (owner/name)"), h("input", { type: "text", name: "repo", placeholder: "you/mill-museum" })),
    h("div", { class: "actions" }, h("button", { type: "submit", class: "primary" }, "Create the museum")),
  );
  fresh.addEventListener("submit", async (e) => {
    e.preventDefault();
    const b = e.submitter;
    const done = busy(b, "Creating…");
    const r = await call("create", { mode: "new", ...Object.fromEntries(new FormData(fresh)) });
    done();
    say(r);
    if (r.ok !== false) await refresh();
  });
  const clone = h("form", { class: "card" },
    h("h2", {}, "Bring one from GitHub"),
    h("p", { class: "meta" }, "A museum repository made with mw (needs the web, once)."),
    h("label", { class: "field" }, h("span", {}, "Repository (owner/name, or a git URL)"), h("input", { type: "text", name: "repo", required: true })),
    h("label", { class: "field" }, h("span", {}, "Token, for a private repository or to push later"), h("input", { type: "password", name: "token", autocomplete: "off" })),
    h("div", { class: "actions" }, h("button", { type: "submit" }, "Bring it here")),
  );
  clone.addEventListener("submit", async (e) => {
    e.preventDefault();
    const done = busy(e.submitter, "Cloning…");
    const r = await call("create", { mode: "clone", ...Object.fromEntries(new FormData(clone)) });
    done();
    say(r);
    if (r.ok !== false) await refresh();
  });
  return [h("h1", {}, "No museum here yet"), h("p", { class: "quiet" }, `It will live in ${S.path}.`), h("div", { class: "grid2" }, fresh, clone)];
}

/* ── the queue: the home screen ───────────────────────────────── */

const KIND_WORDS = { text: "Wording fix", name: "Name", contradiction: "Disagreement", question: "Question", gap: "Gap", link: "Link", duplicate: "Possible duplicate" };
const STATUS_WORDS = { proposed: "Waiting", accepted: "Kept", held: "Held back", rejected: "Rejected", applied: "Applied" };

function queue() {
  // Waiting: undecided, and accepted text corrections not yet applied.
  const waiting = (q) => q.status === "proposed" || (q.status === "accepted" && ((q.kind ?? "text") === "text" || q.kind === "duplicate"));
  const groups = { proposed: waiting, held: (q) => q.status === "held", decided: (q) => !waiting(q) && q.status !== "held" };
  let rows = S.queue.filter(groups[queueFilter]);
  const allRows = rows;
  const grouped = queueMode === "names" && queueFilter !== "decided" && rows.some((q) => q.kind === "name");
  if (grouped) rows = rows.filter((q) => q.kind !== "name"); // the names are decided by name, below; everything else stays one card each
  const tabs = h("div", { class: "tabs" }, Object.keys(groups).map((g) =>
    h("button", { type: "button", "aria-pressed": String(queueFilter === g), onclick: () => { queueFilter = g; render(); } },
      `${g === "proposed" ? "Waiting" : g === "held" ? "Held back" : "Decided"} (${S.queue.filter(groups[g]).length})`)));
  const bulkSlot = h("div");
  const selected = new Set();
  const holdBtn = h("button", { type: "button", id: "bulk-hold", disabled: true, onclick: (e) => selected.size && previewThenWrite(bulkSlot, "decide", { ids: [...selected], status: "held" }, e.currentTarget) }, "Hold back");
  const rejectBtn = h("button", { type: "button", class: "danger", id: "bulk-reject", disabled: true, onclick: (e) => selected.size && previewThenWrite(bulkSlot, "decide", { ids: [...selected], status: "rejected" }, e.currentTarget) }, "Reject");
  const syncBulk = () => { holdBtn.disabled = rejectBtn.disabled = !selected.size; holdBtn.textContent = selected.size ? `Hold back ${selected.size}` : "Hold back"; keepBtn.disabled = !rows.some((q) => selected.has(q.id) && q.kind === "name" && q.holds && q.status === "proposed"); keepBtn.textContent = selected.size ? `Keep names (${rows.filter((q) => selected.has(q.id) && q.kind === "name" && q.holds && q.status === "proposed").length})` : "Keep names"; rejectBtn.textContent = selected.size ? `Reject ${selected.size}` : "Reject"; };
  const keepBtn = h("button", { type: "button", class: "primary", id: "bulk-keep", disabled: true, onclick: () => bulkKeepNames() }, "Keep names");
  const selAll = h("input", { type: "checkbox", id: "select-all", "aria-label": "Select every row shown" });
  const count = h("span", { class: "meta", id: "queue-shown" });
  const bulk = h("div", { class: "bulkbar", id: "bulk-bar" }, h("label", { class: "check" }, selAll, "Select all shown"), count, h("span", { class: "actions" }, keepBtn, holdBtn, rejectBtn));
  /** Keep every selected name that holds as a new entity of its proposed kind, one at a time, saying what was skipped. Names spelled the same as one already taken are left for you to merge by hand. */
  const bulkKeepNames = async () => {
    const picked = rows.filter((q) => selected.has(q.id) && q.kind === "name" && q.holds && q.status === "proposed");
    const seen = new Set(S.entities.flatMap((e) => [e.label, ...(e.aliases ?? []).map((a) => a.name)]).map((x) => x.toLowerCase()));
    const todo = [], skipped = [];
    for (const q of picked) { const k = q.proposed_text.toLowerCase(); if (seen.has(k)) skipped.push(q); else { seen.add(k); todo.push(q); } }
    bulkSlot.replaceChildren();
    if (!todo.length) return bulkSlot.append(h("div", { class: "refusal" }, "Nothing selected can be kept in one go: bulk keep takes names that hold, are waiting, and aren't spelled like one the museum already has. Keep those one at a time."));
    const go = h("button", { type: "button", class: "primary", onclick: async () => {
      go.disabled = true; let done = 0, failed = "";
      for (const q of todo) {
        const r = await call("keep", { id: q.id, as: { mode: "new", label: q.proposed_text, kind: q.entity_kind ?? "person" } });
        if (r.ok === false) { failed = `${q.proposed_text}: ${r.refusal}`; break; }
        done++;
      }
      say(failed ? { ok: false, refusal: `Kept ${done} of ${todo.length}. Stopped at ${failed}` } : { ok: true, summary: `Kept ${done} name${done === 1 ? "" : "s"} as new entities.${skipped.length ? ` ${skipped.length} left for you: spelled like one the museum already has.` : ""}` });
      await refresh();
    } }, `Keep ${todo.length} as new entit${todo.length === 1 ? "y" : "ies"}`);
    bulkSlot.append(h("p", { class: "meta" }, `${todo.length} name${todo.length === 1 ? "" : "s"} will be kept, each as a new entity of the kind noticed (${[...new Set(todo.map((q) => q.entity_kind ?? "person"))].join(", ")}), each its own entry in the museum's history.${skipped.length ? ` ${skipped.length} skipped: already spelled that way in the museum.` : ""}`), h("ul", {}, todo.slice(0, 12).map((q) => h("li", {}, q.proposed_text)), todo.length > 12 ? h("li", {}, `and ${todo.length - 12} more`) : null), go, " ", h("button", { type: "button", onclick: () => bulkSlot.replaceChildren() }, "Cancel"));
  };
  const keyOf = (q) => q.kind ?? "text";
  const textOf = (q) => [q.proposed_text, q.span?.text, q.reason, q.span?.recordTitle, q.span?.record, q.id, q.entity_kind, (q.cites ?? []).map((c) => c.quote)].flat().filter(Boolean).join(" ").toLowerCase();
  const search = h("input", { type: "search", id: "queue-search", placeholder: "Search the queue", "aria-label": "Search the queue", value: queueSearch, oninput: (e) => { queueSearch = e.target.value; applyFilter(); } });
  const kinds = [...new Set(rows.map(keyOf))];
  const kindSel = h("select", { id: "queue-kind", "aria-label": "Show one kind", onchange: (e) => { queueKind = e.target.value; applyFilter(); } },
    h("option", { value: "" }, `All kinds (${rows.length})`), kinds.map((k) => h("option", { value: k, selected: k === queueKind }, `${KIND_WORDS[k] ?? k} (${rows.filter((q) => keyOf(q) === k).length})`)));
  const groupSel = h("select", { id: "queue-group", "aria-label": "Group by", onchange: (e) => { queueGroup = e.target.value; render(); } },
    [["none", "No grouping"], ["kind", "Group by kind"], ["record", "Group by record"]].map(([v, t]) => h("option", { value: v, selected: v === queueGroup }, t)));
  const tools = h("div", { class: "queue-tools" }, search, kindSel, groupSel);
  const applyFilter = () => {
    const needle = queueSearch.trim().toLowerCase();
    let shown = 0;
    for (const a of document.querySelectorAll("#queue-list article.row")) {
      const ok = (!needle || a.dataset.text.includes(needle)) && (!queueKind || a.dataset.kind === queueKind);
      a.hidden = !ok;
      if (ok) shown++;
      else { const cb = a.querySelector("input[type=checkbox]"); if (cb?.checked) { cb.checked = false; selected.delete(a.id); } }
    }
    for (const g of document.querySelectorAll("#queue-list .qgroup")) g.hidden = ![...g.querySelectorAll("article.row")].some((a) => !a.hidden);
    count.textContent = `${shown} of ${rows.length} shown`;
    selAll.checked = false;
    syncBulk();
  };
  selAll.addEventListener("change", () => {
    for (const a of document.querySelectorAll("#queue-list article.row:not([hidden])")) { const cb = a.querySelector("input[type=checkbox]"); if (cb) { cb.checked = selAll.checked; selAll.checked ? selected.add(a.id) : selected.delete(a.id); } }
    syncBulk();
  });
  const list = rows.map((q) => {
    const slot = h("div");
    const box = h("input", { type: "checkbox", "aria-label": `Select ${q.proposed_text}`, onchange: (e) => { e.target.checked ? selected.add(q.id) : selected.delete(q.id); syncBulk(); } });
    const open = q.status === "proposed" || q.status === "held";
    const src = q.source ?? {};
    return h("article", { class: "row", id: q.id, "data-text": textOf(q), "data-kind": keyOf(q) },
      open ? box : h("span"),
      h("div", {},
        h("div", {}, h("span", { class: "name" }, q.proposed_text), q.entity_kind ? h("span", { class: "chip" }, q.entity_kind) : null, h("span", { class: "chip", "data-kind": q.kind ?? "text" }, KIND_WORDS[q.kind ?? "text"] ?? q.kind),
          h("span", { class: `chip${q.status === "accepted" ? " good" : q.status === "rejected" ? " bad" : ""}`, "data-status": q.status }, STATUS_WORDS[q.status] ?? q.status)),
        NEW_KINDS.includes(q.kind)
          ? kindBody(q)
          : q.kind === "name"
          ? h("blockquote", { class: "span" }, highlighted(q.span.text, q.proposed_text))
          : [h("div", { class: "meta" }, q.status === "applied" ? "Read before" : "Reads now"), h("blockquote", { class: "span" }, q.status === "applied" ? q.original_text : q.span.text ?? "(the span isn't in the museum)"),
             h("div", { class: "meta" }, q.status === "applied" ? "Reads now" : "Should read"), h("blockquote", { class: "span" }, q.proposed_text),
             h("div", { class: "meta" }, `Why: ${q.reason}`)],
        NEW_KINDS.includes(q.kind)
          ? h("div", { class: "meta" }, `${q.id} · Noticed by ${q.proposed_by}${src.model ? ` with ${src.model}` : ""} on ${q.date}`, q.decided_by ? ` · ${q.status} by ${q.decided_by} on ${q.decided_on}` : "")
          : h("div", { class: "meta" }, `${q.span.kind === "caption" ? "Caption of" : "Passage of"} `, h("a", { href: `#/records/${q.span.record}` }, q.span.recordTitle ?? q.span.record), ` (${q.span.key}) · ${q.id} · noticed by ${q.proposed_by}${src.model ? ` with ${src.model}` : ""} on ${q.date}`,
          q.decided_by ? ` · ${q.status} by ${q.decided_by} on ${q.decided_on}` : ""),
        NEW_KINDS.includes(q.kind) && !q.holds ? h("div", { class: "refusal" }, "A quotation here isn't in the passage it cites, word for word, so this can't be kept.") : null,
        NEW_KINDS.includes(q.kind) ? kindActions(q, slot, open) : null,
        q.kind === "name" && !q.holds ? h("div", { class: "refusal" }, `This name isn't spelled exactly this way in the passage (${q.span.key}), so it can't be kept. Edit it to match, or reject it.`) : null,
        (q.kind ?? "text") === "text" && (open || q.status === "accepted")
          ? h("div", { class: "actions" },
              q.status === "accepted"
                ? h("button", { type: "button", class: "primary", onclick: (e) => previewThenWrite(slot, "apply", { id: q.id }, e.currentTarget) }, "Apply it…")
                : h("button", { type: "button", class: "primary", onclick: (e) => previewThenWrite(slot, "decide", { ids: [q.id], status: "accepted" }, e.currentTarget) }, "Accept…"),
              q.status === "proposed" ? h("button", { type: "button", onclick: (e) => previewThenWrite(slot, "decide", { ids: [q.id], status: "held" }, e.currentTarget) }, "Hold back") : null,
              q.status !== "accepted" ? h("button", { type: "button", class: "danger", onclick: (e) => previewThenWrite(slot, "decide", { ids: [q.id], status: "rejected" }, e.currentTarget) }, "Reject") : null)
          : null,
        open && q.kind === "name"
          ? h("div", { class: "actions" },
              h("button", { type: "button", class: "primary", disabled: !q.holds, onclick: () => keepPanel(slot, q) }, "Keep…"),
              q.status === "proposed" ? h("button", { type: "button", onclick: (e) => previewThenWrite(slot, "decide", { ids: [q.id], status: "held" }, e.currentTarget) }, "Hold back") : null,
              h("button", { type: "button", class: "danger", onclick: (e) => previewThenWrite(slot, "decide", { ids: [q.id], status: "rejected" }, e.currentTarget) }, "Reject"))
          : null,
        slot,
      ),
    );
  });
  return [
    h("h1", {}, "Queue"),
    facesNote(),
    h("p", { class: "quiet" }, "What the machine noticed, each cited in the words that say it: names, contradictions, questions, gaps, duplicates, links; and corrections to the text. The machine proposes; you keep or hold back. Nothing here reaches the museum's visitors."),
    tabs,
    undoBanner(),
    queueFilter !== "decided" && allRows.some((q) => q.kind === "name") ? h("p", { class: "actions" }, h("button", { type: "button", id: "queue-mode", onclick: () => { queueMode = queueMode === "names" ? "all" : "names"; render(); } }, queueMode === "names" ? "Show one card per proposal" : "Group the names")) : null,
    grouped ? namesView(allRows) : null,
    grouped && rows.length ? h("h2", {}, `Everything else (${rows.length})`) : null,
    rows.length ? tools : null,
    queueFilter === "decided" || !rows.length ? null : [bulk, bulkSlot],
    rows.length ? (() => {
      const box = h("div", { id: "queue-list" });
      if (queueGroup === "none") box.append(...list);
      else {
        const label = (q) => queueGroup === "kind" ? (KIND_WORDS[keyOf(q)] ?? keyOf(q)) : (q.span?.recordTitle ?? q.span?.record ?? (q.cites?.[0]?.recordTitle ?? q.cites?.[0]?.record) ?? "Other");
        const names = [...new Set(rows.map(label))].sort((a, b) => a.localeCompare(b));
        for (const n of names) box.append(h("section", { class: "qgroup" }, h("h3", {}, `${n} (${rows.filter((q) => label(q) === n).length})`), ...list.filter((_, i) => label(rows[i]) === n)));
      }
      queueMicrotask(applyFilter);
      return box;
    })() : grouped ? null : h("p", { class: "quiet" }, queueFilter === "proposed" ? "Nothing is waiting. Add a page or files, with names proposed, to fill the queue." : "Nothing here."),
  ];
}

/* ── the queue, one card per name (Shuck's ruling, 2026-12-19) ──────────
 * The machine proposes; this only arranges what it proposed so each name is decided once. Nothing is kept, merged,
 * held or dismissed without a list of exactly what will happen, and every batch can be put back exactly. */

const localDay = (iso) => { const t = Date.parse(iso); return Number.isNaN(t) ? String(iso ?? "") : new Date(String(iso).length <= 10 ? `${iso}T12:00:00` : t).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" }); };
/** A moment in this computer's own time, with the zone named: the museum keeps these in UTC, and a bare "14:05" means nothing until you know which. */
const localTime = (iso) => { const t = Date.parse(iso); return Number.isNaN(t) ? String(iso ?? "") : new Date(t).toLocaleString(undefined, { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", timeZoneName: "short" }); };
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const MEANINGS = { place: "the place", aircraft: "the aircraft", sport: "the sport (football)", unsure: "not clear", one: "" };

function undoBanner() {
  return nq.undo ? h("div", { class: "card ok-card", id: "names-undo" }, h("p", {}, `Done: ${nq.undo.summary} (${plural(nq.undo.done, "mention", "mentions")}).`), h("div", { class: "actions" },
    h("button", { type: "button", id: "undo-batch", onclick: async (e) => { const d = busy(e.currentTarget, "Putting back…"); const r = await call("queue-undo", { before: nq.undo.before }); d(); if (r.ok !== false) nq.undo = null; say(r.ok === false ? r : { ok: true, summary: "Put back exactly as it was." }); await refresh(); } }, "Undo, exactly"),
    h("button", { type: "button", class: "link", onclick: () => { nq.undo = null; render(); } }, "Dismiss this"))) : null;
}

function namesView(allRows) {
  const Q = globalThis.MWQueue;
  const names = allRows.filter((q) => q.kind === "name");
  const sum = Q.summary(allRows);
  const slotTop = h("div", { id: "names-slot" });
  const isOdd = (q) => Q.notNameReasons(q.proposed_text).length > 0 && !nq.forced?.has(q.id);
  const odd = names.filter(isOdd);
  const all = Q.groupNames(names.filter((q) => !isOdd(q)));
  for (const g of all) { g.parts = Q.splitByMeaning(g, nq.moved); }
  const kindOf = (g) => nq.kinds[g.key] ?? g.kind;
  const view = all.filter((g) => Q.matches(g, nq.search) && (nq.filter === "all" || (nq.filter === "flagged" && g.flags.length) || (nq.filter === "split" && g.parts.length > 1) || (nq.filter === "repeated" && g.members.length > 1)));
  const where = new Map(view.map((g) => [g.key, Q.matchWhere(g, nq.search)]));
  // A name that is itself the search comes before one that only turns up in the words around other mentions.
  const byWhere = (a, b) => (where.get(a.key) === "name" ? 0 : 1) - (where.get(b.key) === "name" ? 0 : 1);
  const cmp = nq.sort === "az" ? (a, b) => a.label.localeCompare(b.label) : nq.sort === "newest" ? (a, b) => String(b.members.map((q) => q.date).sort().at(-1)).localeCompare(String(a.members.map((q) => q.date).sort().at(-1))) : (a, b) => b.members.length - a.members.length || a.label.localeCompare(b.label);
  const sorted = view.slice().sort((a, b) => (nq.search.trim() ? byWhere(a, b) : 0) || cmp(a, b));
  const PAGE = 25;
  const pages = Math.max(1, Math.ceil(sorted.length / PAGE));
  nq.page = Math.min(nq.page, pages - 1);
  const shown = sorted.slice(nq.page * PAGE, nq.page * PAGE + PAGE);
  const slotBulk = h("div");
  const redraw = () => render();

  /** What would be kept from this group: its checked variants' mentions, minus any unchecked one, whose span really spells it. */
  const itemsOf = (g, part) => {
    const mine = (part ? part.mentions.map((m) => m.q) : g.members).filter((q) => !nq.exclude.has(q.id));
    return { go: mine.filter((q) => q.holds), blocked: mine.filter((q) => !q.holds) };
  };
  const existingFor = (label) => S.entities.find((e) => e.label === label);

  const listOf = (items) => h("ul", { class: "plan-list" }, items.slice(0, 40).map((q) => h("li", {}, h("strong", {}, q.proposed_text), " in ", h("a", { href: `#/records/${q.span.record}` }, q.span.recordTitle ?? q.span.record), h("span", { class: "meta" }, ` · ${q.id}`))), items.length > 40 ? h("li", { class: "meta" }, `and ${items.length - 40} more`) : null);

  /** The one place a decision is made: the list of exactly what will happen, then a button. Nothing is sent before it is pressed. */
  const confirmPlan = (slot, plans, label) => {
    const before = S.git?.log?.[0]?.hash;
    slot.replaceChildren();
    const total = plans.reduce((n, p) => n + p.ids.length, 0);
    if (!total) return slot.append(h("div", { class: "refusal" }, "Nothing here can be decided: every mention is unchecked, or its passage doesn't spell the name this way."));
    const go = h("button", { type: "button", class: label.danger ? "danger" : "primary", onclick: async () => {
      go.disabled = true;
      let done = 0, failed = "";
      for (const p of plans) {
        const r = await call(p.path, p.body);
        if (r.ok === false) { failed = `${p.title}: ${r.refusal}`; break; }
        done += p.ids.length;
      }
      if (done) nq.undo = { before, done, summary: plans.length === 1 ? plans[0].title : `${plans.length} decisions` };
      nq.picked.clear();
      say(failed ? { ok: false, refusal: `Decided ${done} of ${total}. Stopped at ${failed}` } : { ok: true, summary: `${label.past} ${plural(done, "mention", "mentions")}.` });
      await refresh();
    } }, `${label.verb} ${plural(total, "mention", "mentions")}`);
    slot.append(h("div", { class: "panel plan" }, h("h4", {}, "This is exactly what will happen"),
      plans.map((p) => h("div", {}, h("p", {}, h("strong", {}, p.title)), p.detail ? h("p", { class: "meta" }, p.detail) : null, listOf(p.items), p.blocked?.length ? h("p", { class: "warn" }, `Not included: ${plural(p.blocked.length, "mention", "mentions")} whose passage doesn't spell the name this way (${[...new Set(p.blocked.map((q) => q.proposed_text))].slice(0, 5).join(", ")}).`) : null)),
      h("div", { class: "actions" }, go, h("button", { type: "button", onclick: () => slot.replaceChildren() }, "Cancel"))));
  };
  const keepPlan = (g, part) => {
    const { go, blocked } = itemsOf(g, part);
    const label = part ? (part.meaning === "one" ? g.label : g.label) : g.label;
    const kind = part ? (nq.kinds[`${g.key}/${part.meaning}`] ?? (part.meaning === "place" ? "place" : part.meaning === "aircraft" ? "organization" : kindOf(g))) : kindOf(g);
    const ex = existingFor(label);
    const spellings = [...new Set(go.map((q) => q.proposed_text))];
    return { path: "keep-group", ids: go.map((q) => q.id), items: go, blocked, title: `Keep “${label}” as ${ex ? `more names of the entity you already have (${ex.label}, ${ex.kind})` : `a new ${kind}`}`, detail: `${plural(go.length, "mention", "mentions")} in ${plural(new Set(go.map((q) => q.span.record)).size, "record", "records")}${spellings.length > 1 ? `; also spelled ${spellings.filter((x) => x !== label).map((x) => `“${x}”`).join(", ")}, kept as other names of it` : ""}.`, body: { ids: go.map((q) => q.id), as: ex ? { mode: "existing", entity: ex.id } : { mode: "new", label, kind } } };
  };
  const decidePlan = (g, status, part) => {
    const mine = itemsOf(g, part);
    const items = mine.go.concat(mine.blocked); // holding back or rejecting needs no spelling
    return { path: "decide", ids: items.map((q) => q.id), items, title: `${status === "held" ? "Hold back" : "Reject"} “${g.label}”`, detail: status === "held" ? "Kept in Held back, with no decision made." : "Marked rejected, a decision on the record, not a deletion.", body: { ids: items.map((q) => q.id), status } };
  };

  const card = (g) => {
    const slot = h("div");
    const split = g.parts.length > 1;
    const recs = new Set(g.members.map((q) => q.span?.record)).size;
    const pick = h("input", { type: "checkbox", "aria-label": `Select ${g.label}`, checked: nq.picked.has(g.key), disabled: split, onchange: (e) => { e.target.checked ? nq.picked.add(g.key) : nq.picked.delete(g.key); syncBar(); } });
    const kindSel = (value, onchange, id) => h("select", { "aria-label": "What kind of thing it is", id, onchange }, ["person", "family", "place", "organization", "event"].map((k) => h("option", { value: k, selected: k === value }, k)));
    const variants = g.variants.length > 1 ? h("div", { class: "variants" }, h("p", { class: "meta" }, "Spellings folded into this name (untick one to leave it out):"), g.variants.map((v) => h("label", { class: "check" },
      h("input", { type: "checkbox", checked: v.proposals.every((q) => !nq.exclude.has(q.id)), onchange: (e) => { for (const q of v.proposals) e.target.checked ? nq.exclude.delete(q.id) : nq.exclude.add(q.id); } }),
      `${v.text} (${v.proposals.length})`, v.folded === "same" ? "" : h("span", { class: "chip", title: "One letter different: proposed as the same name, for you to confirm" }, "a slip?")))) : null;
    const flags = g.flags.length ? h("div", { class: "flags" }, g.flags.map((f) => h("p", { class: "warn flag" }, `Kept separate: ${f.why}${/different surnames/.test(f.why) ? `. Found: ${f.other}` : ""}.`))) : null;
    const mentionRow = (m, part) => h("li", { class: "mention" },
      h("label", { class: "check" }, h("input", { type: "checkbox", checked: !nq.exclude.has(m.q.id), onchange: (e) => { e.target.checked ? nq.exclude.delete(m.q.id) : nq.exclude.add(m.q.id); } }),
        h("span", {}, highlighted(m.q.span?.text, m.q.proposed_text))),
      h("div", { class: "meta" }, h("a", { href: `#/records/${m.q.span?.record}` }, m.q.span?.recordTitle ?? m.q.span?.record), ` · ${m.q.id} · noticed ${localDay(m.q.date)}`, m.q.reason ? ` · ${m.q.reason}` : "", m.why ? ` · ${m.why}` : "", m.q.holds ? "" : " · its passage doesn't spell this name this way, so it can't be kept"),
      split ? h("select", { "aria-label": "Move this mention", onchange: (e) => { if (e.target.value) { nq.moved[m.q.id] = e.target.value; redraw(); } } }, h("option", { value: "" }, "Move to…"), [...new Set([...g.parts.map((p) => p.meaning), "place", "aircraft", "sport"])].filter((k) => k !== part.meaning && k !== "unsure" && k !== "one").map((k) => h("option", { value: k }, MEANINGS[k] ?? k))) : null);
    const act = (part) => h("div", { class: "actions" },
      h("button", { type: "button", class: "primary", "data-act": "keep", onclick: () => confirmPlan(slot, [keepPlan(g, part)], { verb: "Keep", past: "Kept" }) }, "Keep…"),
      h("button", { type: "button", "data-act": "hold", onclick: () => confirmPlan(slot, [decidePlan(g, "held", part)], { verb: "Hold back", past: "Held back" }) }, "Hold back…"),
      h("button", { type: "button", class: "danger", "data-act": "reject", onclick: () => confirmPlan(slot, [decidePlan(g, "rejected", part)], { verb: "Reject", past: "Rejected", danger: true }) }, "Reject…"));
    // Mentions nothing in the passage places: no Keep (it would have to guess which one it is), but they are never stuck. Move them, or decide they are not yet or not names.
    const unsureActs = (part) => h("div", { class: "actions", "data-unsure-actions": "1" },
      h("span", { class: "meta" }, "Not clear which. Move them to one above, or:"),
      h("select", { "aria-label": "Move all of these", onchange: (e) => { if (e.target.value) { for (const m of part.mentions) nq.moved[m.q.id] = e.target.value; redraw(); } } }, h("option", { value: "" }, "Move all to…"), g.parts.filter((p) => p.meaning !== "unsure" && p.meaning !== "one").map((p) => h("option", { value: p.meaning }, MEANINGS[p.meaning] ?? p.meaning))),
      h("button", { type: "button", "data-act": "hold", onclick: () => confirmPlan(slot, [decidePlan(g, "held", part)], { verb: "Hold back", past: "Held back" }) }, "Hold back…"),
      h("button", { type: "button", class: "danger", "data-act": "reject", onclick: () => confirmPlan(slot, [decidePlan(g, "rejected", part)], { verb: "Reject", past: "Rejected", danger: true }) }, "Reject…"));
    return h("article", { class: "card name-card", "data-group": g.key },
      h("div", { class: "head-row" }, split ? h("span") : pick, h("h3", {}, g.label), h("span", { class: "chip" }, `${plural(g.members.length, "mention", "mentions")} · ${plural(recs, "record", "records")}`), split ? h("span", { class: "chip", "data-split": "1" }, "means more than one thing") : null, where.get(g.key) === "passage" ? h("span", { class: "chip", "data-found-in": "passage", title: "None of this name's spellings match what you typed; the words are in the passages around its mentions." }, "found in the passages, not the name") : null),
      split ? null : h("label", { class: "field" }, h("span", { class: "meta" }, "It is a"), kindSel(kindOf(g), (e) => { nq.kinds[g.key] = e.target.value; })),
      variants, flags,
      g.parts.map((part) => h("section", { class: "part", "data-part": part.meaning },
        split ? h("h4", {}, `${MEANINGS[part.meaning] ?? part.meaning} (${part.mentions.length})`, h("span", { class: "meta" }, part.meaning === "unsure" ? " · you decide" : " · sorted by what the passages around them say")) : null,
        split && part.meaning !== "unsure" ? h("label", { class: "field" }, h("span", { class: "meta" }, "It is a"), kindSel(nq.kinds[`${g.key}/${part.meaning}`] ?? (part.meaning === "place" ? "place" : part.meaning === "aircraft" ? "organization" : kindOf(g)), (e) => { nq.kinds[`${g.key}/${part.meaning}`] = e.target.value; })) : null,
        h("details", { open: g.members.length <= 3 }, h("summary", {}, `Show the ${plural(part.mentions.length, "mention", "mentions")}`), h("ul", { class: "mentions" }, part.mentions.slice(0, 60).map((m) => mentionRow(m, part)), part.mentions.length > 60 ? h("li", { class: "meta" }, `and ${part.mentions.length - 60} more (all are included in what you decide)`) : null)),
        split && part.meaning === "unsure" ? unsureActs(part) : act(split ? part : undefined))),
      split ? null : null,
      slot);
  };

  // The bar that stays in view: act on every ticked name at once, still with a list.
  const picked = () => all.filter((g) => nq.picked.has(g.key) && g.parts.length === 1);
  const count = h("span", { class: "meta", id: "names-picked" });
  const bar = h("div", { class: "bulkbar", id: "names-bar" });
  const bulk = (kind) => () => {
    const gs = picked();
    const plans = kind === "keep" ? gs.map((g) => keepPlan(g)) : gs.map((g) => decidePlan(g, kind === "hold" ? "held" : "rejected"));
    confirmPlan(slotBulk, plans, kind === "keep" ? { verb: "Keep", past: "Kept" } : kind === "hold" ? { verb: "Hold back", past: "Held back" } : { verb: "Reject", past: "Rejected", danger: true });
  };
  const bKeep = h("button", { type: "button", class: "primary", id: "names-keep", onclick: bulk("keep") }, "Keep…");
  const bHold = h("button", { type: "button", id: "names-hold", onclick: bulk("hold") }, "Hold back…");
  const bReject = h("button", { type: "button", class: "danger", id: "names-reject", onclick: bulk("reject") }, "Reject…");
  const pageAll = h("input", { type: "checkbox", id: "names-select-page", "aria-label": "Select every name on this page", onchange: (e) => { for (const g of shown) if (g.parts.length === 1) e.target.checked ? nq.picked.add(g.key) : nq.picked.delete(g.key); for (const cb of document.querySelectorAll("#names-list .name-card > .head-row input[type=checkbox]")) if (!cb.disabled) cb.checked = e.target.checked; syncBar(); } });
  const syncBar = () => { const n = picked().length; count.textContent = n ? `${plural(n, "name", "names")} ticked, ${plural(picked().reduce((a, g) => a + g.members.length, 0), "mention", "mentions")}` : "Tick names to act on several at once"; bKeep.disabled = bHold.disabled = bReject.disabled = !n; };
  bar.append(h("label", { class: "check" }, pageAll, "Select this page"), count, h("span", { class: "actions" }, bKeep, bHold, bReject));
  queueMicrotask(syncBar);

  const oddCard = (q) => {
    const slot = h("div");
    return h("article", { class: "card", "data-odd": q.id },
      h("div", {}, h("strong", {}, q.proposed_text)),
      h("ul", { class: "meta" }, Q.notNameReasons(q.proposed_text).map((r) => h("li", {}, `Probably not a name: it ${r}.`))),
      h("div", { class: "meta" }, h("a", { href: `#/records/${q.span?.record}` }, q.span?.recordTitle ?? q.span?.record), ` · ${q.id}`),
      h("div", { class: "actions" },
        h("button", { type: "button", class: "danger", onclick: () => confirmPlan(slot, [{ path: "decide", ids: [q.id], items: [q], title: `Dismiss “${q.proposed_text}” as not a name`, detail: "Marked rejected, a decision on the record, not a deletion.", body: { ids: [q.id], status: "rejected" } }], { verb: "Dismiss", past: "Dismissed", danger: true }) }, "Dismiss…"),
        h("button", { type: "button", onclick: () => { (nq.forced ??= new Set()).add(q.id); redraw(); } }, "It is a name")), slot);
  };

  const search = h("input", { type: "search", id: "names-search", placeholder: "Search names, passages, records (a letter off is fine)", "aria-label": "Search the names", value: nq.search, oninput: (e) => { nq.search = e.target.value; nq.page = 0; clearTimeout(search.t); search.t = setTimeout(() => { redraw(); const el = document.getElementById("names-search"); el?.focus(); el?.setSelectionRange(el.value.length, el.value.length); }, 250); } });
  const opt = (v, t, cur) => h("option", { value: v, selected: v === cur }, t);
  const sortSel = h("select", { id: "names-sort", "aria-label": "Sort", onchange: (e) => { nq.sort = e.target.value; nq.page = 0; redraw(); } }, opt("mentions", "Most mentions first", nq.sort), opt("az", "A to Z", nq.sort), opt("newest", "Newest first", nq.sort));
  const filterSel = h("select", { id: "names-filter", "aria-label": "Show", onchange: (e) => { nq.filter = e.target.value; nq.page = 0; redraw(); } },
    opt("all", `All names (${all.length})`, nq.filter), opt("repeated", `Repeated (${all.filter((g) => g.members.length > 1).length})`, nq.filter), opt("flagged", `With a warning (${all.filter((g) => g.flags.length).length})`, nq.filter), opt("split", `Meaning more than one thing (${all.filter((g) => g.parts.length > 1).length})`, nq.filter));
  const pager = pages > 1 ? h("div", { class: "actions", id: "names-pager" }, h("button", { type: "button", disabled: nq.page === 0, onclick: () => { nq.page--; redraw(); } }, "Earlier"), h("span", { class: "meta" }, `Page ${nq.page + 1} of ${pages} · names ${nq.page * PAGE + 1}–${Math.min(sorted.length, nq.page * PAGE + PAGE)} of ${sorted.length}`), h("button", { type: "button", disabled: nq.page >= pages - 1, onclick: () => { nq.page++; redraw(); } }, "Later")) : null;

  return h("div", { id: "names-view" },
    h("p", { id: "names-summary" }, `${plural(names.length, "name is", "names are")} waiting. They come to ${plural(all.length + odd.length, "different name", "different names")} once spellings that differ only in capitals or punctuation are put together; ${sum.repeats} of them (${sum.repeatPercent}%) repeat another. ${odd.length ? `${odd.length} look more like headlines or fragments than names and are kept apart below. ` : ""}Nothing is decided for you: each name below is yours to keep, hold back or reject, and every decision shows a list first and can be undone exactly.`),
    h("div", { class: "queue-tools" }, search, filterSel, sortSel), bar, slotBulk,
    h("p", { class: "meta", id: "names-count" }, `${view.length} of ${all.length} names shown`),
    h("div", { id: "names-list" }, shown.length ? shown.map(card) : h("p", { class: "quiet" }, "No name matches.")), pager,
    odd.length ? h("details", { id: "names-odd" }, h("summary", {}, `Probably not names (${odd.length})`), h("p", { class: "meta" }, "These read like headlines or pieces of sentences. Each says why. They are yours to dismiss, after a list; nothing is dismissed for you."), odd.slice(0, 50).map(oddCard), odd.length > 50 ? h("p", { class: "meta" }, `and ${odd.length - 50} more`) : null) : null,
    slotTop);
}

function keepPanel(slot, q) {
  const existing = S.entities.slice().sort((a, b) => a.label.localeCompare(b.label));
  const out = h("div");
  const form = h("form", { class: "panel" },
    h("label", { class: "check" }, h("input", { type: "radio", name: "mode", value: "new", checked: true }), "A new entity"),
    h("div", { class: "grid2" },
      h("label", { class: "field" }, h("span", {}, "Name as shown (as the record spells it)"), h("input", { type: "text", name: "label", value: q.proposed_text })),
      h("label", { class: "field" }, h("span", {}, "Kind"), h("select", { name: "kind" }, ["person", "family", "place", "organization", "event"].map((k) => h("option", { value: k, selected: k === (q.entity_kind ?? "person") }, k))))),
    existing.length ? [h("label", { class: "check" }, h("input", { type: "radio", name: "mode", value: "existing" }), "Another name of an entity the museum has"),
      h("label", { class: "field" }, h("select", { name: "entity" }, existing.map((e) => h("option", { value: e.id }, `${e.label} (${e.kind})`))))] : null,
    h("div", { class: "actions" }, h("button", { type: "submit", class: "primary" }, "Show the change"), h("button", { type: "button", onclick: () => slot.replaceChildren() }, "Cancel")),
    out,
  );
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(form);
    const as = f.get("mode") === "existing" ? { mode: "existing", entity: f.get("entity") } : { mode: "new", label: f.get("label"), kind: f.get("kind") };
    previewThenWrite(out, "keep", { id: q.id, as }, e.submitter);
  });
  slot.replaceChildren(form);
}

/* ── the newer kinds: each shown in its own shape ─────────────── */

const NEW_KINDS = ["contradiction", "question", "gap", "duplicate", "link", "field"];

/** One citation: the record it's from, the span, and the quoted words marked in it. */
function cited(c) {
  if (!c) return null;
  return h("div", { class: "cited" },
    h("div", { class: "meta" }, h("a", { href: `#/records/${c.record}` }, c.recordTitle ?? c.record), ` · ${c.span}`),
    h("blockquote", { class: "span" }, highlighted(c.text, c.quote)));
}

/** One side of a pair: the record (its picture, if it has one) and the words cited from it. */
function pairCard(id, c) {
  const r = S.records.find((x) => x.id === id);
  const img = r && (r.media ?? []).find((m) => /\.(jpe?g|png|gif|webp|avif)$/i.test(m));
  return h("div", { class: "card pair" },
    img ? h("img", { class: "thumb", src: img, alt: "" }) : null,
    h("div", {}, r ? h("a", { href: `#/records/${id}` }, r.title) : `${id} (retired)`, h("span", { class: "meta mono" }, ` ${id}`)),
    r?.credit ? h("div", { class: "meta" }, r.credit) : null,
    c ? h("blockquote", { class: "span" }, highlighted(c.text, c.quote)) : null);
}

function kindBody(q) {
  const cs = q.citations ?? [];
  if (q.kind === "contradiction") return [h("div", { class: "meta" }, "Two claims that can't both stand:"), h("div", { class: "grid2" }, cs.map(cited))];
  if (q.kind === "field") return [h("p", { class: "ask" }, q.proposed_text), h("div", { class: "meta" }, places(q) > 1 ? `Agrees in ${places(q)} places:` : "Read in one place:"), cs.map(cited)];
  if (q.kind === "question") return [h("p", { class: "ask" }, q.question?.text), h("div", { class: "meta" }, "Raised by:"), cs.map(cited)];
  if (q.kind === "gap") {
    const hole = h("div", { class: "hole" }, `⋯ ${q.gap?.missing} ⋯`);
    // Both ends in one passage: shown once, the two ends marked, the hole named after it.
    if (cs[0] && cs[1] && cs[0].span === cs[1].span)
      return [h("div", { class: "meta" }, "A chain, and the hole in it:"),
        h("div", { class: "cited" }, h("div", { class: "meta" }, h("a", { href: `#/records/${cs[0].record}` }, cs[0].recordTitle ?? cs[0].record), ` · ${cs[0].span}`),
          h("blockquote", { class: "span" }, markAll(cs[0].text, [cs[0].quote, cs[1].quote]))), hole];
    return [h("div", { class: "meta" }, "A chain, and the hole in it:"), cited(cs[0]), hole, cited(cs[1])];
  }
  if (q.kind === "duplicate" || q.kind === "link")
    return [h("div", { class: "meta" }, q.kind === "duplicate" ? "Maybe one thing, recorded twice:" : `Connected: ${q.basis}`),
      h("div", { class: "grid2" }, [q.pair?.a, q.pair?.b].map((id) => pairCard(id, cs.find((c) => c.record === id))))];
  return null;
}

const QUESTION_KEEP = [
  { name: "title", label: "The question", required: true },
  { name: "what_we_know", label: "What we know", type: "textarea", required: true },
  { name: "what_we_dont", label: "What we don't", type: "textarea", required: true },
  { name: "what_might_answer_it", label: "What might answer it", type: "textarea", required: true },
  { name: "evidence_needed", label: "Evidence needed", type: "textarea", required: true },
];

function kindActions(q, slot, open) {
  const hold = (label) => q.status === "proposed" ? h("button", { type: "button", onclick: (e) => previewThenWrite(slot, "decide", { ids: [q.id], status: "held" }, e.currentTarget) }, label) : null;
  const reject = h("button", { type: "button", class: "danger", onclick: (e) => previewThenWrite(slot, "decide", { ids: [q.id], status: "rejected" }, e.currentTarget) }, "Reject");
  if (q.kind === "duplicate" && q.status === "accepted")
    return h("div", { class: "actions" }, h("span", { class: "meta" }, "Marked for merging. Merge, keeping:"),
      [q.pair.a, q.pair.b].map((id) => { const r = S.records.find((x) => x.id === id); return h("button", { type: "button", class: "primary", title: id, onclick: (e) => previewThenWrite(slot, "merge", { id: q.id, keep: id }, e.currentTarget) }, `${r?.title ?? id} (${id}${r ? `, ${(r.passages ?? []).length} passage${(r.passages ?? []).length === 1 ? "" : "s"}` : ""})…`); }));
  if (!open) return null;
  const keepWith = (label, panel) => h("button", { type: "button", class: "primary", disabled: !q.holds, onclick: () => slot.replaceChildren(panel()) }, label);
  const direct = (label) => h("button", { type: "button", class: "primary", disabled: !q.holds, onclick: (e) => previewThenWrite(slot, "keep", { id: q.id }, e.currentTarget) }, label);
  if (q.kind === "contradiction")
    return h("div", { class: "actions" }, keepWith("Let both stand…", () => {
      const out = h("div");
      const form = h("form", { class: "panel" }, h("label", { class: "field" }, h("span", {}, "The Both Stand entry's title"), h("input", { type: "text", name: "title", value: q.proposed_text })),
        h("div", { class: "actions" }, h("button", { type: "submit", class: "primary" }, "Show the change")), out);
      form.addEventListener("submit", (e) => { e.preventDefault(); previewThenWrite(out, "keep", { id: q.id, title: new FormData(form).get("title") }, e.submitter); });
      return form;
    }), hold("Not a conflict"), reject);
  if (q.kind === "field") return h("div", { class: "actions" }, direct("Keep this"), hold("Not sure"), reject);
  if (q.kind === "question" || q.kind === "gap") {
    const prefill = q.kind === "question"
      ? { title: q.question?.text, what_we_dont: q.question?.text }
      : { title: `What happened between “${q.citations?.[0]?.quote}” and “${q.citations?.[1]?.quote}”?`, what_we_dont: q.gap?.missing };
    return h("div", { class: "actions" }, keepWith("Open a question…", () => {
      const out = h("div");
      const form = h("form", { class: "panel" }, QUESTION_KEEP.map((f) => field(f, prefill[f.name])), h("div", { class: "actions" }, h("button", { type: "submit", class: "primary" }, "Show the change")), out);
      form.addEventListener("submit", (e) => { e.preventDefault(); previewThenWrite(out, "keep", { id: q.id, question: readForm(form, QUESTION_KEEP) }, e.submitter); });
      return form;
    }), hold("Hold back"), reject);
  }
  if (q.kind === "duplicate") return h("div", { class: "actions" }, direct("Mark for merging…"), hold("They're distinct"), reject);
  if (q.kind === "link") return h("div", { class: "actions" }, direct("Add the link…"), hold("Don't link"), reject);
  return null;
}


/* ── The collector's desk: upload first, items, chips ───────────── */

const can = () => S.tier === "owner" || S.tier === "operator";
const isItem = (r) => r.kind === "object" && Array.isArray(r.source?.bytes_hashes);
const intakeId = () => Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(16).padStart(2, "0")).join("");

/** Sends one file. `nth` is its place in the list: two files may have one name. Answers what the box said, the name it was saved under among it. */
async function sendFile(intake, f, nth) {
  const res = await fetch(`/desk/api/upload?intake=${intake}&nth=${nth}&name=${encodeURIComponent(f.name)}`, { method: "POST", headers: { "x-mw-desk": "1" }, body: f, credentials: "same-origin" });
  return res.ok ? await res.json() : { ok: false, refusal: `Upload failed (${res.status}).`, ...(await res.json().catch(() => ({}))) };
}
/** Said when files shared a name: both are kept, and the owner can find the second one. */
const sameNames = (list) => list.length ? `. ${list.length} shared a name with another file, and ${list.length === 1 ? "was" : "were"} kept as ${list.slice(0, 5).join(", ")}${list.length > 5 ? " and so on" : ""}` : "";

/** Photographs go up one at a time, and each becomes (or joins) an item the moment it is saved: no form comes first. */
async function takeIn(list, { attach, button, then, left = 0, slot, input } = {}) {
  const notSent = left ? `. ${left} other file${left === 1 ? " isn't a photograph" : "s aren't photographs"}, and ${left === 1 ? "wasn't" : "weren't"} sent` : "";
  if (!list.length) return left ? say({ ok: false, refusal: `Nothing was added${notSent}.` }) : undefined;
  const to = attach && S.records.find((x) => x.id === attach), many = list.length !== 1;
  const needsShowToo = !!to && (to.visibility ?? "private") !== "private";
  const runUpload = async (confirmedShowToo) => {
    const numbered = [];
    const intake = intakeId();
    const done = button ? busy(button, "Saving…") : () => {};
    for (const [i, f] of list.entries()) {
      if (button) button.textContent = `Saving ${i + 1} of ${list.length}…`;
      const got = await sendFile(intake, f, i);
      if (got.ok === false) {
        done();
        return say(got);
      }
      if (got.sameName) numbered.push(got.name);
    }
    if (button) button.textContent = "Reading the labels…";
    const r = await call("ingest", { intake, propose: true, attach, ...(confirmedShowToo ? { showToo: true } : {}) });
    done();
    say(r.ok === false ? r : { ok: true, summary: `${attach ? `Added to ${attach}: ${r.summary}` : `${r.summary}. New photographs are drafts; nothing is public`}${sameNames(numbered)}${notSent}` });
    if (r.ok !== false && then) then(r);
    await refresh(false);
  };
  if (needsShowToo) {
    return confirmShowToo({
      slot,
      message: `${attach} is on the site, so ${many ? `these ${list.length} photographs` : "this photograph"} will be public too. ${whoSees(many)} Add ${many ? "them" : "it"}?`,
      confirmLabel: many ? "Add and make public" : "Add and make public",
      onCancel: () => { if (input) input.value = ""; },
      onConfirm: () => { void runUpload(true); },
    });
  }
  await runUpload(false);
}

const places = (q) => new Set((q.citations ?? []).map((c) => c.span)).size;

function chip(q, item) {
  const n = places(q);
  const [name, ...rest] = q.proposed_text.split(": ");
  const value = rest.join(": ");
  const act = async (path, body) => {
    const r = await call(path, body);
    say(r);
    await refresh(false);
  };
  return h("span", { class: `chip-card ${n >= 2 ? "agrees" : "once"}${q.triage === "stage" ? " ready" : ""}`, "data-field": q.field?.name, "data-triage": q.triage ?? "" },
    h("span", { class: "chip-name" }, name),
    h("span", { class: "chip-value" }, value),
    h("span", { class: "chip-why" }, n >= 2 ? `agrees in ${n} places` : "read in 1 place: check it"),
    h("button", { type: "button", title: "Keep", "aria-label": `Keep ${q.proposed_text}`, onclick: () => act("keep", { id: q.id }) }, "✓"),
    h("button", { type: "button", title: "Edit", "aria-label": `Edit ${name}`, onclick: () => {
      const v = prompt(`${name} for ${item.id}`, value);
      if (v !== null && v.trim()) act("edit-field", { id: item.id, name: q.field.name, value: v });
    } }, "✎"),
    h("button", { type: "button", title: "Dismiss", "aria-label": `Dismiss ${q.proposed_text}`, onclick: () => act("decide", { ids: [q.id], status: "rejected" }) }, "✕"));
}

/** A photograph the machine stopped retrying: the owner fills the fields in by hand, or asks for another try. */
const HELD_WHY = { noise: "only glare and marks came out each time", collapse: "nothing could be read from it each time", rejected: "what it suggested kept failing the cited-words check" };
function heldRow(r, act) {
  if (!r.readHeld || !can()) return null;
  return h("p", { class: "warn", "data-held": r.id },
    `The machine stopped trying on this photograph: ${HELD_WHY[r.readHeld] ?? "it kept failing"}. Fill in its details by hand (✎), or `,
    h("button", { type: "button", onclick: () => act("retry-read", { id: r.id }) }, "let it try again"), ".");
}

/** "Looks like the back of…": a suggestion only. Nothing pairs until the owner picks it in the menu below. */
function pairHintRow(r) {
  const hint = (S?.pairHints ?? []).find((x) => x.id === r.id || x.into === r.id);
  if (!hint || !can()) return null;
  const other = hint.id === r.id ? hint.into : hint.id;
  return h("p", { class: "meta", "data-pair-hint": r.id }, `Looks like the same card as ${other} (the ${hint.agree.join(", ")} agree). Use “Pair as back of…” if it is.`);
}

/** "New word?": words on this item's photographs the library hasn't seen. The machine proposes; remembering one is the owner's decision, and it goes in the same history as everything else. */
function newWordsRow(r, act) {
  const words = r.newWords ?? [];
  if (!words.length || !can()) return null;
  return h("div", { class: "new-words", "data-new-words": r.id },
    h("span", { class: "meta" }, "New word? Tap ✓ to teach your library this one, ✕ to never ask again:"),
    words.map((w) => h("span", { class: "chip", "data-new-word": w },
      w,
      h("button", { type: "button", title: "Remember it", "aria-label": `Remember ${w}`, onclick: () => act("term-keep", { word: w }) }, "✓"),
      h("button", { type: "button", title: "Not a word to remember", "aria-label": `Never ask about ${w}`, onclick: () => act("term-dismiss", { word: w }) }, "✕"))));
}

function itemCard(r, items) {
  const open = S.queue.filter((q) => q.kind === "field" && q.status === "proposed" && q.field?.record === r.id);
  const kept = Object.entries(r.fields ?? {});
  const shown = (r.visibility ?? "private") !== "private";
  const act = async (path, body) => {
    const x = await call(path, body);
    say(x);
    await refresh(false);
  };
  const more = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
  const addBtn = h("button", { type: "button", onclick: () => more.click() }, "Add back or detail photo");
  const slot = h("div");
  more.addEventListener("change", () => takeIn([...more.files], { attach: r.id, button: addBtn, slot, input: more }));
  const others = items.filter((x) => x.id !== r.id);
  const baseLabel = r.title && r.title !== r.id ? `${r.title} (${r.id})` : r.id;
  const headingLabel = r.subtype ? `${baseLabel} · ${r.subtype}` : baseLabel;
  const doPair = async (body, sel) => {
    const x = await call("pair", body);
    if (x.ok === false && /^CONFLICTED/.test(x.refusal ?? x.error ?? "")) {
      if (!confirm(`${x.refusal ?? x.error}\n\nPair them anyway?`)) { sel.value = ""; return; }
      return act("pair", { ...body, confirmConflict: true });
    }
    say(x);
    await refresh(false);
  };
  return h("article", { class: `card item ${shown ? "is-public" : "is-private"}`, "data-item": r.id },
    h("div", { class: "photos" }, r.media.map((m) => h("img", { src: m, alt: "", loading: "lazy" }))),
    h("h3", {}, h("a", { href: `#/item/${r.id}` }, headingLabel), h("span", { class: `chip ${shown ? "good" : ""}` }, mwIcon(shown ? "globe" : "lock"), shown ? (r.visibility === "public-no-value" ? "shown, no values" : "shown") : "private draft")),
    kept.length ? h("p", { class: "kept" }, kept.map(([k, v]) => h("span", { class: "chip good", "data-kept": k }, `${k}: ${v}`))) : h("p", { class: "meta" }, open.length ? "Proposed from the label. Nothing is kept until you tap ✓." : "Nothing read from the photograph yet."),
    open.length ? h("p", { class: "chips" }, open.map((q) => chip(q, r))) : null,
    newWordsRow(r, act),
    pairHintRow(r),
    heldRow(r, act),
    r.reshoot && can() ? h("p", { class: "meta", "data-reshoot": r.id }, "This photograph reads weakly in your collection. A flatter, brighter shot may help.") : null,
    h("div", { class: "actions" },
      addBtn, more,
      others.length ? h("select", { "aria-label": "Pair as the back of", onchange: async (e) => {
        const sel = e.target;
        if (!sel.value) return;
        const body = { id: r.id, into: sel.value };
        const into = others.find((o) => o.id === body.into), many = r.media.length !== 1;
        if (!shown && (into?.visibility ?? "private") !== "private") {
          return confirmShowToo({
            slot,
            message: `${body.into} is on the site, so the photograph${many ? "s" : ""} of ${r.id} will be public too. ${whoSees(many)} Pair them?`,
            confirmLabel: "Pair and make public",
            onCancel: () => { sel.value = ""; },
            onConfirm: () => { void doPair({ ...body, showToo: true }, sel); },
          });
        }
        await doPair(body, sel);
      } }, h("option", { value: "" }, "Pair as back of…"), others.map((o) => h("option", { value: o.id }, o.id))) : null,
      ...visibilityButtons(r, act, slot)),
    slot);
}

/** Who sees a shown item, and what can't be taken back: said every time something is about to be shown. */
const whoSees = (many) => `${APP && !APP.phone ? `The site shows ${many ? "them" : "it"} at once, and anyone on this Wi-Fi can see ${many ? "them" : "it"} whenever phone access is on.` : `Anyone on this Wi-Fi can see ${many ? "them" : "it"} as soon as you show ${many ? "them" : "it"}.`} Once you send to GitHub, its history keeps a copy even if you hide ${many ? "them" : "it"} later.`;

/** Showing an item always takes two steps: the button opens what will be public, and only "Show it" there shows it. Hiding is one. */
const LEFT_OUT = { title: "its title (it shows as what kind of thing it is)", alt: "the description of the photograph", notes: "a note", passages: "some of its text", credit: "its credit", media: "the name of a photograph's file (it gets a plain one)" };
/** What "Show it, no values" leaves out of this item, as the box works it out with the site's own rule (lessWorth). */
function leftOut(r) {
  const parts = (r.noValues ?? []).map((k) => LEFT_OUT[k] ?? (k.startsWith("source.") ? "part of where it came from" : k.replace(/^fields\./, "").replaceAll("_", " ")));
  const always = "What is in its private register (prices, values, certificate and serial numbers, where it is kept) stays private either way.";
  const title = r.noValuesTitle ? ` Title on the site: ${r.noValuesTitle}.` : "";
  const photos = (r.media ?? []).length ? " Photos are published as they are, so a grade or price printed in a picture will still show." : "";
  return parts.length ? `“Show it, no values” leaves out: ${[...new Set(parts)].join(", ")}. It also leaves out anything citing it that gives a price or a grade.${title}${photos} ${always}`
    : `This item has no grade, condition note or sum of money in its details, so “Show it, no values” shows the same details. It leaves out anything citing it that gives a price or a grade.${photos} ${always}`;
}

function visibilityButtons(r, act, slot) {
  const now = r.visibility ?? "private";
  const set = (visibility) => act("visibility", { id: r.id, visibility });
  const ask = (e) => {
    const from = e.currentTarget;
    const type = S.pack?.types?.[r.subtype ?? Object.keys(S.pack?.types ?? {})[0]];
    const details = [["Title", r.title], ["Caption", r.caption], ["Description of the photograph", r.alt], ["Credit", r.credit], ["Rights holder", r.rights_holder === "unknown" ? "" : r.rights_holder], ...Object.entries(r.fields ?? {}).filter(([k]) => !type?.fields?.[k]?.private)].filter(([, v]) => v !== undefined && v !== null && v !== "");
    // What the build publishes for a shown item: every field the check lets one have (structure/scripts/lib/validate.ts). An item holds no passages: the words read off its photographs are sealed.
    const made = ["model", "tool", "extracted_at", "input_hash", "bytes_hashes"]; // said in one line below, not as raw codes
    for (const n of r.notes ?? []) details.push(["Note", n.note]);
    for (const [k, v] of Object.entries(r.source ?? {})) if (v !== "" && v !== null && v !== undefined && !made.includes(k)) details.push([`Where it came from, ${k.replaceAll("_", " ")}`, v]);
    const names = (S.entities ?? []).filter((e) => (e.anchors ?? []).some((a) => String(a).split("#")[0] === r.id)).map((e) => e.label);
    if (names.length) details.push(["Names linked to it", names.join(", ")]);
    const photos = (r.media ?? []).length;
    const close = () => { slot.replaceChildren(); from.focus(); };
    const panel = h("section", { class: "card", "data-show": r.id, tabindex: "-1", "aria-label": `Show ${r.id} on the site` },
      h("h4", {}, `Show ${r.id} on the site?`),
      h("p", {}, "These will be public:"),
      h("ul", {}, h("li", {}, `${photos} photograph${photos === 1 ? "" : "s"}`), ...details.map(([k, v]) => h("li", {}, `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`)),
        made.some((k) => r.source?.[k]) ? h("li", {}, "When and with what tool it was added, and its file's fingerprint") : null,
        h("li", {}, "Any claims, links and disagreements that cite it")),
      now === "public-no-value" ? null : h("p", { "data-no-values": "" }, leftOut(r)),
      h("p", { class: "warn" }, whoSees(false)),
      h("div", { class: "actions" },
        h("button", { type: "button", class: "primary", onclick: () => set("public") }, "Show it"),
        now === "public-no-value" ? null : h("button", { type: "button", onclick: () => set("public-no-value") }, "Show it, no values"),
        h("button", { type: "button", onclick: close }, "Cancel")));
    slot.replaceChildren(panel);
    panel.focus();
  };
  return now === "private"
    ? [h("button", { type: "button", onclick: ask }, "Show on the site…")]
    : [h("button", { type: "button", onclick: () => set("private") }, "Hide from the site"),
       now === "public" ? h("button", { type: "button", onclick: () => set("public-no-value") }, "Show no values") : h("button", { type: "button", onclick: ask }, "Show the rest too…")];
}

/** Letting a way in see the private records takes the owner's passcode, after saying how many it opens. Taking it back is one click. */
function privateShare(tier, label, on) {
  const slot = h("div");
  const send = async (body) => {
    const r = await call("register-private-share", { tier, ...body });
    say(r.ok === false ? r : { ok: true, summary: `${label} ${body.on ? "can now see" : "no longer sees"} your private records.` });
    return r.ok !== false;
  };
  const box = h("input", { type: "checkbox", id: `private-for-${tier}`, checked: on, onchange: async () => {
    if (!box.checked) { slot.replaceChildren(); if (!(await send({ on: false }))) box.checked = true; return; }
    box.checked = false; // ticked only once the passcode is in
    const n = S.records.filter((r) => r.visibility === "private").length;
    const f = h("form", { class: "card", id: `share-${tier}` },
      h("p", {}, n ? `Let ${label} see ${n === 1 ? "the 1 record" : `the ${n} records`} you marked private, and any you mark private later?` : `No record is marked private yet. Let ${label} see any you mark private later?`),
      h("label", { class: "field" }, h("span", {}, "Your passcode, to confirm"), h("input", { type: "password", name: "passcode", required: true, autocomplete: "current-password" })),
      h("div", { class: "actions" }, h("button", { type: "submit" }, "Let them see"), h("button", { type: "button", onclick: () => { slot.replaceChildren(); box.focus(); } }, "Cancel")));
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      if (await send({ on: true, passcode: new FormData(f).get("passcode") })) { box.checked = true; slot.replaceChildren(); } else f.reset();
    });
    slot.replaceChildren(f);
    f.querySelector("input").focus();
  } });
  return h("div", {}, h("label", { class: "check" }, box, ` ${label} may see them`), slot);
}

/** The audit log's anchor: one line to keep somewhere this computer can't reach, and a check of the log against one. */
function anchorCard() {
  const latest = h("textarea", { id: "anchor-latest", readonly: true, rows: 3, "aria-label": "The latest anchor", style: "width:100%;font-family:monospace" });
  const when = h("p", { class: "meta", id: "anchor-when" }, "Loading…");
  const copy = h("button", { type: "button", id: "anchor-copy", disabled: true, onclick: async () => { try { await navigator.clipboard.writeText(latest.value); say({ ok: true, summary: "Anchor copied. Paste it somewhere that isn't this computer." }); } catch { latest.select(); say({ ok: false, refusal: "Couldn't copy by itself: the anchor is selected, press Ctrl+C." }); } } }, "Copy the anchor");
  const save = h("a", { id: "anchor-save", class: "button", hidden: true, download: "audit.mwanchor" }, "Save as a file");
  const input = h("textarea", { id: "anchor-check-input", rows: 3, placeholder: "Paste an anchor you kept (it starts with MWANCHOR1.)", "aria-label": "An anchor to check against", style: "width:100%;font-family:monospace" });
  const result = h("div", { id: "anchor-result", "aria-live": "polite" });
  const check = h("button", { type: "button", id: "anchor-check", onclick: async (e) => {
    const done = busy(e.currentTarget, "Checking…");
    const r = await call("audit-check", { anchor: input.value });
    done();
    result.replaceChildren(r.ok === false ? h("p", { class: "bad" }, r.refusal) : h("p", { class: r.agrees ? "ok" : "bad", id: "anchor-verdict" }, `${r.agrees ? "Agrees. " : "Does not agree. "}${r.why}`));
  } }, "Check the log against it");
  (async () => {
    const r = await call("audit");
    if (r.ok === false || !r.anchor) return when.replaceChildren("The private register isn't on, so there's no log to anchor.");
    const newest = r.anchors?.[0];
    latest.value = newest?.anchor ?? "";
    // Now, not only at the last backup: a fresh one for this moment.
    const fresh = (await call("audit-anchor-now", {})).anchor ?? "";
    if (fresh) latest.value = fresh;
    when.textContent = fresh ? `Taken just now, covering ${r.entries.length} lines.${newest ? ` The last one taken with a backup covered ${newest.count} lines (${localDay(newest.at)}).` : ""}` : "";
    copy.disabled = !latest.value;
    if (latest.value) { save.hidden = false; save.href = URL.createObjectURL(new Blob([latest.value + "\n"], { type: "text/plain" })); }
  })();
  return h("div", { class: "card", id: "anchor-card" }, h("h2", {}, "Audit log anchor"),
    h("p", { class: "meta" }, "The audit log records who did what, never a value. Its lines vouch for each other, but someone with access to this computer could cut off the end or rewrite it from some point. An anchor is a one-line fingerprint of where the log stood. Keep one somewhere that isn't this computer (a message to yourself, a printout), and check the log against it later: a cut or rewritten log won't agree. One is taken automatically with every backup."),
    when, latest, h("div", { class: "actions" }, copy, save),
    h("h3", {}, "Check"), input, h("div", { class: "actions" }, check), result);
}

function backupBanner() {
  const v = S.vault ?? {};
  if (S.tier !== "owner" && S.tier !== "operator") return null;
  if (v.lastBackup) return h("p", { class: "banner ok" }, `Last sealed backup: ${v.lastBackup.slice(0, 10)}.`);
  return h("p", { class: "banner" }, "Photographs and private details are on this computer only until encrypted backup is set up. ",
    S.tier === "owner" ? h("a", { href: "#/register" }, v.present ? "Make a backup" : "Turn on the private register") : "Ask the owner to set it up.");
}

const needsEye = (r) => {
  const open = S.queue.filter((q) => q.kind === "field" && q.status === "proposed" && q.field?.record === r.id);
  return open.some((q) => places(q) < 2) || (!Object.keys(r.fields ?? {}).length && !open.length);
};

/** The item just photographed on this device, until its back is added or it is dismissed. */
let just = null;

function collection() {
  const items = S.records.filter(isItem);
  const sure = S.queue.filter((q) => q.kind === "field" && q.status === "proposed" && places(q) >= 2);
  const writable = can();
  const eye = items.filter(needsEye);
  const rest = items.filter((r) => !needsEye(r));
  const drop = h("label", { class: "drop", tabindex: "0" }, h("strong", {}, "Add to your collection"), h("span", { class: "meta" }, "Drop photographs here, or choose them. Each is saved as a private draft at once; nothing is public until you show it. Any words read off a photograph are sealed with it, even while the desk is locked, and only the owner and family can read them."));
  const pick = h("input", { type: "file", accept: "image/*", multiple: true, hidden: true });
  const folder = h("input", { type: "file", webkitdirectory: true, hidden: true });
  const camera = h("input", { type: "file", accept: "image/*", capture: "environment", hidden: true, id: "camera" });
  const back = h("input", { type: "file", accept: "image/*", capture: "environment", hidden: true, id: "camera-back" });
  const shoot = h("button", { type: "button", class: "primary big", id: "take-photo", onclick: () => camera.click() }, "Take a photo");
  // A photograph just taken: its back is the natural next one, so the next tap is obvious.
  camera.addEventListener("change", () => takeIn([...camera.files], { button: shoot, then: (r) => { just = { id: (r.made ?? []).find((id) => S.records.some((x) => x.id === id && isItem(x))) ?? (r.made ?? [])[0] }; } }));
  back.addEventListener("change", () => takeIn([...back.files], { attach: just?.id, button: backBtn, then: () => { just = null; } }));
  const backBtn = h("button", { type: "button", class: "primary big", id: "take-back", onclick: () => back.click() }, "Photograph the back");
  const justCard = just?.id ? h("div", { class: "card just" }, h("h2", {}, "Saved as a private draft"), h("p", { class: "meta" }, "Is there a back, or another side? Add it to this same item."),
    h("div", { class: "actions" }, backBtn, h("button", { type: "button", class: "big", onclick: () => { just = null; render(); } }, "No, next item"))) : null;
  const isPhoto = (f) => f.type.startsWith("image/") || /\.(jpe?g|png|webp)$/i.test(f.name);
  const photos = (files) => { const all = [...files], list = all.filter(isPhoto); return takeIn(list, { button: bulk, left: all.filter((f) => !isPhoto(f) && !/^(\.|Thumbs\.db$|desktop\.ini$)/i.test(f.name)).length }); };
  const go = (el) => el.addEventListener("change", () => photos(el.files));
  const bulk = h("button", { type: "button", class: "primary", onclick: () => pick.click() }, "Choose photographs");
  [pick, folder].forEach(go);
  drop.addEventListener("click", (e) => { e.preventDefault(); pick.click(); });
  drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
  drop.addEventListener("dragleave", () => drop.classList.remove("over"));
  drop.addEventListener("drop", (e) => {
    e.preventDefault();
    drop.classList.remove("over");
    photos(e.dataTransfer.files);
  });
  const keepAll = sure.length ? h("button", { type: "button", onclick: async (e) => {
    const done = busy(e.currentTarget);
    const r = await call("keep-confirmed", {});
    done();
    say(r);
    await refresh(false);
  } }, `Keep the ${sure.length} that agree in 2 places`) : null;
  return [
    h("h1", {}, "My collection"),
    backupBanner(),
    gaps(),
    justCard,
    writable ? h("div", { class: "card dropzone" }, shoot, drop, h("div", { class: "actions" }, bulk, h("button", { type: "button", onclick: () => folder.click() }, "Choose a folder"), keepAll), pick, folder, camera, back) : null,
    eye.length ? [h("h2", {}, `Needs your eye (${eye.length})`), h("p", { class: "meta" }, "Read in one place, or not read at all. Check each before you keep it."), h("div", { class: "grid2" }, eye.map((r) => itemCard(r, items)))] : null,
    rest.length ? [eye.length ? h("h2", {}, `Settled (${rest.length})`) : null, h("div", { class: "grid2" }, rest.map((r) => itemCard(r, items)))] : null,
    items.length ? null : h("p", { class: "quiet" }, "No items yet. Add a photograph of a card or an object, front first."),
  ];
}

/* ── One item: its photographs, what is public, and the private register ── */

const money = (n) => (typeof n === "number" ? n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }) : "—");

function listAdd(title, id, list, fields, rows, writable) {
  const form = h("form", { class: "inline" }, fields.map((f) => h("label", { class: "field" }, h("span", {}, f.label), h("input", { name: f.name, type: f.type ?? "text", required: !!f.required, placeholder: f.placeholder ?? "", step: f.type === "number" ? "any" : undefined }))), h("button", { type: "submit" }, "Add"));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const r = await call("register-add", { id, list, entry: Object.fromEntries(new FormData(form)) });
    say(r.ok === false ? r : { ok: true, summary: `Added to ${title.toLowerCase()}` });
    await openItem(id);
  });
  return h("section", { class: "reg" }, h("h3", {}, title), rows.length ? h("ol", { class: "log" }, rows) : h("p", { class: "meta" }, "Nothing yet."), writable ? form : null);
}

async function openItem(id) {
  const slot = document.getElementById("item-register");
  if (!slot) return;
  const r = await call(`register?id=${encodeURIComponent(id)}`);
  slot.replaceChildren(...registerPanel(id, r));
}

function registerPanel(id, r) {
  if (r.status === 423) return [h("p", { class: "meta" }, S.vault?.present ? "The private register is locked for this sign-in. Sign in with the owner passcode." : "Prices, values, locations and notes are kept in the private register, sealed on this computer. ", S.tier === "owner" && !S.vault?.present ? h("a", { href: "#/register" }, "Turn it on") : null)];
  if (r.ok === false) return [h("p", { class: "bad" }, r.refusal ?? "The register didn't open.")];
  if (r.stub) return [h("p", { class: "meta" }, r.note ?? "Private details open only at the desk on the laptop.")];
  const reg = r.register;
  const writable = S.tier === "owner";
  const item = S.records.find((x) => x.id === id);
  const type = S.pack?.types?.[item.subtype ?? Object.keys(S.pack?.types ?? {})[0]];
  const privates = Object.entries(type?.fields ?? {}).filter(([, d]) => d.private);
  const place = (reg.fields.location && r.locations.find((l) => l.id === reg.fields.location)) || null;
  const save = async (name, value) => {
    const x = await call("register-set", { id, name, value });
    say(x.ok === false ? x : { ok: true, summary: "Saved to the register" });
    await openItem(id);
  };
  const fieldRow = ([name, def]) => {
    if (name === "location")
      return h("label", { class: "field" }, h("span", {}, "Where it is kept"), writable
        ? h("select", { onchange: (e) => save("location", e.target.value) }, h("option", { value: "" }, "—"), r.locations.map((l) => h("option", { value: l.id, selected: l.id === reg.fields.location }, l.name)))
        : h("div", { class: "readonly" }, place?.name ?? "—"));
    if (name === "current_value") return h("div", { class: "field" }, h("span", {}, "Current value"), h("div", { class: "readonly" }, money(reg.fields.current_value)), h("span", { class: "meta" }, "The newest entry in the value history."));
    if (name === "never_sell") return h("label", { class: "check" }, h("input", { type: "checkbox", checked: reg.fields.never_sell === true, disabled: !writable, onchange: (e) => save("never_sell", e.target.checked ? "true" : "false") }), "Never sell");
    if (name === "estate_note")
      return h("label", { class: "field" }, h("span", {}, "Estate note"), reg.fields.estate_note === undefined && S.tier !== "owner" ? h("div", { class: "readonly" }, "Kept by the owner until released.") :
        [h("textarea", { disabled: !writable, onchange: (e) => save("estate_note", e.target.value) }, reg.fields.estate_note ?? ""),
          writable ? h("span", { class: "meta" }, reg.estate_released ? "Released to the family." : h("button", { type: "button", onclick: async () => { if (confirm("Release this estate note to the family or executor? You can't take that back.")) { say(await call("register-release", { id })); await openItem(id); } } }, "Release to the family")) : null]);
    const label = { purchase_price: "Purchase price", insured_value: "Insured value", cert_number: "Certificate number", serial_number: "Serial number" }[name] ?? name.replaceAll("_", " ");
    return h("label", { class: "field" }, h("span", {}, label), h("input", { type: def.type === "number" ? "number" : "text", step: "any", value: reg.fields[name] ?? "", disabled: !writable, onchange: (e) => save(name, e.target.value) }));
  };
  return [
    h("div", { class: "grid2" }, privates.filter(([n]) => n !== "location" || true).map(fieldRow)),
    listAdd("Provenance", id, "provenance", [{ name: "date", label: "Date", type: "date", required: true }, { name: "counterparty", label: "From or to" }, { name: "price", label: "Price", type: "number" }, { name: "note", label: "Note" }],
      reg.provenance.map((p) => h("li", {}, [p.date, [p.counterparty, p.price !== undefined ? money(p.price) : "", p.note].filter(Boolean).join(" · ")].filter(Boolean).join(": "))), writable),
    listAdd("Condition log", id, "condition", [{ name: "date", label: "Date", type: "date", required: true }, { name: "note", label: "What you saw", required: true }], reg.condition.map((c) => h("li", {}, `${c.date}: ${c.note}`)), writable),
    listAdd("Value history", id, "values", [{ name: "date", label: "Date", type: "date", required: true }, { name: "amount", label: "Value", type: "number", required: true }, { name: "basis", label: "Basis (appraisal, auction comps…)" }], reg.values.slice().sort((a, b) => b.date.localeCompare(a.date)).map((v) => h("li", {}, `${v.date}: ${money(v.amount)}${v.basis ? ` · ${v.basis}` : ""}`)), writable),
  ];
}

function itemPage(id) {
  const r = S.records.find((x) => x.id === id && isItem(x));
  if (!r) return [h("p", { class: "quiet" }, "No such item. ", h("a", { href: "#/collection" }, "Back to the collection"))];
  const shown = (r.visibility ?? "private") !== "private";
  const without = r.visibility === "public-no-value" ? r.noValues ?? [] : [];
  const keeps = Object.entries(r.fields ?? {}).filter(([k]) => !without.includes(`fields.${k}`));
  const slot = h("div", { id: "item-register" }, h("p", { class: "meta" }, "Opening the register…"));
  if (S.tier === "owner" || S.tier === "family") queueMicrotask(() => openItem(id));
  else slot.replaceChildren(h("p", { class: "meta" }, "Private details are kept by the owner."));
  return [
    h("p", {}, h("a", { href: "#/collection" }, "← My collection")),
    h("h1", {}, r.subtype ? `${r.subtype[0].toUpperCase()}${r.subtype.slice(1)} · ${r.id}` : `Item ${r.id}`),
    h("div", { class: "card" }, h("div", { class: "photos big" }, r.media.map((m) => h("img", { src: m, alt: "" })))),
    h("div", { class: "card" }, h("h2", {}, "On the site"), h("p", { class: "meta" }, shown ? (r.visibility === "public-no-value" ? "Shown, with no values: its grade, condition and anything that says what it is worth are left out. Only these public details travel:" : "Shown. Only these public details travel:") : "Private. Nothing about this item is on the site."),
      keeps.length ? h("p", { class: "kept" }, keeps.map(([k, v]) => h("span", { class: "chip good" }, `${k}: ${v}`))) : h("p", { class: "meta" }, "No details kept yet.")),
    h("div", { class: "card" }, h("h2", {}, "Private register"), h("p", { class: "meta" }, "Sealed on this computer. Never on the site, never in GitHub."), slot),
  ];
}

/* ── The register: switching it on, who may come in, backup, the log ── */

/** The recovery code, shown once: printed, then kept off this computer. */
function recoveryCard(code, done) {
  return h("div", { class: "card recovery" },
    h("h2", {}, "Your recovery code"),
    h("p", { class: "mono big-code" }, code),
    h("p", {}, "Your photographs and private details are sealed with a key made from your passcode. This code is the only other way to open them."),
    h("p", { class: "warn" }, "This is the only time it is shown. Print it now and keep it somewhere safe. If you lose both your passcode and this code, the private details cannot be opened by anyone."),
    h("div", { class: "actions" }, h("button", { type: "button", class: "primary", onclick: () => window.print() }, "Print"), h("button", { type: "button", onclick: done }, "I have kept it safe")));
}

function passcodeForm() {
  const f = h("form", { class: "inline passcode" },
    h("label", { class: "field" }, h("span", {}, "Current passcode"), h("input", { type: "password", name: "current", required: true, autocomplete: "current-password" })),
    h("label", { class: "field" }, h("span", {}, "New passcode (eight or more)"), h("input", { type: "password", name: "next", required: true, minlength: "8", autocomplete: "new-password" })),
    h("label", { class: "field" }, h("span", {}, "New passcode again"), h("input", { type: "password", name: "again", required: true, autocomplete: "new-password" })),
    h("button", { type: "submit" }, "Change passcode"));
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const d = Object.fromEntries(new FormData(f));
    if (d.next !== d.again) return say({ ok: false, refusal: "The two new passcodes don't match." });
    const r = await call("passcode-change", { current: d.current, next: d.next });
    say(r.ok === false ? r : { ok: true, summary: "Passcode changed. The recovery code is unchanged." });
    if (r.ok !== false) f.reset();
  });
  return h("div", {}, h("h3", {}, "Change your passcode"), f);
}

function rotateForm() {
  const f = h("form", { class: "inline passcode" },
    h("label", { class: "field" }, h("span", {}, "Your passcode, to confirm"), h("input", { type: "password", name: "passcode", required: true, autocomplete: "current-password" })),
    h("button", { type: "submit" }, "Change the key"));
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const r = await call("vault-rotate", Object.fromEntries(new FormData(f)));
    say(r.ok === false ? r : { ok: true, summary: "The key is changed and everything is sealed again. Other sign-ins and paired phones will need to sign in again." });
    if (r.ok !== false) f.reset();
  });
  return h("div", {}, h("h3", {}, "Change the key"),
    h("p", { class: "meta" }, "Seals every photograph and private detail again with a new key. Do this if a phone or a backup copy may have been lost. Your passcode and recovery code stay the same."), f);
}

/* ── Phones: pair one, see them, revoke a lost one ── */

const when = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" }) : "never");


/* ── people in photographs: grouped by the box, named by the owner ── */

/** A face, cropped for display by the browser from the photograph the owner may already open. Nothing is cut or copied on disk. */
/** A photograph with the face boxed, for the counting sheet. */
function boxedPhoto(src, boxes, n, size = 150) {
  const wrap = h("div", { class: "boxed", style: `position:relative;width:${size}px;height:${size}px;background:#ddd;border-radius:6px;overflow:hidden` });
  wrap.append(h("img", { src, alt: `Photograph ${n}`, style: "width:100%;height:100%;object-fit:contain" }));
  // The boxes are fractions of the whole picture; the picture is drawn contained, so the overlay is laid over the picture's own box once it has loaded.
  const img = wrap.firstChild;
  const lay = () => {
    const r = Math.min(size / img.naturalWidth, size / img.naturalHeight), w = img.naturalWidth * r, hh = img.naturalHeight * r, ox = (size - w) / 2, oy = (size - hh) / 2;
    wrap.querySelectorAll(".bx").forEach((e) => e.remove());
    for (const [x, y, bw, bh] of boxes) wrap.append(h("div", { class: "bx", style: `position:absolute;border:2px solid #e8590c;left:${ox + x * w}px;top:${oy + y * hh}px;width:${bw * w}px;height:${bh * hh}px;box-sizing:border-box` }));
  };
  img.addEventListener("load", lay);
  if (img.complete && img.naturalWidth) lay();
  wrap.append(h("div", { style: "position:absolute;left:4px;top:2px;background:#000a;color:#fff;font-size:12px;padding:0 4px;border-radius:3px" }, String(n)));
  return wrap;
}

/** The counting sheet: owner-only, counts only; a tap never moves a photograph. */
function countingCard(v) {
  const root = h("div", { class: "card", id: "counting" });
  const draw = async () => {
    const r = await call("faces-count");
    if (r.ok === false) return root.replaceChildren(h("p", { class: "bad" }, r.refusal));
    const pick = h("select", { id: "count-person", "aria-label": "Who to count" }, ...(r.people ?? []).map((p) => h("option", { value: p.id }, p.name)));
    if (!r.sheet) {
      return root.replaceChildren(h("h2", {}, "Count how well it grouped one person"),
        h("p", { class: "meta" }, "For you, at this laptop, in a few minutes: tap the photographs that are wrong and the ones it missed. Taps here only count; nothing moves, and only the numbers ever leave this computer."),
        r.people?.length ? h("div", { class: "actions" }, pick, h("button", { type: "button", id: "count-start", onclick: async () => { const x = await call("faces-count-start", { person: pick.value }); say(x); if (x.ok !== false) draw(); } }, "Start counting")) : h("p", { class: "quiet" }, "Name a person first."));
    }
    const tap = (path, body) => async () => { await call(path, body); draw(); };
    const f = r.footer;
    root.replaceChildren(h("h2", {}, `Counting: ${r.sheet.person.name}`),
      h("h3", {}, `1. In the group (${r.sheet.grouped.length}). Tap the ones that are not them.`),
      h("div", { style: "display:flex;flex-wrap:wrap;gap:10px" }, ...r.sheet.grouped.map((g) => h("div", {}, boxedPhoto(g.media, [g.box], g.n),
        h("button", { type: "button", "data-notthem": g.hash, class: g.notThem ? "primary" : "", "aria-pressed": g.notThem ? "true" : "false", onclick: tap("faces-count-mark", { hash: g.hash, kind: "notThem", on: !g.notThem }) }, g.notThem ? "Marked: not them" : "Not them")))),
      h("h3", {}, `2. Other photographs with a face (${r.sheet.others.length}). Tap the ones they are in.`),
      h("div", { style: "display:flex;flex-wrap:wrap;gap:10px" }, ...r.sheet.others.map((o) => h("div", {}, boxedPhoto(o.media, o.boxes, o.n),
        h("button", { type: "button", "data-missed": o.hash, class: o.missed ? "primary" : "", "aria-pressed": o.missed ? "true" : "false", onclick: tap("faces-count-mark", { hash: o.hash, kind: "missed", on: !o.missed }) }, o.missed ? `Marked: ${r.sheet.person.name} is in this one` : `${r.sheet.person.name} is in this one`)))),
      r.sheet.clusters.length ? h("div", {}, h("h3", {}, "3. Unnamed groups of two or more. Are they the same person as each other?"),
        ...r.sheet.clusters.map((c) => h("div", {}, h("div", { style: "display:flex;gap:10px" }, ...c.photographs.map((p, i) => boxedPhoto(p.media, [p.box], i + 1, 110))),
          h("div", { class: "actions" }, h("button", { type: "button", "data-same": c.key, "aria-pressed": c.same === true ? "true" : "false", onclick: tap("faces-count-cluster", { key: c.key, same: c.same === true ? null : true }) }, c.same === true ? "Yes (marked)" : "Yes"),
            h("button", { type: "button", "data-different": c.key, "aria-pressed": c.same === false ? "true" : "false", onclick: tap("faces-count-cluster", { key: c.key, same: c.same === false ? null : false }) }, c.same === false ? "No (marked)" : "No"))))) : null,
      h("p", { id: "count-footer", class: "meta" }, `Grouped ${f.grouped}, wrong ${f.wrong}, missed ${f.missed}, right ${f.right}; share right ${f.shareRight ?? "n/a"}%, share found ${f.shareFound ?? "n/a"}%. Build ${f.build}, cutoff ${f.cutoff}, ${f.corpus}, ${f.date}. ${f.label}.`),
      h("label", { class: "check" }, h("input", { type: "checkbox", id: "count-name" }), "Put the person's name in the numbers I copy"),
      h("div", { class: "actions" },
        h("button", { type: "button", id: "count-copy", onclick: async () => { const x = await call(`faces-count-footer?name=${document.getElementById("count-name").checked ? 1 : 0}`); if (x.ok === false) return say(x); try { await navigator.clipboard.writeText(x.text); say({ ok: true, summary: "Copied: only the numbers." }); } catch { prompt("Copy the numbers:", x.text); } } }, "Copy only the numbers"),
        h("button", { type: "button", id: "count-clear", onclick: async () => { if (!confirm("Clear this counting sheet?")) return; const x = await call("faces-count-clear", {}); say(x); draw(); } }, "Clear the sheet")));
  };
  draw();
  return root;
}

function faceCrop(f, size = 88) {
  const [x, y, w, hh] = f.box;
  const pad = 0.25;
  const bx = Math.max(0, x - w * pad), by = Math.max(0, y - hh * pad), bw = Math.min(1 - bx, w * (1 + 2 * pad)), bh = Math.min(1 - by, hh * (1 + 2 * pad));
  const el = h("div", { class: "face-crop", title: f.record ? `From ${f.record}` : "", role: "img", "aria-label": "A face found in a photograph" });
  el.style.cssText = `width:${size}px;height:${size}px;border-radius:6px;background:#ddd center/cover;background-image:url("${f.media}");background-repeat:no-repeat;background-size:${100 / bw}% ${100 / bh}%;background-position:${bw >= 1 ? 0 : (bx / (1 - bw)) * 100}% ${bh >= 1 ? 0 : (by / (1 - bh)) * 100}%`;
  return el;
}


/** On the Queue: a line, for the owner, when photographs may show the same person. The proposals themselves are sealed; this only counts them. */
function facesNote() {
  const slot = h("div", { id: "faces-note" });
  if (S.tier === "owner" && S.vault?.present)
    call("faces").then((v) => {
      const n = v?.proposals?.length ?? 0;
      if (v?.ok !== false && n) slot.replaceChildren(h("div", { class: "card" }, h("strong", {}, `${n} suggestion${n === 1 ? "" : "s"} about people in your photographs`), h("p", { class: "meta" }, "Photographs that seem to show the same person. Nothing is named until you say so."), h("div", { class: "actions" }, h("a", { href: "#/people", class: "button", id: "faces-note-link" }, "Look"))));
    });
  return slot;
}

  // One dialog for Forget: the three choices, in words, with the counts of what each deletes. No undo window exists today and it says so.
  function forgetDialog(p, card, act) {
    card.querySelector("[data-forget-dialog]")?.remove();
    const n = p.photographs, f = p.faces.length;
    const photos = `${n} photograph${n === 1 ? "" : "s"}`;
    const box = h("div", { class: "card", "data-forget-dialog": p.id, role: "alertdialog", "aria-label": `Forget ${p.name}` },
      h("strong", {}, `Forget ${p.name}?`),
      h("p", {}, `Forgetting removes the name ${p.name} and the grouping of ${photos}. The photographs themselves stay in your collection.`),
      h("p", {}, `You can also delete the face data kept for those photographs (${f} face${f === 1 ? "" : "s"} in ${photos}). It is rescanned only if you ask. This cannot be undone: there is no undo window for either choice.`),
      h("div", { class: "actions" },
        h("button", { type: "button", class: "danger", "data-forget-name": p.id, onclick: () => act("faces-forget", { id: p.id, embeddings: false }) }, "Forget the name only"),
        h("button", { type: "button", class: "danger", "data-forget-data": p.id, onclick: () => act("faces-forget", { id: p.id, embeddings: true }) }, `Forget the name and delete ${f} face${f === 1 ? "" : "s"} of face data`),
        h("button", { type: "button", "data-forget-cancel": p.id, onclick: () => box.remove() }, "Cancel")));
    card.append(box);
  }

/** Captions that could name a person you have named: suggestions only; the caption is never changed and what is kept is sealed. */
function captionsCard() {
  const box = h("section", { class: "card", id: "caption-suggestions" });
  const load = async () => {
    const v = await call("faces-captions");
    if (v.ok === false) return box.replaceChildren(h("p", { class: "bad" }, v.refusal ?? "Not available."));
    if (!v.suggestions.length && !v.asks.length && !v.dismissed.length && !v.stopped.length && !v.kept.length) return box.replaceChildren();
    const go = async (path, body, e) => { const done = busy(e.currentTarget, "Working…"); const r = await call(path, body); done(); say(r); if (r.ok !== false) load(); };
    box.replaceChildren(
      h("h2", {}, `Captions that could name someone (${v.suggestions.length})`),
      h("p", { class: "meta" }, "A caption says \"a man\" and the face in that photograph is one you have named. These are suggestions only. The caption itself is never changed. If you keep one, it is stored sealed beside the caption, and it is never public."),
      v.suggestions.length ? null : h("p", { class: "quiet" }, "Nothing to suggest right now."),
      ...v.suggestions.map((s) => h("div", { class: "card", "data-caption-suggestion": s.id },
        h("div", { style: "display:flex;gap:12px;align-items:center" }, s.media ? h("img", { src: s.media, alt: "", style: "width:72px;height:72px;object-fit:cover;border-radius:6px" }) : null,
          h("div", {}, h("p", {}, "The caption says: ", h("em", {}, s.quote)), h("p", {}, "With the name in: ", h("strong", {}, s.reading)), h("p", { class: "meta" }, `From ${s.record}. One named face in the right place.`))),
        h("div", { class: "actions" },
          h("button", { type: "button", class: "primary", "data-keep": s.id, onclick: (e) => go("faces-caption-keep", { id: s.id }, e) }, "Keep it beside the caption"),
          h("button", { type: "button", "data-dismiss": s.id, onclick: (e) => go("faces-caption-dismiss", { id: s.id }, e) }, "Not this one")))),
      v.asks.length ? h("details", { id: "caption-asks" }, h("summary", {}, `Needs your eye (${v.asks.length})`), h("p", { class: "meta" }, "These captions might mean a face you have named, but it can't tell which. Nothing is suggested."), h("ul", {}, ...v.asks.map((a) => h("li", {}, `${a.record}: “${a.quote}”. ${a.why}`)))) : null,
      v.kept.length ? h("details", {}, h("summary", {}, `Kept readings (${v.kept.length})`), h("ul", {}, ...v.kept.map((k) => h("li", {}, `${k.record}: ${k.text}`)))) : null,
      v.dismissed.length ? h("details", { id: "caption-dismissed" }, h("summary", {}, `Dismissed (${v.dismissed.length})`), h("ul", {}, ...v.dismissed.map((d) => h("li", {}, `${d.record}: “${d.phrase}” as ${d.name}. `, h("button", { type: "button", class: "link", "data-undo": d.id, onclick: (e) => go("faces-caption-undo", { id: d.id }, e) }, "Bring it back"))))) : null,
      v.stopped.length ? h("div", { id: "caption-stopped" }, h("p", { class: "meta" }, "Because you dismissed these on more than one photograph, they are no longer suggested:"), h("ul", {}, ...v.stopped.map((s) => h("li", {}, `“${s.phrase}” as ${s.name} (${s.photographs} photographs). `, h("button", { type: "button", class: "link", "data-restore": s.phrase, onclick: (e) => go("faces-caption-restore", { phrase: s.phrase, person: s.person }, e) }, "Suggest again"))))) : null);
  };
  load();
  return box;
}

/** People at scale: 148 people and hundreds of proposals are never all drawn at once. */
const pv = { search: "", cluster: 0, match: 0, people: 0 };
const PEOPLE_PAGE = 20;
function pagerFor(total, key, redraw, label) {
  const pages = Math.max(1, Math.ceil(total / PEOPLE_PAGE));
  pv[key] = Math.min(pv[key], pages - 1);
  const from = total ? pv[key] * PEOPLE_PAGE + 1 : 0, to = Math.min(total, (pv[key] + 1) * PEOPLE_PAGE);
  return { start: pv[key] * PEOPLE_PAGE, end: pv[key] * PEOPLE_PAGE + PEOPLE_PAGE, bar: total > PEOPLE_PAGE ? h("div", { class: "actions", "data-pager": key },
    h("span", { class: "meta" }, `${label} ${from}–${to} of ${total}`),
    h("button", { type: "button", disabled: pv[key] === 0, onclick: () => { pv[key]--; redraw(); } }, "Previous"),
    h("button", { type: "button", disabled: pv[key] >= pages - 1, onclick: () => { pv[key]++; redraw(); } }, "Next")) : null };
}

function peopleDesk() {
  const out = [h("h1", {}, "People in photographs")];
  if (S.tier !== "owner") return [h("p", { class: "quiet" }, "People in photographs are the owner's, at the desk.")];
  const body = h("div", { id: "people" }, h("p", { class: "meta" }, "Loading…"));
  out.push(h("p", { class: "meta" }, "Museumwright groups faces that look alike and asks you who it is. It never names anyone itself, never looks anything up, and nothing leaves this computer. What it keeps about faces is sealed with your private register."), body, captionsCard());
  const act = async (path, payload, then) => {
    const r = await call(path, payload);
    say(r);
    if (r.ok !== false) { await draw(); then?.(); }
  };
  let timer;
  const draw = async () => {
    const v = await call("faces");
    if (v.ok === false) return body.replaceChildren(h("p", { class: "bad" }, v.refusal ?? "Not available."));
    const parts = [];
    // Two people with one name must be told apart: by how many photographs, and by the short id.
    const dupNames = new Set(v.people.map((x) => x.name.toLowerCase()).filter((n, i, a) => a.indexOf(n) !== i));
    // Three men called Frank must not look alike in a list: the name, how many photographs hold them, and their number, every time.
    const mergeLabel = (x) => `${x.name} — ${x.photographs} photograph${x.photographs === 1 ? "" : "s"} (${x.id})`;
    const personLabel = (x) => `${x.name}${dupNames.has(x.name.toLowerCase()) ? ` (${x.photographs} photograph${x.photographs === 1 ? "" : "s"}, ${x.id})` : ""}`;
    const job = v.job;
    const trouble = h("div", { class: "card", id: "faces-trouble-card" }, h("details", { id: "faces-trouble" }, h("summary", {}, "Having trouble?"),
      v.engine ? h("div", { class: "actions" },
        h("button", { type: "button", id: "faces-selftest", onclick: async (e) => { const done = busy(e.currentTarget, "Testing…"); try { const r = await call("faces-selftest", {}, { timeoutMs: 150000 }); const el = document.getElementById("faces-selftest-result"); if (el) el.textContent = r.summary ?? r.refusal ?? "No answer."; } finally { done(); } } }, "Check the face reader"),
        h("button", { type: "button", id: "faces-diagnose", onclick: async (e) => { const done = busy(e.currentTarget, "Making…"); try { const r = await call("faces-diagnose"); const el = document.getElementById("faces-report"); if (!el) return; el.value = r.report ?? r.refusal ?? "No report."; el.hidden = false; el.select(); try { await navigator.clipboard.writeText(el.value); say({ ok: true, summary: "Copied. Paste it into your message." }); } catch { say({ ok: true, summary: "Select the text below and copy it." }); } } finally { done(); } } }, "Copy diagnostic report")) : null,
      h("p", { class: "meta", id: "faces-selftest-result", "aria-live": "polite" }),
      h("textarea", { id: "faces-report", readonly: "", rows: "12", hidden: "", style: "width:100%;font-family:monospace;font-size:12px" })
      ));
    parts.push(h("div", { class: "card", id: "faces-scan-card" },
      h("h2", {}, "Looking at photographs"),
      v.engine ? h("p", { class: "meta" }, `${v.scanned} photograph${v.scanned === 1 ? "" : "s"} looked at. It runs on this computer; it can take a few seconds for each one.`) : h("p", { class: "meta", id: "faces-no-engine" }, "This computer has no face reader yet, so no photograph is looked at. Everything else works."),
      job?.state === "working" ? h("p", { id: "faces-progress", "aria-live": "polite" }, `Looking… ${job.done} of ${job.total}${job.failed ? `, ${job.failed} it could not read` : ""}`) : null,
      job?.state === "working" && job.idleMs > 30000 ? h("p", { class: "meta", id: "faces-slow" }, `Still on photograph ${Math.min(job.done + 1, job.total)} of ${job.total}. A slow computer can take a minute for one; if the reader does not answer in two minutes it is stopped and you will be told why.`) : null,
      job?.state === "done" && job.failed ? h("p", { class: "bad", id: "faces-some-failed" }, `${job.failed} photograph${job.failed === 1 ? "" : "s"} could not be read${job.lastProblem ? `: ${job.lastProblem}` : "."}`) : null,
      job?.state === "failed" ? h("p", { class: "bad", id: "faces-failed" }, job.message ?? "That didn't finish.") : null,
      job?.state === "stopped" ? h("p", { class: "meta" }, "Stopped when the desk locked. Sign in and look again; what was already read is kept.") : null,
      job?.state === "working" && job.current ? h("p", { class: "meta", id: "faces-current" }, `Now: picture ${job.current.n} of ${job.total}, ${({ opening: "opening the file", looking: "the reader is looking", saving: "saving what it found" })[job.current.stage] ?? job.current.stage}.`) : null,
      job && job.state !== "working" && job.summary ? h("p", { id: "faces-summary", "aria-live": "polite" }, job.summary) : null,
      v.engine && job?.state !== "working" ? h("div", { class: "actions" }, h("button", { type: "button", class: "primary", id: "faces-scan", onclick: (e) => { const done = busy(e.currentTarget, "Starting…"); act("faces-scan", {}).finally(done); } }, v.scanned ? "Look at new photographs" : "Look at my photographs")) : null,
));
    clearTimeout(timer);
    if (job?.state === "working") timer = setTimeout(() => location.hash.startsWith("#/people") && draw(), 1500);
    const cluster = v.proposals.filter((p) => p.kind === "cluster");
    const matches = v.proposals.filter((p) => p.kind === "match");
    parts.push(h("h2", {}, `Who is this? (${cluster.length})`));
    if (!cluster.length) parts.push(h("p", { class: "quiet" }, "Nothing to name. When two or more photographs seem to show the same person, they appear here."));
    const clusterPage = pagerFor(cluster.length, "cluster", draw, "Showing");
    for (const p of cluster.slice(clusterPage.start, clusterPage.end)) {
      const input = h("input", { placeholder: "Who is it?", "aria-label": "Who is it?", autocomplete: "off" });
      const known = v.people.length ? h("select", { "aria-label": "Or an existing person" }, h("option", { value: "" }, "…or someone already named"), ...v.people.map((x) => h("option", { value: x.id }, personLabel(x)))) : null;
      parts.push(h("div", { class: "card", "data-proposal": p.id },
        h("strong", {}, `These ${p.photographs} photographs show the same person. Who is it?`),
        h("div", { class: "faces-row", style: "display:flex;gap:8px;flex-wrap:wrap;margin:8px 0" }, ...p.faces.map((f) => h("div", {}, faceCrop(f), h("button", { type: "button", class: "link", "data-separate": f.key, title: "This isn't the same person", onclick: () => act("faces-separate", { keys: [f.key] }) }, "Not them")))),
        h("div", { class: "actions" }, input, known, h("button", { type: "button", class: "primary", "data-name": p.id, onclick: () => {
          const payload = { keys: p.faces.map((f) => f.key) };
          if (known?.value) payload.person = known.value; else payload.name = input.value;
          if (!payload.person && !payload.name.trim()) return say({ ok: false, refusal: "Say who it is." });
          act("faces-name", payload);
        } }, "That's them"))));
    }
    parts.push(clusterPage.bar);
    parts.push(h("h2", {}, `Is this someone you've named? (${matches.length})`));
    if (!matches.length) parts.push(h("p", { class: "quiet" }, "No new photographs look like someone you have named."));
    const matchPage = pagerFor(matches.length, "match", draw, "Showing");
    for (const p of matches.slice(matchPage.start, matchPage.end)) parts.push(h("div", { class: "card", "data-proposal": p.id },
      h("div", { style: "display:flex;gap:12px;align-items:center" }, faceCrop(p.faces[0]), h("div", {}, h("strong", {}, `Is this ${p.name}?`), h("p", { class: "meta" }, "A suggestion only. It changes nothing until you say yes."))),
      h("div", { class: "actions" },
        h("button", { type: "button", class: "primary", "data-yes": p.id, onclick: () => act("faces-answer", { keys: [p.faces[0].key], person: p.person, yes: true }) }, "Yes"),
        h("button", { type: "button", "data-no": p.id, onclick: () => act("faces-answer", { keys: [p.faces[0].key], person: p.person, yes: false }) }, "No, not them"))));
    parts.push(matchPage.bar);
    const needle = pv.search.trim().toLowerCase();
    const found = needle ? v.people.filter((x) => `${x.name} ${x.id}`.toLowerCase().includes(needle)) : v.people;
    const peoplePage = pagerFor(found.length, "people", draw, "Showing");
    parts.push(h("h2", {}, `People you've named (${v.people.length})`));
    if (v.people.length > 5) parts.push(h("label", { class: "field" }, h("span", { class: "meta" }, "Find a person by name or number"), h("input", { type: "search", id: "people-search", value: pv.search, autocomplete: "off", oninput: (e) => { pv.search = e.target.value; pv.people = 0; const at = e.target.selectionStart; draw().then(() => { const el = document.getElementById("people-search"); el?.focus(); el?.setSelectionRange(at, at); }); } })), needle ? h("p", { class: "meta", id: "people-found" }, `${found.length} of ${v.people.length} match “${pv.search.trim()}”.`) : null);
    if (!v.people.length) parts.push(h("p", { class: "quiet" }, "No one yet."));
    if (dupNames.size) parts.push(h("p", { class: "meta", id: "people-duplicate-names" }, `${[...dupNames].length} name${dupNames.size === 1 ? " is" : "s are"} used by more than one person here (${[...v.people.filter((x) => dupNames.has(x.name.toLowerCase())).map((x) => `${x.name}: ${x.photographs} photograph${x.photographs === 1 ? "" : "s"}, ${x.id}`)].join("; ")}). If they are the same person, use "Same person as…" on one of them.`));
    for (const p of found.slice(peoplePage.start, peoplePage.end)) {
      const merge = v.people.length > 1 ? h("select", { "aria-label": `Fold ${p.name} into…` }, h("option", { value: "" }, "Same person as…"), ...v.people.filter((x) => x.id !== p.id).map((x) => h("option", { value: x.id }, mergeLabel(x)))) : null;
      parts.push(h("div", { class: "card", "data-person": p.id },
        h("strong", {}, p.name), h("span", { class: "meta" }, `  ${p.photographs} photograph${p.photographs === 1 ? "" : "s"}. Private: not shown to visitors.`),
        h("div", { style: "display:flex;gap:8px;flex-wrap:wrap;margin:8px 0" }, ...p.faces.map((f) => h("div", {}, faceCrop(f, 64), h("button", { type: "button", class: "link", title: "Take this one out. It won't be grouped with them again.", onclick: () => act("faces-separate", { keys: [f.key] }) }, "Not them")))),
        h("div", { class: "actions" },
          merge,
          merge ? h("button", { type: "button", onclick: () => merge.value && confirm(`Treat ${mergeLabel(p)} and ${mergeLabel(v.people.find((x) => x.id === merge.value))} as one person? ${p.name} will be folded into the one you picked.`) && act("faces-merge", { keep: merge.value, gone: p.id }) }, "Merge") : null,
          h("button", { type: "button", onclick: () => { const n = prompt("Their name", p.name); if (n) act("faces-rename", { id: p.id, name: n }); } }, "Rename"),
          h("button", { type: "button", class: "danger", "data-forget": p.id, onclick: (e) => forgetDialog(p, e.target.closest(".card"), act) }, "Forget"))));
    }
    parts.push(peoplePage.bar);
    parts.push(h("p", { class: "meta" }, "It gets stricter or looser slowly as you answer. ", h("details", { id: "faces-strictness" }, h("summary", {}, "Show the number"), `Matching strictness: ${v.threshold} (kept between ${v.bounds[0]} and ${v.bounds[1]}). `, v.cutoffChanges.length ? h("button", { type: "button", class: "link", id: "faces-revert", onclick: () => act("faces-revert", {}) }, "Undo the last change") : null)));
    // The work comes first; the counting sheet and the reader's checks come after it.
    if (v.people.length) parts.push(countingCard(v));
    parts.push(trouble);
    body.replaceChildren(...parts.flat());
  };
  draw();
  return out;
}

function phonesDesk() {
  const out = [h("h1", {}, "Phones")];
  if (S.tier !== "owner") return [h("p", { class: "quiet" }, "Phones are the owner's to manage.")];
  const panel = h("div");
  if (!S.vault?.present) out.push(h("div", { class: "card warn", id: "phones-need-register" }, h("strong", {}, "Pairing a phone needs the private register"), h("p", {}, "A phone is paired with the same key that seals your photographs and private details, so the register has to be switched on first. It takes a minute."), h("a", { class: "primary", href: "#/register", id: "phones-to-register" }, "Turn on the private register")));
  const list = h("div", { class: "card" }, h("h2", {}, "Paired phones"), h("p", { class: "meta" }, "Loading…"));
  let timer;
  const draw = async () => {
    const d = await call("devices");
    if (d.ok === false) return;
    list.replaceChildren(h("h2", {}, "Paired phones"));
    if (!d.devices.length) list.append(h("p", { class: "meta" }, "No phone is paired yet."));
    for (const dev of d.devices) list.append(deviceRow(dev, draw));
    return d;
  };
  const needsAccess = !!APP && !APP.phone;
  const add = h("div", { class: "card" }, h("h2", {}, "Add a phone"),
    needsAccess ? h("p", { class: "bad", id: "add-phone-blocked" }, "Turn on phone access above first. A phone can only reach this computer once it is on.") : null,
    h("p", { class: "meta" }, "Pair your own phone so you can photograph things straight into the collection and sign in with your fingerprint. The code works once and lasts five minutes."),
    h("div", { class: "actions" }, h("button", { type: "button", class: "primary", id: "add-phone", disabled: needsAccess, onclick: async (e) => {
      const done = busy(e.target, "Opening…");
      const r = await call("pair-open", {});
      done();
      if (r.ok === false) return say(r);
      const before = (await call("devices")).devices?.length ?? 0;
      panel.replaceChildren(pairingPanel(r, async () => { await call("pair-close", {}); clearInterval(timer); panel.replaceChildren(); }));
      clearInterval(timer);
      timer = setInterval(async () => {
        if (location.hash.indexOf("phones") < 0) return clearInterval(timer);
        const d = await call("devices");
        if (d.devices && d.devices.length > before) {
          clearInterval(timer);
          const dev = d.devices[d.devices.length - 1];
          panel.replaceChildren(h("div", { class: "card ok-card" }, h("h2", {}, `${dev.name} is paired`), h("p", {}, "The code has been used and is closed.")));
          draw();
        }
      }, 1500);
    } }, "Add a phone")));
  const asleep = (h("p", { class: "meta", id: "phones-asleep" }, "Your phone can only reach the archive while this laptop is on, awake and running Museumwright. If it is asleep or closed, the phone shows its own “can't reach” message: open the program on the laptop and try again."));
  const pa = S.pairingAttempts;
  const attemptsLine = pa && pa.tried ? h("p", { class: "meta", id: "pair-attempts" }, `Since Museumwright opened: ${pa.claimed} pairing${pa.claimed === 1 ? "" : "s"} worked${pa.refused ? `, ${pa.refused} code${pa.refused === 1 ? " was" : "s were"} refused` : ""}${pa.closedByTries ? `; ${pa.closedByTries} code window${pa.closedByTries === 1 ? " was" : "s were"} closed after wrong tries` : ""}.`) : null;
  out.push(...(APP && !APP.phone ? [phoneCard(APP)] : []), add, panel, list, asleep, attemptsLine);
  draw().then((d) => {
    if (d && !d.secure) add.after(h("div", { class: "card" }, h("h2", {}, "This desk isn't on a secure address yet"),
      ...(APP
        ? [h("p", {}, "A phone only allows fingerprint sign-in and the camera on a secure address. Turn on phone access on the Status page; the program does the rest."), h("p", {}, h("a", { href: "#/status", id: "phones-to-status" }, "Open the Status page"))]
        : [h("p", {}, "A phone only allows fingerprint sign-in and the camera on a secure address. Restart the desk with:"), h("p", { class: "mono" }, "mw desk --https --host 0.0.0.0"),
           h("p", { class: "meta" }, "That makes a certificate on this computer and serves the desk over it. Only do this on a network you trust.")])));
  });
  return out;
}

/** A QR picture of some text, drawn locally (nothing is sent anywhere). Returns a canvas, or null if it cannot be made. */
function qrCanvas(text, size = 200) {
  try {
    const q = qrcode(0, "M");
    q.addData(text);
    q.make();
    const n = q.getModuleCount();
    const cell = Math.max(3, Math.floor(size / (n + 8)));
    const px = cell * (n + 8);
    const c = h("canvas", { width: px, height: px, role: "img", "aria-label": "A QR code. Point the phone's camera at it." });
    c.style.width = c.style.height = `${px}px`;
    const g = c.getContext("2d");
    g.fillStyle = "#fff";
    g.fillRect(0, 0, px, px);
    g.fillStyle = "#000";
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (q.isDark(y, x)) g.fillRect((x + 4) * cell, (y + 4) * cell, cell, cell);
    return c;
  } catch { return null; }
}

function pairingPanel(r, cancel) {
  const left = h("span", { class: "meta" });
  const end = Date.parse(r.expires);
  const tick = () => {
    const s = Math.max(0, Math.round((end - Date.now()) / 1000));
    left.textContent = s ? `Closes in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}` : "Closed. Start again for a new code.";
  };
  tick();
  const t = setInterval(() => (document.body.contains(left) ? tick() : clearInterval(t)), 1000);
  const qr1 = r.caUrl ? qrCanvas(r.caUrl) : null;
  const qr2 = qrCanvas(r.url);
  if (qr1) qr1.id = "pair-qr-ca";
  if (qr2) qr2.id = "pair-qr";
  const qr0 = r.setupUrl ? qrCanvas(r.setupUrl) : null;
  if (qr0) qr0.id = "pair-qr-setup";
  if (qr0) {
    return h("div", { class: "card pairing" }, h("h2", {}, "On your phone"),
      h("p", {}, h("strong", {}, "Scan this with your phone's camera. "), "Your phone will ask once to trust this box. After that, fingerprint only."),
      qr0,
      h("p", { class: "meta" }, "The page it opens checks that the certificate is the one this computer made before it asks you to install anything. If the check fails it says so and installs nothing."),
      h("details", {}, h("summary", {}, "Another way, or if the picture will not scan"),
        h("p", { class: "meta" }, "Open this address on the phone and type the six digits, once the phone trusts this box:"),
        h("p", { class: "mono" }, r.url.replace(/#.*/, "")),
        h("p", { class: "mono big-code", id: "pair-code" }, r.code),
        qr1 ?? null, qr2 ?? null),
      h("div", { class: "actions" }, left, h("button", { type: "button", onclick: cancel }, "Cancel")));
  }
  return h("div", { class: "card pairing" }, h("h2", {}, "On your phone"),
    r.caUrl ? h("div", {}, h("p", {}, h("strong", {}, "1. Trust this computer, once. "), "Your phone will ask once to trust this box. After that, fingerprint only. Point the phone's camera at this, open the link, and install the certificate:"),
      qr1 ?? null,
      h("p", { class: "mono" }, r.caUrl),
      h("p", { class: "meta" }, "This computer made that certificate itself. It only vouches for this computer's own address, so the phone will accept the desk as secure. Nothing leaves your network, and you can remove it in the phone's settings any time.")) : h("p", { class: "warn" }, `This desk isn't on a secure address, so a phone can't be paired safely yet. ${APP ? "Turn on phone access on the Status page." : "Restart it with  mw desk --https --host 0.0.0.0."}`),
    h("p", {}, h("strong", {}, r.caUrl ? "2. Then scan this. " : "Scan this. "), "The phone opens the desk, asks for your fingerprint, face or screen lock, and it is paired."),
    qr2 ?? null,
    h("p", { class: "meta" }, "If the picture will not scan, open this address on the phone and type the six digits:"),
    h("p", { class: "mono" }, r.url.replace(/#.*/, "")),
    h("p", { class: "mono big-code", id: "pair-code" }, r.code),
    h("div", { class: "actions" }, left, h("button", { type: "button", onclick: cancel }, "Cancel")));
}

function deviceRow(dev, redraw) {
  const confirm = h("form", { class: "inline revoke", hidden: true },
    h("p", { class: "warn" }, `Revoke ${dev.name}? It is signed out at once and its key stops working. The vault key changes and everything is sealed again, so nothing that phone kept can open anything. Your passcode and recovery code stay the same. Every other sign-in has to sign in again, and any other paired phone must be paired again before it can open private details (its fingerprint sign-in still works for everything else).`),
    h("label", { class: "field" }, h("span", {}, "Your passcode, to confirm"), h("input", { type: "password", name: "passcode", required: true, autocomplete: "current-password" })),
    h("div", { class: "actions" }, h("button", { type: "submit", class: "danger" }, `Revoke ${dev.name}`), h("button", { type: "button", onclick: () => (confirm.hidden = true) }, "Keep it")));
  confirm.addEventListener("submit", async (e) => {
    e.preventDefault();
    const r = await call("device-revoke", { id: dev.id, passcode: new FormData(confirm).get("passcode") });
    say(r.ok === false ? r : { ok: true, summary: `${dev.name} is revoked and the key is changed.` });
    redraw();
  });
  return h("div", { class: "device" },
    h("div", { class: "row" }, h("div", {}, h("strong", {}, dev.name), h("div", { class: "meta" }, `Paired ${when(dev.created)} · last used ${when(dev.last)}`)),
      h("button", { type: "button", class: "danger", onclick: () => (confirm.hidden = !confirm.hidden) }, "Revoke")),
    confirm);
}

/* ── This phone's saved key. The vault key is handed to the phone once, at pairing, and kept here wrapped:
      with the passkey's own secret (PRF) where the phone offers one, so only your fingerprint or face can unwrap it;
      otherwise with a key the browser holds and will not export, and the box still refuses to sign in without the fingerprint. ── */

const enc = (b) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const dec = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const store = () => new Promise((ok, fail) => {
  const r = indexedDB.open("mw-phone", 1);
  r.onupgradeneeded = () => r.result.createObjectStore("kv");
  r.onsuccess = () => ok(r.result);
  r.onerror = () => fail(r.error);
});
const kv = async (mode, k, v) => {
  const db = await store();
  return new Promise((ok, fail) => {
    const t = db.transaction("kv", mode === "get" ? "readonly" : "readwrite").objectStore("kv");
    const q = mode === "get" ? t.get(k) : mode === "put" ? t.put(v, k) : t.delete(k);
    q.onsuccess = () => ok(q.result);
    q.onerror = () => fail(q.error);
  });
};
const prfKey = async (out) => crypto.subtle.deriveKey({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(32), info: new TextEncoder().encode("mw-phone-key") }, await crypto.subtle.importKey("raw", out, "HKDF", false, ["deriveKey"]), { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
const PRF_SALT = new TextEncoder().encode("museumwright phone key v1").buffer;

async function wrapForPhone(keyBytes, credential, credId) {
  let wk, mode = "local";
  const prf = credential.getClientExtensionResults().prf;
  if (prf?.enabled || prf?.results?.first) {
    const out = prf.results?.first ?? (await navigator.credentials.get({ publicKey: { challenge: crypto.getRandomValues(new Uint8Array(32)), allowCredentials: [{ type: "public-key", id: dec(credId) }], userVerification: "required", extensions: { prf: { eval: { first: PRF_SALT } } } } }).catch(() => null))?.getClientExtensionResults().prf?.results?.first;
    if (out) {
      wk = await prfKey(out);
      mode = "prf";
    }
  }
  if (!wk) wk = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, wk, keyBytes);
  return { mode, wk: mode === "local" ? wk : undefined, iv, ct };
}

async function phoneSignIn() {
  const saved = await kv("get", "device");
  if (!saved) return say({ ok: false, refusal: "This phone isn't paired. Sign in with your passcode." });
  const begin = await call("passkey-begin", {});
  const got = await navigator.credentials.get({ publicKey: { challenge: dec(begin.challenge), rpId: begin.rpId, allowCredentials: [{ type: "public-key", id: dec(saved.cred) }], userVerification: "required", extensions: saved.mode === "prf" ? { prf: { eval: { first: PRF_SALT } } } : undefined } }).catch((e) => ({ error: e }));
  if (got.error) return say({ ok: false, refusal: "The fingerprint check didn't finish. Try again, or sign in with your passcode." });
  const r = await call("passkey-finish", { id: saved.cred, assertion: { clientDataJSON: enc(got.response.clientDataJSON), authenticatorData: enc(got.response.authenticatorData), signature: enc(got.response.signature) } });
  if (r.ok === false) return say(r);
  if (saved.wrapped) {
    try {
      const wk = saved.mode === "prf" ? await prfKey(got.getClientExtensionResults().prf.results.first) : saved.wk;
      const k = await crypto.subtle.decrypt({ name: "AES-GCM", iv: saved.wrapped.iv }, wk, saved.wrapped.ct);
      const u = await call("session-key", { key: btoa(String.fromCharCode(...new Uint8Array(k))) });
      if (u.ok === false) {
        await kv("del", "device");
        await call("logout", {});
        await refresh();
        return say({ ok: false, refusal: u.refusal });
      }
    } catch {
      await kv("del", "device");
      await call("logout", {});
      await refresh();
      return say({ ok: false, refusal: "This phone's saved key couldn't be opened. Sign in with your passcode and pair the phone again." });
    }
  }
  await refresh();
}

/** What the phone sees at the address: type the code, name the phone, confirm with a fingerprint. */
function pairScreen(arg) {
  const f = h("form", { class: "card" }, h("h1", {}, "Pair this phone"),
    h("p", { class: "meta", id: "pair-intro" }, arg ? "The code came with the picture you scanned. Tap the button, then use your fingerprint, face or screen lock." : "Type the six digits the desk is showing.", " It works once. Then your phone will ask for your fingerprint, face or screen lock: that is how this phone will sign in from now on. Your passcode still works too."),
    h("label", { class: "field", hidden: !!arg }, h("span", {}, "Pairing code (six digits)"), h("input", { type: "text", name: "code", inputmode: "numeric", autocomplete: "off", required: true, value: arg ?? "", id: "pair-code-input" })),
    h("label", { class: "field" }, h("span", {}, "What to call this phone"), h("input", { type: "text", name: "name", required: true, value: "My phone" })),
    h("div", { class: "actions" }, h("button", { type: "submit", class: "primary" }, "Pair this phone")));
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    if (!window.PublicKeyCredential || !window.isSecureContext) return say({ ok: false, refusal: "This phone can't use its fingerprint here yet. Open the desk by its name, like mill.local, then try again." });
    const claim = await call("pair-claim", Object.fromEntries(new FormData(f)));
    if (claim.ok === false) return say(claim);
    let made;
    try {
      made = await navigator.credentials.create({ publicKey: { challenge: dec(claim.challenge), rp: claim.rp, user: { id: dec(claim.user.id), name: claim.user.name, displayName: claim.user.name }, pubKeyCredParams: [{ type: "public-key", alg: -7 }], authenticatorSelection: { residentKey: "preferred", userVerification: "required" }, attestation: "none", extensions: { prf: {} } } });
    } catch {
      return say({ ok: false, refusal: "The fingerprint step didn't finish, so nothing was paired. Ask the desk for a new code and try again." });
    }
    const credId = enc(made.rawId);
    const r = await call("pair-register", { ticket: claim.ticket, credential: { clientDataJSON: enc(made.response.clientDataJSON), attestationObject: enc(made.response.attestationObject) } });
    if (r.ok === false) return say(r);
    // The box hands over the key only now that the passkey is registered; it is wrapped here and never stored bare.
    const wrapped = r.key ? await wrapForPhone(Uint8Array.from(atob(r.key), (c) => c.charCodeAt(0)), made, credId).catch(() => undefined) : undefined;
    await kv("put", "device", { id: r.id, cred: credId, mode: wrapped?.mode, wk: wrapped?.wk, wrapped: wrapped && { iv: wrapped.iv, ct: wrapped.ct } });
    notice.hidden = true;
    f.replaceChildren(h("h1", {}, `${r.name} is paired`), h("p", {}, wrapped ? "From now on this phone signs in with your fingerprint, face or screen lock." : "Paired. This connection wasn't secure enough to hand this phone the key, so it can't open private details until it is paired over https."), h("div", { class: "actions" }, h("button", { type: "button", class: "primary", onclick: () => { location.hash = ""; refresh(); } }, "Go to the desk")));
  });
  view.className = "narrow";
  return f;
}

function registerDesk() {
  if (S.tier !== "owner") return [h("p", { class: "quiet" }, "The register is the owner's to manage.")];
  const v = S.vault ?? {};
  const out = [h("h1", {}, "Private register")];
  const recoverBox = h("div");
  if (!v.present) {
    const f = h("form", { class: "card" },
      h("h2", {}, "Turn on the private register"),
      h("p", {}, "Prices, values, locations and notes are sealed with a key made from your passcode. You will be shown a recovery code once: print it and keep it somewhere safe."),
      h("p", { class: "warn" }, "If you lose both your passcode and the recovery code, the private details are lost. Nobody, including whoever runs this computer, can recover them."),
      h("label", { class: "field" }, h("span", {}, "Your owner passcode, to confirm"), h("input", { type: "password", name: "passcode", required: true, autocomplete: "current-password" })),
      h("div", { class: "actions" }, h("button", { type: "submit", class: "primary" }, "Turn on")));
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const r = await call("vault-init", Object.fromEntries(new FormData(f)));
      if (r.ok === false) return say(r);
      f.replaceWith(recoveryCard(r.recovery, () => refresh(false)));
    });
    out.push(f);
    return out;
  }
  out.push(backupBanner(),
    S.vault?.ocrHistory ? h("div", { class: "card" }, h("h2", {}, "Words read from photographs"), h("p", { class: "meta" }, "An older version kept the words read off photographs inside each item's record. They are sealed now, but the museum's git history still holds that older text: it is not rewritten. Anything already pushed to GitHub keeps it too.")) : null,
    h("div", { class: "card" }, h("h2", {}, "Encrypted backup"), h("p", { class: "meta" }, "One file holding every photograph, the words read off them, and every private detail, sealed. It opens with your passcode or recovery code and shows nothing without them. Backups made by this version open in this version of Museumwright or newer, not in an older one. Backups made by older versions still open here."),
      h("button", { type: "button", class: "primary", onclick: async (e) => {
        const btn = e.currentTarget;
        const done = busy(btn, "Sealing…");
        const stop = backupProgress(btn);
        let res, blob;
        try {
          res = await fetch("/desk/api/backup", { credentials: "same-origin" });
          stop();
          if (res.ok) { btn.textContent = "Downloading…"; blob = await res.blob(); }
        } catch {
          stop(); done();
          return say({ ok: false, refusal: "The backup didn't finish: Museumwright stopped answering part-way. Nothing was saved, and any earlier backup is untouched. Check the program is still running, then try again." });
        }
        done();
        if (!res.ok) return say({ ok: false, refusal: (await res.json().catch(() => ({}))).refusal ?? "The backup didn't finish. Nothing was saved, and any earlier backup is untouched. Try again." });
        const url = URL.createObjectURL(blob);
        const a = h("a", { href: url, download: "collection-private.mwbackup" });
        document.body.append(a);
        a.click();
        a.remove();
        say({ ok: true, summary: "Backup downloaded. Keep a copy off this computer, and the anchor below." });
        await refresh(false);
      } }, "Download a sealed backup")),
    anchorCard());
  const tiers = h("div", { class: "card" }, h("h2", {}, "Who may come in"),
    h("p", { class: "meta" }, "Each way in has its own passcode. Family or executor can read the register. An operator runs the archive and never sees values."));
  for (const [tier, label] of [["family", "Family or executor"], ["operator", "Operator"]]) {
    const f = h("form", { class: "inline" }, h("span", { class: "tier" }, label, h("span", { class: "chip" }, S.vault?.tiers?.[tier] ?? "")), h("input", { type: "password", name: "passcode", placeholder: "New passcode (8 or more)", autocomplete: "new-password", required: true }), h("button", { type: "submit" }, "Set"));
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const r = await call("tier-set", { tier, passcode: new FormData(f).get("passcode") });
      say(r.ok === false ? r : { ok: true, summary: `${label} can now sign in with that passcode.` });
      f.reset();
    });
    tiers.append(f);
  }
  out.push(reportsCard());
  const shared = S.privateFor ?? {};
  if (S.vault?.tiers?.appraiser === "set") tiers.append(h("p", { class: "warn", id: "old-appraiser" }, "An earlier version let you set an appraiser's passcode. It opens nothing here now, but it still opens any backup or copy made while it was set. Change the key below, make a new backup, and don't give the older ones to anyone."));
  tiers.append(h("h3", {}, "Records you mark private"), h("p", { class: "meta" }, "By default only you see them. Tick a way in to let it see the records you marked private (their photographs, words and values stay sealed from anyone without the key)."),
    ...[["family", "Family or executor"], ["operator", "Operator"]].map(([tier, label]) => privateShare(tier, label, shared[tier] === true)));
  out.push(tiers, h("div", { class: "card" }, h("h2", {}, "This desk"), h("p", { class: "meta" }, APP ? (APP.phone ? "Phone access is on, so this desk answers other devices on your Wi-Fi network, and anyone there can reach the sign-in page. You turn it off on the Status page." : "Phone access is off, so this desk answers this computer only. You turn it on from the Status or Phones page.") : "It listens on this computer only. To let a phone in, restart it with  mw desk --host 0.0.0.0  and only on a network you trust.", " It locks itself after 15 minutes idle."),
    h("button", { type: "button", onclick: async () => { await call("lock", {}); S = null; await refresh(); } }, "Lock now"), passcodeForm(), rotateForm()), recoverBox);
  const log = h("div", { class: "card" }, h("h2", {}, "Access log"), h("p", { class: "meta" }, "Who did what, and when. It never records a value."));
  out.push(log);
  call("audit").then((a) => {
    if (a.ok === false) return;
    let shown = 40;
    const table = h("table", { class: "plain" });
    const more = h("button", { type: "button", id: "log-more" }, "Show 100 more");
    const how = h("p", { class: "meta", id: "log-count", "aria-live": "polite" });
    const paint = () => {
      const rows = a.entries.slice().reverse().slice(0, shown);
      table.replaceChildren(...rows.map((e) => h("tr", {}, h("td", { title: e.t }, localTime(e.t)), h("td", {}, e.who), h("td", {}, e.tier), h("td", {}, [e.action, e.item, e.field].filter(Boolean).join(" · ")))));
      how.textContent = `Showing the latest ${rows.length} of ${a.entries.length} entries.`;
      more.hidden = rows.length >= a.entries.length;
    };
    more.onclick = () => { shown += 100; paint(); };
    paint();
    log.append(h("p", { class: a.intact && !a.torn ? "meta" : "warn", id: "log-integrity" }, !a.intact ? "The log has been altered." : a.torn ? `${a.torn} damaged line${a.torn === 1 ? "" : "s"} in the log could not be read and ${a.torn === 1 ? "was" : "were"} skipped. The lines that can be read agree with each other, but the log is not whole.` : "The log is intact."), how, table, more);
  });
  return out;
}

function locationsDesk() {
  const out = [h("h1", {}, "Locations")];
  const body = h("div", {}, h("p", { class: "meta" }, "Loading…"));
  const writable = S.tier === "owner";
  call("locations").then((r) => {
    if (r.status === 423) return body.replaceChildren(h("p", { class: "meta" }, "Locations are kept in the private register. ", h("a", { href: "#/register" }, "Open the register")));
    if (r.ok === false) return body.replaceChildren(h("p", { class: "bad" }, r.refusal));
    const form = h("form", { class: "card inline" }, h("label", { class: "field" }, h("span", {}, "New location"), h("input", { name: "name", required: true, placeholder: "Fireproof safe, study" })), h("label", { class: "field" }, h("span", {}, "Where exactly"), h("input", { name: "detail" })), h("button", { type: "submit" }, "Add"));
    form.addEventListener("submit", async (e) => {
      e.preventDefault();
      say(await call("location-save", Object.fromEntries(new FormData(form))));
      await refresh();
    });
    body.replaceChildren(writable ? form : null, ...r.locations.map((l) => h("div", { class: "card" }, h("h3", {}, l.name), l.detail ? h("p", { class: "meta" }, l.detail) : null, l.items.length ? h("p", {}, l.items.map((i) => h("a", { href: `#/item/${i}`, class: "chip" }, i))) : h("p", { class: "meta" }, "Nothing here yet."))),
      r.unplaced.length ? h("div", { class: "card" }, h("h3", {}, "No location yet"), h("p", {}, r.unplaced.map((i) => h("a", { href: `#/item/${i}`, class: "chip" }, i)))) : null);
  });
  return [out, body];
}

function appraiserDesk() {
  return [h("h1", {}, "This way in is off"), h("p", {}, "Ask the owner for a report of the items they want you to see.")];
}

/** Your own insurance report, and one to hand to an appraiser: only the items ticked, and nothing private. */
function reportsCard() {
  const items = S.records.filter((r) => Array.isArray(r.source?.bytes_hashes));
  const form = h("form", { id: "share-report" },
    h("div", { class: "pick" }, ...items.map((r) => h("label", { class: "check" }, h("input", { type: "checkbox", name: "item", value: r.id }), ` ${r.title || r.id}`))),
    h("div", { class: "actions" }, h("button", { type: "submit" }, "Download a report of the ticked items")));
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const ids = new FormData(form).getAll("item");
    if (!ids.length) return say({ ok: false, refusal: "Tick at least one item." });
    const res = await fetch(`/desk/api/insurance.pdf?items=${ids.map(encodeURIComponent).join(",")}`, { credentials: "same-origin" });
    if (!res.ok) return say({ ok: false, refusal: (await res.json().catch(() => ({}))).refusal ?? "The report wasn't made. Try again." });
    const url = URL.createObjectURL(await res.blob());
    const a = h("a", { href: url, download: "items-report.pdf" });
    document.body.append(a);
    a.click();
    a.remove();
    say({ ok: true, summary: `Report of ${ids.length} item${ids.length === 1 ? "" : "s"} downloaded. Look it over before you send it.` });
  });
  return h("div", { class: "card", id: "reports" }, h("h2", {}, "Reports"),
    h("p", { class: "meta" }, "Your insurance report has every item, with its values and where it is kept. It is for you and your insurer: don't send it to anyone else."),
    h("a", { class: "button", href: "/desk/api/insurance.pdf", download: "insurance-report.pdf" }, "Download my insurance report (PDF)"),
    h("h3", {}, "For an appraiser"),
    h("p", { class: "meta" }, "Tick the items they may see. The report has each one's photograph, title and public details. It leaves out values, places, serial and certificate numbers and past owners. A photograph can still show a number, so check them first."),
    items.length ? form : h("p", { class: "quiet" }, "No items yet."));
}

/* ── Both Stand: disagreements standing ───────────────────────── */

/** A span's words, from the records the desk has. */
function spanText(key) {
  const [rid, pid] = key.startsWith("plate:") ? [key.slice(6), null] : key.split("#");
  const r = S.records.find((x) => x.id === rid);
  if (!r) return null;
  return pid ? (r.passages ?? []).find((p) => p.id === pid)?.text ?? null : r.caption ?? "";
}

/** "Where do we disagree with ourselves?": the owner's reading list, in order of most evidence then oldest. Never a verdict. */
function agendaCard() {
  const box = h("section", { class: "panel", id: "bs-agenda" }, h("h2", {}, "Where do we disagree with ourselves?"), h("p", { class: "quiet" }, "Loading…"));
  call("both-stand-agenda").then((r) => {
    if (r.ok === false) return box.replaceChildren(h("h2", {}, "Where do we disagree with ourselves?"), h("p", { class: "bad" }, r.refusal));
    const list = h("ol", {});
    const order = h("select", { id: "bs-agenda-order", "aria-label": "Order" }, h("option", { value: "evidence" }, "Most evidence first"), h("option", { value: "date" }, "Earliest date believed first"));
    const believedWords = (p) => [p.believed.a ? `first side believed ${p.believed.a}` : "", p.believed.b ? `second side believed ${p.believed.b}` : ""].filter(Boolean).join("; ");
    const draw = () => {
      const rows = order.value === "date" ? [...r.pairs].sort((x, y) => (x.believed.earliest ?? "9999").localeCompare(y.believed.earliest ?? "9999") || x.id.localeCompare(y.id)) : r.pairs;
      list.replaceChildren(...rows.map((p) => h("li", { "data-agenda": p.id }, h("a", { href: `#${p.id}`, onclick: (e) => { e.preventDefault(); document.getElementById(p.id)?.scrollIntoView(); } }, p.title), ` (open ${p.ageDays} day${p.ageDays === 1 ? "" : "s"}). ${p.first} ${p.second}`, believedWords(p) ? h("span", { class: "meta" }, ` Dates, as you wrote them: ${believedWords(p)}.`) : null)));
    };
    order.addEventListener("change", draw);
    draw();
    box.replaceChildren(h("h2", {}, "Where do we disagree with ourselves?"), h("p", { class: "meta" }, r.label), h("label", { class: "field" }, h("span", {}, "Order"), order), list);
  });
  return box;
}

function bothStand() {
  const entries = S.bothStand ?? [];
  const notes = S.bothStandNotes ?? { toolsCurrent: true, toolFiles: [], waiting: [] };
  const panels = [];
  if (!notes.toolsCurrent) {
    const slot = h("div");
    panels.push(h("section", { class: "panel", id: "bs-tools" },
      h("h2", {}, "Update the museum's tools"),
      h("p", {}, `This museum's publishing tools are older than the desk's (${notes.toolFiles.length} file${notes.toolFiles.length === 1 ? "" : "s"} differ). Both Stand is paused for now: a new entry can't be saved until they are brought up to date, because the older tools could publish it by mistake. Your existing entries are safe. Press the button to see what will be replaced; nothing changes until you confirm.`),
      h("div", { class: "actions" }, h("button", { type: "button", id: "bs-tools-go", onclick: (e) => previewThenWrite(slot, "tools-update", {}, e.currentTarget) }, "See what will be replaced…")), slot));
  }
  const mv = S.sealedMove;
  if (mv && mv.canSeal && mv.waiting.length) {
    const slot = h("div");
    panels.push(h("section", { class: "panel", id: "bs-seal" },
      h("h2", {}, "Seal private entries under random names"),
      h("p", {}, `${mv.waiting.length} private entr${mv.waiting.length === 1 ? "y is" : "ies are"} either still kept in the museum's files, or named after ${mv.waiting.length === 1 ? "its" : "their"} title (so the name itself says what it is about). Moving ${mv.waiting.length === 1 ? "it" : "them"} seals ${mv.waiting.length === 1 ? "it" : "them"} with the rest of your private material under a random name. Earlier saved versions in the museum's history, and anything already pushed or exported, still hold what was there before; this cannot reach those. Nothing moves until you confirm the list.`),
      h("div", { class: "actions" }, h("button", { type: "button", id: "bs-seal-go", onclick: (e) => previewThenWrite(slot, "both-stand-seal-move", {}, e.currentTarget) }, "Show the list…")), slot));
  }
  if (notes.waiting.length && notes.toolsCurrent) {
    const slot = h("div");
    const boxes = notes.waiting.map((w) => h("label", { class: "check" }, h("input", { type: "checkbox", name: "keep", value: w.id }), `${w.title} (${w.id})`));
    const form = h("form", { class: "panel", id: "bs-migrate" },
      h("h2", {}, `${notes.waiting.length} entr${notes.waiting.length === 1 ? "y is" : "ies are"} public today`),
      h("p", {}, "From now on a Both Stand entry is public only when you release it. These were public before. Tick the ones that stay public; the rest become private. Nothing changes until you confirm."),
      ...boxes, h("div", { class: "actions" }, h("button", { type: "submit" }, "Show the change…")), slot);
    form.addEventListener("submit", (e) => { e.preventDefault(); previewThenWrite(slot, "both-stand-migrate", { keepPublic: new FormData(form).getAll("keep") }, e.submitter); });
    panels.push(form);
  }
  return [
    h("h1", {}, `Both Stand (${entries.length})`),
    h("p", { class: "quiet" }, "Disagreements the museum lets stand: two claims, each cited in its own words, neither resolved. An entry is private until you release it. One is settled only with a note saying how, and it can be reopened."),
    ...panels,
    S.tier === "owner" && !S.device && entries.some((b) => b.status !== "settled") ? agendaCard() : null,
    entries.length ? entries.map((b) => {
      const sealed = (b.sealed_sides ?? []).length > 0;
      const slot = h("div");
      const how = h("select", { name: "resolution" }, h("option", { value: "decision" }, "My decision"), h("option", { value: "evidence" }, "The closing evidence (cited below)"));
      const cspan = h("input", { type: "text", name: "cspan", placeholder: "record#passage", hidden: true });
      const cquote = h("input", { type: "text", name: "cquote", placeholder: "the closing words, exactly", hidden: true });
      how.addEventListener("change", () => { cspan.hidden = cquote.hidden = how.value !== "evidence"; });
      const settle = h("form", { class: "panel" }, h("label", { class: "field" }, h("span", {}, "How it was settled (the record found, the reading that explains it)"), h("textarea", { name: "note", required: true })),
        h("label", { class: "field" }, h("span", {}, "Settled as"), how), cspan, cquote,
        h("div", { class: "actions" }, h("button", { type: "submit" }, "Settle it…")), slot);
      settle.addEventListener("submit", (e) => { e.preventDefault(); const f = new FormData(settle); previewThenWrite(slot, "settle", { id: b.id, note: f.get("note"), resolution: f.get("resolution"), cites: f.get("resolution") === "evidence" ? [{ span: f.get("cspan"), quote: f.get("cquote") }] : [] }, e.submitter); });
      const act = (name, path, body, label) => h("button", { type: "button", class: "quiet", name, onclick: (e) => previewThenWrite(slot, path, { id: b.id, ...body }, e.currentTarget) }, label);
      const claim = (c, side) => (sealed && c.span.startsWith("sealed:") ? h("div", { class: "card quiet" }, "This side is sealed with the register. It is never public.") : cited({ ...c, text: spanText(c.span), record: c.span.startsWith("plate:") ? c.span.slice(6) : c.span.split("#")[0], recordTitle: null }));
      const released = b.released === true;
      return h("article", { class: "card", id: b.id },
        h("div", { class: "head-row" }, h("h2", {}, b.title),
          h("span", { class: `chip${b.status === "settled" ? " good" : ""}` }, b.status === "settled" ? (b.resolution === "evidence" ? "resolved by evidence" : "resolved by owner decision") : b.leaning ? `still open, you lean to the ${b.leaning === "a" ? "first" : "second"} side` : "standing"),
          h("span", { class: "chip", "data-release": sealed ? "sealed" : released ? "public" : "private" }, sealed ? "never public" : released ? "public" : "private")),
        h("div", { class: "grid2" }, claim(b.claim_a, "a"), claim(b.claim_b, "b")),
        h("div", { class: "grid2" }, ...["a", "b"].map((side) => {
          const key = `believed_${side}`;
          const words = b[key];
          const input = h("input", { type: "text", name: key, value: words ?? "", placeholder: "e.g. about 1890, May 1890, 1890-1895", "aria-label": `When the ${side === "a" ? "first" : "second"} side was believed`, autocomplete: "off" });
          return h("div", { "data-believed": side },
            h("span", { class: "meta" }, words ? `Believed as of: ${words}` : `When was the ${side === "a" ? "first" : "second"} side believed? (optional)`),
            h("div", { class: "row-inline" }, input, h("button", { type: "button", class: "quiet", onclick: (e) => previewThenWrite(slot, "both-stand-believed", { id: b.id, side, when: input.value }, e.currentTarget) }, "Save date…")));
        })),
        notes.weights?.[b.id] ? h("p", { class: "meta", "data-weight": b.id }, `${notes.weights[b.id].a} ${notes.weights[b.id].b} ${notes.weights[b.id].note}`) : null,
        h("div", { class: "meta" }, `Opened by ${b.opened_by} on ${b.opened_on}${b.from_proposal ? `, from ${b.from_proposal}` : ""}`),
        b.status === "settled" ? h("p", {}, h("strong", {}, b.resolution === "evidence" ? "Settled by evidence: " : "Settled by decision: "), b.settled_note) : settle,
        h("div", { class: "actions" },
          sealed ? null : act("release", "both-stand-release", { released: !released }, released ? "Take it back (private)…" : "Release to visitors…"),
          b.status === "settled" ? act("reopen", "both-stand-reopen", {}, "Reopen…") : null,
          b.status !== "settled" ? act("lean-a", "both-stand-leaning", { side: "a" }, "I lean to the first side…") : null,
          b.status !== "settled" ? act("lean-b", "both-stand-leaning", { side: "b" }, "I lean to the second side…") : null,
          b.leaning ? act("lean-clear", "both-stand-leaning", { side: null }, "Clear my leaning…") : null),
        slot,
        (b.history ?? []).length ? h("details", {}, h("summary", {}, `History (${b.history.length})`), h("ul", {}, ...b.history.map((r) => h("li", {}, `${r.on}: ${r.change} (${r.by})${r.note ? `, ${r.note}` : ""}`)))) : null);
    }) : h("p", { class: "quiet" }, "None yet. A contradiction kept from the queue opens one."),
  ];
}

/* ── adding to the archive ────────────────────────────────────── */

function add() {
  const log = h("pre", { class: "log", hidden: !lastLog }, lastLog ?? "");
  const showLog = (r) => {
    say(r);
    if (r.log?.length) lastLog = r.log.join("\n");
  };
  const pull = h("form", { class: "card" },
    h("h2", {}, "Pull a page from the web"),
    h("p", { class: "meta" }, "The page's text becomes a document record, each image a plate with its caption as written (or none), all unverified. Needs the web."),
    h("label", { class: "field" }, h("span", {}, "Page address"), h("input", { type: "url", name: "url", required: true, placeholder: "https://…" })),
    h("label", { class: "check" }, h("input", { type: "checkbox", name: "propose", checked: true }), "Suggest names in the page (found by pattern; a connected local model, if any, reads more of them)"),
    h("details", {}, h("summary", {}, "Advanced"), h("label", { class: "field" }, h("span", {}, "Local model (llama.cpp server)"), h("input", { type: "text", name: "modelUrl", value: S.modelUrl }))),
    h("div", { class: "actions" }, h("button", { type: "submit", class: "primary", id: "pull-go", disabled: true, title: "Give a page address first" }, "Pull it in")),
  );
  { const go = pull.querySelector("#pull-go"), url = pull.querySelector("input[name=url]");
    const ready = () => { const ok = /^https?:\/\/\S+\.\S+/i.test(url.value.trim()); go.disabled = !ok; go.title = ok ? "" : "Give a page address first"; };
    url.addEventListener("input", ready); ready(); }
  pull.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = new FormData(pull);
    const done = busy(e.submitter, "Pulling… (a page with many images takes a while)");
    const r = await call("pull", { url: f.get("url"), propose: f.get("propose") === "on", modelUrl: f.get("modelUrl") });
    done();
    showLog(r);
    if (r.ok !== false) await refresh(false);
  });

  const files = h("input", { type: "file", multiple: true, name: "files" });
  const camera = h("input", { type: "file", accept: "image/*", capture: "environment", name: "camera" });
  const picked = h("ul", { class: "files" });
  const notes = new Map();
  const chosen = () => [...files.files, ...camera.files];
  const listPicked = () => { const go = document.getElementById("upload-go"); if (go) { go.disabled = !chosen().length; go.title = chosen().length ? "" : "Choose a file or take a photo first"; } return listPicked2(); };
  const listPicked2 = () => picked.replaceChildren(...chosen().map((f) =>
    h("li", {}, h("span", { class: "mono" }, `${f.name} (${Math.ceil(f.size / 1024)} KB)`),
      h("input", { type: "text", placeholder: "Note (optional)", value: notes.get(f) ?? "", oninput: (e) => notes.set(f, e.target.value) }))));
  files.addEventListener("change", listPicked);
  camera.addEventListener("change", listPicked);
  // Same default as pulling a page: both suggest names (you still decide each one in the Queue).
  const proposeFiles = h("input", { type: "checkbox", name: "propose", checked: true });
  const upload = h("form", { class: "card" },
    h("h2", {}, "Add files, or capture with a phone"),
    h("p", { class: "meta" }, "Photos and scans become pictures with their captions. A PDF's typed text becomes searchable passages. Text files become documents. Works without the internet. On a phone, “Take a photo” opens the camera."),
    h("label", { class: "field" }, h("span", {}, "Files"), files),
    h("label", { class: "field" }, h("span", {}, "Take a photo"), camera),
    picked,
    h("p", { class: "meta" }, "A note is saved, dated, on the record it belongs to. It is not the caption."),
    h("label", { class: "check" }, proposeFiles, "Suggest names in their text (by pattern; a connected local model reads more)"),
    h("div", { class: "actions" }, h("button", { type: "submit", class: "primary", id: "upload-go", disabled: true, title: "Choose a file or take a photo first" }, "Take them in")),
  );
  upload.addEventListener("submit", async (e) => {
    e.preventDefault();
    const list = chosen();
    if (!list.length) return say({ ok: false, refusal: "Choose a file or take a photo first." });
    const intake = Array.from(crypto.getRandomValues(new Uint8Array(9)), (b) => b.toString(16).padStart(2, "0")).join("");
    const done = busy(e.submitter, "Uploading…"), numbered = [], said = {};
    for (const [i, f] of list.entries()) {
      e.submitter.textContent = `Uploading ${i + 1} of ${list.length}…`;
      const got = await sendFile(intake, f, i);
      if (got.ok === false) {
        done();
        return say(got);
      }
      if (got.sameName) numbered.push(got.name);
      if (notes.get(f)?.trim()) said[got.name] = notes.get(f); // by the name it was saved under, which is the one its record keeps
    }
    e.submitter.textContent = "Taking them in…";
    const r = await call("ingest", { intake, propose: proposeFiles.checked, notes: said });
    if (r.ok !== false) r.summary += sameNames(numbered);
    done();
    showLog(r);
    if (r.ok !== false) {
      upload.reset();
      notes.clear();
      picked.replaceChildren();
      await refresh(false);
    }
  });
  return [h("h1", {}, "Add to the archive"), h("div", { class: "grid2" }, upload, pull), log];
}

/* ── records ──────────────────────────────────────────────────── */

/** Home: where things stand and where to go next, in a few cards, for someone who has just signed in. */
function homeDesk() {
  const waiting = S.queue.filter((q) => q.status === "proposed").length;
  const held = S.queue.filter((q) => q.status === "held").length;
  const open = (S.questions ?? []).filter((q) => q.status === "open" || !q.status).length;
  const standing = (S.bothStand ?? []).filter((b) => b.status !== "settled").length;
  const card = (title, big, text, href, label) => h("div", { class: "card home-card" }, h("h2", {}, title), h("p", { class: "big-number" }, String(big)), h("p", { class: "meta" }, text), h("a", { href }, label));
  return [
    h("h1", {}, S.museum?.title ?? "Home"),
    h("p", { class: "quiet" }, "Where things stand. Nothing here changes anything; each card goes to the screen where you do the work."),
    h("div", { class: "grid2", id: "home-cards" },
      S.site?.exposure?.undecided?.length ? h("div", { class: "card home-card warn", id: "home-exposure" }, h("h2", {}, "Visitors can see records that may be sensitive"), h("p", { class: "big-number" }, String(S.site.exposure.undecided.length)), h("p", { class: "meta" }, "They are verified and nobody has marked them public or private yet. Nothing is sent to GitHub until you decide."), h("a", { href: "#/site" }, "Decide on the Site screen")) : null,
      card("Waiting for you", waiting, `proposals in the queue${held ? `, and ${held} held back` : ""}`, "#/queue", "Open the queue"),
      card("The check", S.check.ok ? "Passes" : `${S.check.problems.length} problem${S.check.problems.length === 1 ? "" : "s"}`, S.check.ok ? "The files follow the museum's rules. That says nothing about whether the records are true or safe to publish." : "Something in the museum doesn't hold together.", "#/check", "See the check"),
      card("Records", S.records.length, `${S.unanchored.length} name nothing yet`, "#/records", "Open the records"),
      card("Disagreements standing", standing, "kept side by side, neither decided", "#/both-stand", "Open Both Stand"),
      card("Open questions", open, "what the museum doesn't know yet", "#/questions", "Open the questions"),
      APP ? card("Phone access", APP.phone ? "On" : "Off", APP.phone ? "Anyone on this Wi-Fi network can reach the sign-in page." : "This computer only.", "#/phones", "Phones") : null)];
}

let recordsSearch = "";
let recordsStatus = "";
function records(id) {
  if (id === "new") return recordNew();
  if (id) return record(id);
  const unanchored = new Set(S.unanchored);
  // Possible duplicates: see MWQueue.twinsOf. `norm` is still the search's own tidying.
  const norm = (t) => String(t ?? "").toLowerCase().replace(/\s+/g, " ").trim();
  const twinMap = MWQueue.twinsOf(S.records);
  const twins = (r) => twinMap[r.id] ?? [];
  const selected = new Set();
  const slot = h("div");
  const note = h("input", { type: "text", id: "bulk-verify-note", placeholder: "Why these are verified: where they came from, who confirmed", "aria-label": "Why these are verified", style: "flex:1 1 18rem" });
  const verifiable = () => S.records.filter((r) => selected.has(r.id) && r.held && r.status !== "verified");
  const verify = h("button", { type: "button", class: "primary", id: "bulk-verify", disabled: true, onclick: async (e) => {
    const rs = verifiable();
    if (!note.value.trim()) return say({ ok: false, refusal: "Verifying needs a note saying where the copies came from and who confirmed them." });
    if (!confirm(`Mark ${rs.length} record${rs.length === 1 ? "" : "s"} verified, each with this note in its own history?`)) return;
    const done = busy(e.currentTarget, "Writing…");
    let n = 0, failed = "";
    for (const r of rs) { const res = await call("status", { id: r.id, status: "verified", note: note.value }); if (res.ok === false) { failed = `${r.id}: ${res.refusal}`; break; } n++; }
    done();
    say(failed ? { ok: false, refusal: `Verified ${n} of ${rs.length}. Stopped at ${failed}` } : { ok: true, summary: `Marked ${n} record${n === 1 ? "" : "s"} verified.` });
    await refresh();
  } }, "Mark verified");
  const count = h("span", { class: "meta", id: "records-shown" });
  const selAll = h("input", { type: "checkbox", id: "records-select-all", "aria-label": "Select every record shown" });
  const sync = () => {
    const n = verifiable().length;
    verify.disabled = !n;
    verify.textContent = n ? `Mark ${n} verified` : "Mark verified";
    // Say what "select all" took, and what it left: only records you hold can be verified, and verified ones stay as they are.
    const picked = S.records.filter((r) => selected.has(r.id));
    const already = picked.filter((r) => r.status === "verified").length;
    const unheld = [...document.querySelectorAll("#records-body tr:not([hidden])")].filter((tr) => !tr.querySelector("input[type=checkbox]")).length;
    selNote.textContent = picked.length ? `${picked.length} selected · ${n} can be marked verified${already ? ` · ${already} already verified` : ""}${unheld ? ` · ${unheld} shown can't be selected (not held)` : ""}` : "";
  };
  const selNote = h("span", { class: "meta", id: "records-selected", "aria-live": "polite" });
  const apply = () => {
    const q = norm(recordsSearch);
    let shown = 0;
    for (const tr of document.querySelectorAll("#records-body tr")) {
      const ok = (!q || tr.dataset.text.includes(q)) && (!recordsStatus || tr.dataset.status === recordsStatus || (recordsStatus === "twins" && tr.dataset.twins === "1"));
      tr.hidden = !ok;
      if (ok) shown++;
      else { const cb = tr.querySelector("input[type=checkbox]"); if (cb?.checked) { cb.checked = false; selected.delete(tr.dataset.id); } }
    }
    count.textContent = `${shown} of ${S.records.length} shown`;
    selAll.checked = false;
    sync();
  };
  selAll.addEventListener("change", () => {
    for (const tr of document.querySelectorAll("#records-body tr:not([hidden])")) { const cb = tr.querySelector("input[type=checkbox]"); if (cb) { cb.checked = selAll.checked; selAll.checked ? selected.add(tr.dataset.id) : selected.delete(tr.dataset.id); } }
    sync();
  });
  const statuses = [...new Set(S.records.map((r) => r.status))];
  const nTwins = S.records.filter((r) => twins(r).length).length;
  const tools = h("div", { class: "queue-tools" },
    h("input", { type: "search", id: "records-search", placeholder: "Search records", "aria-label": "Search records", value: recordsSearch, oninput: (e) => { recordsSearch = e.target.value; apply(); } }),
    h("select", { id: "records-status", "aria-label": "Show one status", onchange: (e) => { recordsStatus = e.target.value; apply(); } },
      h("option", { value: "" }, "Every status"), statuses.map((t) => h("option", { value: t, selected: t === recordsStatus }, `${t} (${S.records.filter((r) => r.status === t).length})`)),
      nTwins ? h("option", { value: "twins", selected: recordsStatus === "twins" }, `Possible duplicates (${nTwins})`) : null));
  queueMicrotask(apply);
  return [
    h("div", { class: "head-row" }, h("h1", {}, `Records (${S.records.length})`), h("a", { href: "#/records/new" }, h("button", { type: "button", class: "primary" }, "Catalogue a record"))),
    // No count (Shuck, 2026-12-19): the phone is told private records stay on the laptop, never how many there are.
    S.privateStub ? h("p", { class: "meta", id: "private-stub" }, S.privateStub.note) : null,
    S.records.length
      ? [tools,
         h("div", { class: "bulkbar", id: "records-bar" }, h("label", { class: "check" }, selAll, "Select all shown"), count, selNote, h("span", { class: "actions", style: "flex:1 1 24rem" }, note, verify)),
         slot,
         h("table", { class: "list" }, h("thead", {}, h("tr", {}, ["", "", "ID", "What", "Status", "Caption"].map((t) => h("th", {}, t)))),
          h("tbody", { id: "records-body" }, S.records.map((r) => {
            const tw = twins(r);
            return h("tr", { "data-id": r.id, "data-status": r.status, "data-twins": tw.length ? "1" : "0", "data-text": norm([r.id, r.title, r.kind, r.status, r.caption].join(" ")) },
              h("td", {}, r.held ? h("input", { type: "checkbox", "aria-label": `Select ${r.id}`, onchange: (e) => { e.target.checked ? selected.add(r.id) : selected.delete(r.id); sync(); } }) : ""),
              h("td", {}, (r.media ?? []).find((m) => /\.(jpe?g|png|gif|webp|avif)$/i.test(m)) ? h("img", { class: "thumb", src: r.media.find((m) => /\.(jpe?g|png|gif|webp|avif)$/i.test(m)), alt: "", loading: "lazy" }) : ""),
              h("td", { class: "mono" }, h("a", { href: `#/records/${r.id}` }, r.id)),
              h("td", {}, r.title, h("div", { class: "meta" }, r.kind, r.passageCount ? ` · ${r.passageCount} passages` : "", unanchored.has(r.id) ? " · names nothing yet" : "", tw.length ? [" · possible duplicate of ", tw.slice(0, 3).map((x, i) => [i ? ", " : "", h("a", { href: `#/records/${x}`, class: "mono" }, x)])] : "")),
              h("td", {}, h("span", { class: `chip${r.status === "verified" ? " good" : ""}` }, r.status)),
              h("td", { class: "meta" }, r.kind === "image" ? r.caption || "(no caption)" : ""));
          })))]
      : h("p", { class: "quiet" }, "No records yet. Add a page or files."),
  ];
}

function record(id) {
  const r = S.records.find((x) => x.id === id);
  if (!r) return [h("h1", {}, "Not found"), h("p", {}, `No record ${id}.`)];
  const img = (r.media ?? []).find((m) => /\.(jpe?g|png|gif|webp|avif)$/i.test(m));
  const names = S.entities.filter((e) => (e.anchors ?? []).includes(r.id));
  const slot = h("div");
  const statusForm = h("form", { class: "panel" },
    h("label", { class: "field" }, h("span", {}, r.status === "verified" ? "Why it is no longer verified" : "Why the copy is verified: where it came from, who confirmed it"), h("textarea", { name: "note", required: true })),
    h("div", { class: "actions" }, h("button", { type: "submit", class: "primary" }, r.status === "verified" ? "Mark unverified…" : "Mark verified…")),
  );
  statusForm.addEventListener("submit", (e) => {
    e.preventDefault();
    previewThenWrite(slot, "status", { id: r.id, status: r.status === "verified" ? "unverified" : "verified", note: new FormData(statusForm).get("note") }, e.submitter);
  });
  const noteForm = h("form", { class: "panel" },
    h("label", { class: "field" }, h("span", {}, "A dated note on this record"), h("textarea", { name: "note", required: true })),
    h("div", { class: "actions" }, h("button", { type: "submit" }, "Add the note…")),
  );
  noteForm.addEventListener("submit", (e) => {
    e.preventDefault();
    previewThenWrite(slot, "note", { id: r.id, note: new FormData(noteForm).get("note") }, e.submitter);
  });
  const src = r.source ?? {};
  return [
    h("p", { class: "meta" }, h("a", { href: "#/records" }, "Records"), " / ", r.id),
    h("h1", {}, r.title),
    img ? h("img", { class: "big", src: img, alt: r.alt || r.caption || r.title }) : null,
    h("dl", { class: "facts" },
      [["Kind", r.kind], ["Status", r.status], ["Caption", r.kind === "image" ? r.caption || "(none given)" : undefined], ["Credit", r.credit || undefined], ["Found in", r.found_in ? h("a", { href: `#/records/${r.found_in}` }, r.found_in) : undefined],
        ["Passages", r.passageCount || undefined], ["From", src.url ?? src.file], ["Taken", src.extracted_at], ["Files", (r.media ?? []).map((m, i) => [i ? ", " : "", h("a", { href: m, target: "_blank", rel: "noopener" }, m.split("/").pop())])],
        ["Names", names.length ? names.map((e, i) => [i ? ", " : "", h("a", { href: `#/entities/${e.slug}` }, e.label)]) : "nothing yet"]]
        .filter(([, v]) => v !== undefined && v !== "" && !(Array.isArray(v) && !v.length))
        .flatMap(([k, v]) => [h("dt", {}, k), h("dd", {}, v)])),
    (r.notes ?? []).length ? [h("h2", {}, "History"), h("ul", {}, r.notes.map((n) => h("li", {}, h("span", { class: "meta" }, `${n.date} `), n.note)))] : null,
    r.held ? [h("h2", {}, "Status"), statusForm] : null,
    h("h2", {}, "Notes"),
    noteForm,
    slot,
    recordEditors(r),
  ];
}

/* ── entities ─────────────────────────────────────────────────── */

function entities(slug) {
  const byId = new Map(S.records.map((r) => [r.id, r]));
  if (slug === "new") return entityNew();
  if (slug) {
    const e = S.entities.find((x) => x.slug === slug);
    if (!e) return [h("h1", {}, "Not found")];
    return [
      h("p", { class: "meta" }, h("a", { href: "#/entities" }, "Entities"), " / ", e.slug),
      h("h1", {}, e.label, h("span", { class: "chip" }, e.kind)),
      h("dl", { class: "facts" }, h("dt", {}, "ID"), h("dd", { class: "mono" }, e.id), h("dt", {}, "Also named"), h("dd", {}, (e.aliases ?? []).map((a) => a.name).join(", ") || "—")),
      h("h2", {}, "Anchored by"),
      h("ul", {}, (e.anchors ?? []).map((id) => h("li", {}, h("a", { href: `#/records/${id}` }, byId.get(id)?.title ?? id), " ", h("span", { class: "meta mono" }, id)))),
      h("h2", {}, "Kept from"),
      h("ul", {}, S.queue.filter((q) => q.kind === "name" && q.status === "accepted" && (q.proposed_text === e.label || (e.aliases ?? []).some((a) => a.name === q.proposed_text))).map((q) => h("li", {}, `“${q.proposed_text}” in ${q.target}, kept by ${q.decided_by} on ${q.decided_on}`))),
      h("h2", {}, "Edit"),
      editor("entities", ENTITY_FIELDS, e, "Show the change…", { id: e.id }),
    ];
  }
  return [
    h("div", { class: "head-row" }, h("h1", {}, `Entities (${S.entities.length})`), h("a", { href: "#/entities/new" }, h("button", { type: "button", class: "primary" }, "A new entity"))),
    S.entities.length
      ? h("table", { class: "list" }, h("thead", {}, h("tr", {}, ["Name", "Kind", "Anchored by"].map((t) => h("th", {}, t)))),
          h("tbody", {}, S.entities.slice().sort((a, b) => a.label.localeCompare(b.label)).map((e) => h("tr", {},
            h("td", {}, h("a", { href: `#/entities/${e.slug}` }, e.label)), h("td", {}, e.kind),
            h("td", {}, (e.anchors ?? []).map((id, i) => [i ? ", " : "", h("a", { class: "mono", href: `#/records/${id}` }, id)]))))))
      : h("p", { class: "quiet" }, "None yet. An entity is a name kept from the queue, anchored to the record that spells it."),
    h("p", { class: "meta", id: "entity-accounting" }, `${S.records.length - S.unanchored.length} of ${S.records.length} records have a name anchored to them${S.unanchored.length ? `; the other ${S.unanchored.length} are listed below with the reason: no name has been kept from them yet` : ""}.`),
    h("h2", {}, `Naming nothing yet (${S.unanchored.length})`),
    h("p", { class: "meta" }, "Records no entity is anchored to: the next work."),
    S.unanchored.length ? h("ul", {}, S.unanchored.map((id) => h("li", {}, h("a", { href: `#/records/${id}` }, byId.get(id)?.title ?? id), " ", h("span", { class: "meta mono" }, id)))) : h("p", { class: "quiet" }, "Every record names something."),
  ];
}

/* ── check, sync, IDs ─────────────────────────────────────────── */

function checkDesk() {
  const run = h("button", { type: "button", class: "primary", onclick: async () => {
    const done = busy(run, "Checking…");
    await refresh(false);
    done();
  } }, "Run the check again");
  return [
    h("h1", {}, "Check"),
    h("p", { class: "quiet" }, "The museum's own check:model, the same refusal CI runs. Every desk write passes it or is taken back."),
    S.check.ok ? h("div", { class: "card", id: "check-ok" }, h("p", {}, "✓ The structure check passes."), h("p", { class: "meta" }, `This only means the files are well-formed and every citation points at something that exists. It does not mean the records are true: ${S.records.filter((r) => r.status === "verified").length} of ${S.records.length} are marked verified. It does not mean anything is safe to publish${S.site?.exposure?.undecided?.length ? `: ${S.site.exposure.undecided.length} public record${S.site.exposure.undecided.length === 1 ? " is" : "s are"} nobody has decided on (see Site)` : ""}. And it has not looked at your phones, your backups or who can reach this desk.`)) : [h("p", { class: "refusal" }, `The check finds ${S.check.problems.length} problem${S.check.problems.length === 1 ? "" : "s"}:`), h("ul", {}, S.check.problems.map((p) => h("li", {}, p)))],
    h("div", { class: "actions" }, run),
  ];
}

function sync() {
  const g = S.git;
  const remote = h("form", { class: "card" },
    h("h2", {}, "GitHub"),
    h("label", { class: "field" }, h("span", {}, "Repository (owner/name, or a git URL)"), h("input", { type: "text", name: "repo", value: g.repo ?? "", required: true })),
    h("label", { class: "field" }, h("span", {}, g.token ? "Token (one is saved; leave empty to keep it)" : "Token for this one repository"), h("input", { type: "password", name: "token", autocomplete: "new-password", "data-lpignore": "true", "data-1p-ignore": "true", placeholder: "paste a token here" })),
    h("p", { class: "meta" }, "On GitHub make a fine-grained token: Only select repositories, this one only, with Contents set to Read and write and nothing else. A classic “repo” token can reach every repository you own, so don't use one."),
    g.tokenKind === "classic" ? h("p", { class: "refusal" }, "The saved token is a classic token. It can reach every repository you own. Replace it with a fine-grained one for this repository.") : null,
    h("div", { class: "actions" }, h("button", { type: "submit" }, "Save")),
  );
  remote.addEventListener("submit", async (e) => {
    e.preventDefault();
    const f = Object.fromEntries(new FormData(remote));
    if (!f.token) delete f.token;
    const r = await call("remote", f);
    say(r);
    await refresh(false);
  });
  const act = (action, label) => h("button", { type: "button", class: action === "push" ? "primary" : "", disabled: !g.repo, onclick: async (e) => {
    const done = busy(e.currentTarget, action === "push" ? "Sending…" : "Taking…");
    let r = await call("sync", { action });
    if (r.needsExposure) { done(); say({ ok: false, refusal: r.refusal }); location.hash = "#/site"; return; }
    if (r.needsConfirm && confirm(`${r.refusal}\n\nSend anyway? OK means the repository is private.`)) r = await call("sync", { action, confirmPrivate: true });
    done();
    say(r);
    await refresh(false);
  } }, label);
  const discard = h("button", { type: "button", class: "danger", onclick: async (e) => {
    if (!confirm("Throw away every change no commit holds?")) return;
    const r = await call("discard", {});
    say(r);
    await refresh(false);
  } }, "Discard them");
  return [
    h("h1", {}, "Sync"),
    h("p", { class: "quiet" }, "Every desk write is a commit on this box, web or no web. When the web is here, the box and GitHub trade commits. Publishing is yours to do: nothing is sent on its own."),
    h("div", { class: "grid2" },
      remote,
      h("div", { class: "card" }, h("h2", {}, "The box and GitHub"),
        h("p", {}, g.remote ? [h("span", { class: "mono" }, g.remote), h("br"), g.ahead === null ? "Not compared yet: take GitHub's commits once." : `${g.ahead} to send · ${g.behind} to take`] : "No GitHub repository yet."),
        h("div", { class: "actions" }, act("pull", "Take GitHub's commits"), act("push", "Send the box's commits")))),
    g.dirty.length ? [h("h2", {}, "Changes no commit holds"), h("pre", { class: "log" }, g.dirty.join("\n")), discard] : null,
    h("h2", {}, "History"),
    h("table", { class: "list" }, h("tbody", {}, g.log.map((c) => h("tr", {}, h("td", { class: "mono" }, c.hash), h("td", {}, c.subject), h("td", { class: "meta" }, `${c.author} · ${localTime(c.date)}`))))),
  ];
}

function ids() {
  const { record, correction, claims, tombstones } = S.ids;
  return [
    h("h1", {}, "IDs & export"),
    h("dl", { class: "facts" },
      h("dt", {}, "Next record ID"), h("dd", { class: "mono" }, record ? `${record.prefix}${String(record.next).padStart(record.width ?? 4, "0")}` : "—"),
      h("dt", {}, "Next proposal ID"), h("dd", { class: "mono" }, correction ? `${correction.prefix}${String(correction.next).padStart(correction.width ?? 4, "0")}` : "—"),
      h("dt", {}, "Inputs claimed"), h("dd", {}, String(claims)),
      h("dt", {}, "Questions · evidence links"), h("dd", {}, `${S.questions.length} · ${S.evidence.length}`)),
    h("h2", {}, `Tombstones (${tombstones.length})`),
    tombstones.length ? h("ul", {}, tombstones.map((t) => h("li", {}, h("span", { class: "mono" }, t.id), ` · ${t.date} · ${t.reason}`))) : h("p", { class: "quiet" }, "No ID has been retired."),
    h("h2", {}, "Export"),
    h("p", { class: "quiet" }, "The preservation copy is the museum as committed, every file, as one archive. It holds everything you keep private (entries you have not released, records marked private), so keep it private too."),
    h("div", { class: "actions" },
      h("a", { href: "/desk/api/export", download: true }, h("button", { type: "button", class: "primary" }, "Download the export (.tar.gz)")),
      h("a", { href: "/desk/api/export?shareable=1", download: true }, h("button", { type: "button", id: "export-shareable" }, "Download a copy without what's private"))),
  ];
}

/* ── forms: one builder for every collection ──────────────────── */

const clip = (t, n = 60) => {
  const s = String(t ?? "").replace(/\s+/g, " ").trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};
const spanOptions = () =>
  S.records.flatMap((r) => [
    ...(r.passages ?? []).map((p) => ({ value: `${r.id}#${p.id}`, label: `${r.id}#${p.id} — ${clip(p.text)}` })),
    ...(r.kind === "image" || r.caption ? [{ value: `plate:${r.id}`, label: `plate:${r.id} — ${clip(r.caption || "(no caption)")}` }] : []),
  ]);
const recordOptions = () => S.records.map((r) => ({ value: r.id, label: `${r.id} · ${clip(r.title, 50)}` }));
const entityOptions = () => S.entities.map((e) => ({ value: e.id, label: `${e.label} (${e.kind})` }));
const evidenceOptions = () => S.evidence.map((l) => ({ value: l.id, label: `${l.id} · ${l.type} · ${clip(l.claim?.quote, 40)}` }));
const ENTITY_KINDS = ["person", "family", "place", "organization", "event"];

/** One field: a text box, a text area, a choice, several choices, or words shown and not editable. */
function field(f, value) {
  const label = (control) => h("label", { class: "field" }, h("span", {}, f.label), control, f.hint ? h("span", { class: "meta" }, f.hint) : null);
  if (f.type === "readonly") return h("div", { class: "field" }, h("span", { class: "meta" }, f.label), h("div", { class: "readonly" }, value || "—"), f.hint ? h("span", { class: "meta" }, f.hint) : null);
  if (f.type === "textarea") return label(h("textarea", { name: f.name, required: f.required, value: value ?? "" }));
  if (f.type === "select" || f.type === "multi") {
    const chosen = new Set([value ?? []].flat());
    const opts = typeof f.options === "function" ? f.options() : f.options;
    return label(h("select", { name: f.name, multiple: f.type === "multi", required: f.required },
      f.type === "select" && !f.required ? h("option", { value: "" }, "—") : null,
      opts.map((o) => (typeof o === "string" ? { value: o, label: o } : o)).map((o) => h("option", { value: o.value, selected: chosen.has(o.value) }, o.label))));
  }
  if (f.type === "aliases") return aliasesField(f, value ?? []);
  return label(h("input", { type: "text", name: f.name, required: f.required, value: value ?? "" }));
}

/** Other names, each with the records that write it so. */
function aliasesField(f, aliases) {
  const rows = h("div", { class: "aliases" });
  const add = (a = { name: "", sources: [] }) => {
    const row = h("div", { class: "alias" },
      h("input", { type: "text", "data-alias": "name", value: a.name, placeholder: "The name, as written", "aria-label": "Also named" }),
      h("select", { "data-alias": "sources", multiple: true, "aria-label": "Written so in" }, recordOptions().map((o) => h("option", { value: o.value, selected: (a.sources ?? []).includes(o.value) }, o.label))),
      h("button", { type: "button", onclick: () => row.remove() }, "Remove"));
    rows.append(row);
  };
  aliases.forEach(add);
  return h("div", { class: "field", "data-field": f.name }, h("span", {}, f.label), rows, h("button", { type: "button", onclick: () => add() }, "Add a name"));
}

function readForm(form, fields) {
  const out = {};
  for (const f of fields) {
    if (f.type === "readonly") continue;
    if (f.type === "aliases") {
      out[f.name] = [...form.querySelectorAll(`[data-field="${f.name}"] .alias`)].map((row) => ({
        name: row.querySelector('[data-alias="name"]').value,
        sources: [...row.querySelector('[data-alias="sources"]').selectedOptions].map((o) => o.value),
      }));
      continue;
    }
    const el = form.elements.namedItem(f.name);
    out[f.name] = f.type === "multi" ? [...el.selectedOptions].map((o) => o.value) : el.value;
  }
  return out;
}

/** A form that saves to a collection: shown as a change first, then written and checked. */
function editor(collection, fields, values, submit, extra = {}) {
  const slot = h("div");
  const form = h("form", { class: "card editor" }, fields.map((f) => field(f, values[f.name])), h("div", { class: "actions" }, h("button", { type: "submit", class: "primary" }, submit)), slot);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    previewThenWrite(slot, "save", { collection, data: { ...extra, ...readForm(form, fields) } }, e.submitter);
  });
  return form;
}

/** Propose a passage or caption as it should read, whole: into the queue, never edited in place. */
function correctionForm(target, current) {
  const slot = h("div");
  const form = h("form", { class: "panel" },
    h("label", { class: "field" }, h("span", {}, "As it should read, whole"), h("textarea", { name: "proposed_text", required: true, value: current })),
    h("label", { class: "field" }, h("span", {}, "Why"), h("input", { type: "text", name: "reason", required: true })),
    h("div", { class: "actions" }, h("button", { type: "submit" }, "Propose the correction…")), slot);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    const f = new FormData(form);
    previewThenWrite(slot, "save", { collection: "corrections", data: { target, proposed_text: f.get("proposed_text"), reason: f.get("reason") } }, e.submitter);
  });
  return form;
}

function toggle(label, make) {
  const slot = h("div");
  return [h("button", { type: "button", class: "link", onclick: () => (slot.firstChild ? slot.replaceChildren() : slot.replaceChildren(make())) }, label), slot];
}

/* ── records: catalogue by hand, edit, correct, retire ────────── */

const RECORD_NEW = [
  { name: "title", label: "Title", required: true },
  { name: "kind", label: "Kind", type: "select", options: ["object", "document", "image"], required: true },
  { name: "caption", label: "Caption (yours: this record has no source)", type: "textarea" },
  { name: "credit", label: "Credit" },
  { name: "alt", label: "Alt text" },
  { name: "rights_holder", label: "Rights holder", hint: "“unknown” if unknown." },
];

function recordNew() {
  return [
    h("p", { class: "meta" }, h("a", { href: "#/records" }, "Records"), " / new"),
    h("h1", {}, "Catalogue a record"),
    h("p", { class: "quiet" }, "Something the museum knows of, entered by hand: not held, until a file of it comes in through Add. Its ID comes from the museum's sequence."),
    editor("records", RECORD_NEW, { kind: "object", rights_holder: "unknown" }, "Show the record…"),
  ];
}

function recordEditors(r) {
  const sourced = !!r.source;
  const fields = [
    { name: "title", label: "Title", required: true },
    { name: "rights_holder", label: "Rights holder" },
    sourced ? { name: "caption", label: "Caption (as the source gives it)", type: "readonly" } : { name: "caption", label: "Caption", type: "textarea" },
    sourced ? { name: "credit", label: "Credit (as the source gives it)", type: "readonly" } : { name: "credit", label: "Credit" },
    sourced ? null : { name: "alt", label: "Alt text" },
  ].filter(Boolean);
  const spansOf = [
    ...(r.kind === "image" || r.caption ? [{ key: `plate:${r.id}`, label: "Caption", text: r.caption ?? "" }] : []),
    ...(r.passages ?? []).map((p) => ({ key: `${r.id}#${p.id}`, label: p.id, text: p.text })),
  ];
  const retireSlot = h("div");
  const retire = h("form", { class: "panel" },
    h("label", { class: "field" }, h("span", {}, "Why it is retired (its ID is never reissued)"), h("input", { type: "text", name: "reason", required: true })),
    h("div", { class: "actions" }, h("button", { type: "submit", class: "danger" }, "Retire this record…")), retireSlot);
  retire.addEventListener("submit", (e) => {
    e.preventDefault();
    previewThenWrite(retireSlot, "retire", { id: r.id, reason: new FormData(retire).get("reason") }, e.submitter);
  });
  return [
    h("h2", {}, "Edit"),
    editor("records", fields, r, "Show the change…", { id: r.id }),
    spansOf.length ? [h("h2", {}, sourced ? "Its words, as the source gives them" : "Its words"),
      h("p", { class: "meta" }, "A source's words change only by correction: proposed here, decided in the queue, then applied."),
      spansOf.map((s) => h("div", { class: "passage" }, h("div", { class: "meta mono" }, `${s.key}`), h("div", { class: "readonly" }, s.text || "(empty)"), toggle("Propose a correction", () => correctionForm(s.key, s.text))))] : null,
    h("h2", {}, "Retire"),
    retire,
  ];
}

/* ── entities ─────────────────────────────────────────────────── */

const ENTITY_FIELDS = [
  { name: "label", label: "Name as shown", required: true },
  { name: "kind", label: "Kind", type: "select", options: ENTITY_KINDS, required: true },
  { name: "anchors", label: "Anchored by (records that spell the name)", type: "multi", options: recordOptions, required: true },
  { name: "aliases", label: "Also named", type: "aliases" },
];

function entityNew() {
  return [
    h("p", { class: "meta" }, h("a", { href: "#/entities" }, "Entities"), " / new"),
    h("h1", {}, "A new entity"),
    h("p", { class: "quiet" }, "Most entities come from the queue. One made here still needs a record that spells its name, or the check refuses it."),
    editor("entities", ENTITY_FIELDS, { kind: "person" }, "Show the entity…"),
  ];
}

/* ── questions ────────────────────────────────────────────────── */

const QUESTION_FIELDS = [
  { name: "title", label: "The question", required: true },
  { name: "what_we_know", label: "What we know", type: "textarea", required: true },
  { name: "what_we_dont", label: "What we don't", type: "textarea", required: true },
  { name: "what_might_answer_it", label: "What might answer it", type: "textarea", required: true },
  { name: "evidence_needed", label: "Evidence needed", type: "textarea", required: true },
  { name: "last_known_source", label: "Rests on", type: "multi", options: recordOptions },
  { name: "entities", label: "Concerns", type: "multi", options: entityOptions },
  { name: "evidence", label: "Evidence", type: "multi", options: evidenceOptions, hint: "An answered question needs some; every contradiction must be carried by one." },
  { name: "status", label: "Status", type: "select", options: ["open", "answered"], required: true },
];

function questions(id) {
  if (id === "new")
    return [h("p", { class: "meta" }, h("a", { href: "#/questions" }, "Questions"), " / new"), h("h1", {}, "Open a question"), editor("questions", QUESTION_FIELDS, { status: "open" }, "Show the question…")];
  if (id) {
    const q = S.questions.find((x) => x.id === id);
    if (!q) return [h("h1", {}, "Not found")];
    return [h("p", { class: "meta" }, h("a", { href: "#/questions" }, "Questions"), " / ", q.id), h("h1", {}, q.title), h("p", { class: "meta" }, `Opened by ${q.curator} on ${q.date} · ${q.status}`), editor("questions", QUESTION_FIELDS, q, "Show the change…", { id: q.id })];
  }
  return [
    h("div", { class: "head-row" }, h("h1", {}, `Questions (${S.questions.length})`), h("a", { href: "#/questions/new" }, h("button", { type: "button", class: "primary" }, "Open a question"))),
    h("p", { class: "quiet" }, "Bounded questions: what we know, what we don't, what might answer it. One closes only on evidence; none is deleted."),
    S.questions.length
      ? h("table", { class: "list" }, h("tbody", {}, S.questions.map((q) => h("tr", {}, h("td", {}, h("a", { href: `#/questions/${q.id}` }, q.title)), h("td", {}, h("span", { class: `chip${q.status === "answered" ? " good" : ""}` }, q.status)), h("td", { class: "meta" }, `${(q.evidence ?? []).length} evidence`)))))
      : h("div", { class: "card", id: "questions-empty" }, h("p", {}, "No questions yet. A question is what the museum doesn't know: what we know, what we don't, and what might answer it."), h("div", { class: "actions" }, h("a", { href: "#/questions/new" }, h("button", { type: "button", class: "primary" }, "Open the first question")), h("a", { href: "#/queue" }, h("button", { type: "button" }, "See the questions the machine noticed")))),
  ];
}

/* ── evidence ─────────────────────────────────────────────────── */

const EVIDENCE_FIELDS = [
  { name: "span", label: "The claim: a passage or caption", type: "select", options: spanOptions, required: true },
  { name: "quote", label: "Its words, exactly as they appear there", type: "textarea", required: true },
  { name: "record", label: "The record that bears on it", type: "select", options: recordOptions, required: true },
  { name: "type", label: "How it bears on it", type: "select", options: ["supports", "contradicts", "qualifies"], required: true },
  { name: "note", label: "What it says", type: "textarea" },
];

function evidence() {
  const byId = new Map(S.records.map((r) => [r.id, r]));
  return [
    h("h1", {}, `Evidence (${S.evidence.length})`),
    h("p", { class: "quiet" }, "A claim linked to a record: supports, contradicts or qualifies. Appended, never rewritten; a contradiction must be carried by an open question."),
    S.evidence.length
      ? h("table", { class: "list" }, h("tbody", {}, S.evidence.map((l) => h("tr", {}, h("td", { class: "mono" }, l.id), h("td", {}, `“${clip(l.claim?.quote, 80)}”`, h("div", { class: "meta" }, l.claim?.span)), h("td", {}, h("span", { class: "chip" }, l.type)), h("td", {}, h("a", { href: `#/records/${l.record}` }, byId.get(l.record)?.title ?? l.record)), h("td", { class: "meta" }, `${l.curator} · ${l.date}`)))))
      : h("p", { class: "quiet" }, "No evidence links yet."),
    h("h2", {}, "Link evidence"),
    S.records.length ? editor("evidence", EVIDENCE_FIELDS, { type: "supports" }, "Show the link…") : h("p", { class: "quiet" }, "Add records first."),
  ];
}

/* ── the site: what visitors see ──────────────────────────────── */

/** MW-OVS-018: a museum made before held files moved out of public/ still publishes every file, kept-off records' included. */
function uploadsCard() {
  const u = S.site?.uploads;
  if (!u?.needed) return null;
  const slot = h("div");
  return h("section", { class: "panel warn", id: "uploads-move" },
    h("h2", {}, "Move held files out of public/"),
    h("p", {}, `This museum keeps its documents and photographs in public/images/uploads${u.files ? ` (${u.files} file${u.files === 1 ? "" : "s"})` : ""}, and the host publishes everything in public/, including the files of records you keep off the visitor view. Moving them to media/uploads means each build publishes only the files visitors may see. Files already sent to GitHub stay in its history.`),
    u.toolsReady
      ? h("div", { class: "actions" }, h("button", { type: "button", id: "uploads-move-go", onclick: (e) => previewThenWrite(slot, "uploads-move", {}, e.currentTarget) }, "See every file that will move…"))
      : h("p", { class: "meta" }, "First update the museum's tools (on Both Stand): its build has to copy the moved files back for visitors before they can move."),
    slot);
}

function exposureCard() {
  const ex = S.site?.exposure;
  if (!ex || (!ex.undecided.length && !ex.heldBack?.length)) return null;
  const decide = async (ids, visibility, seen) => {
    const these = ids.length === 1 ? "this record" : `these ${ids.length} records`, many = ids.length !== 1;
    const ask = visibility === "private" ? `Keep ${these} off the visitor view? You can show ${many ? "any of them" : "it"} later.`
      : seen ? `Keep showing ${these} to visitors? ${many ? "They are" : "It is"} on the site now. Once you send to GitHub, its history keeps a copy even if you hide ${many ? "them" : "it"} later.`
      : `Show ${these} to visitors? ${whoSees(many)}`;
    if (!confirm(ask)) return;
    const r = await call("visibility-many", { ids, visibility });
    say(r);
    refresh(false);
  };
  const row = (x) => h("li", {}, h("strong", {}, x.id), ` ${x.title} `, h("span", { class: "meta" }, `${x.status}${x.why.length ? ` · may be ${x.why.join(", ")}` : ""}`));
  const held = ex.heldBack ?? [];
  const heldIds = held.map((x) => x.id), ids = ex.undecided.map((x) => x.id);
  return [
    held.length ? h("div", { class: "card", id: "held-back" },
      h("h2", {}, `${held.length} unverified record${held.length === 1 ? " is" : "s are"} kept off the visitor view`),
      h("p", {}, "Visitors see a record only once you verify it or mark it public. Until then it stays out, along with anything that rests only on it."),
      held.filter((x) => x.why.length).length ? h("p", { class: "quiet" }, `${held.filter((x) => x.why.length).length} of them may be sensitive (children, a will, a dog tag, an address, a plate): another reason to look before showing any.`) : null,
      h("details", {}, h("summary", {}, `List all ${held.length}`), h("ul", {}, ...held.map(row))),
      h("div", { class: "row" }, h("button", { type: "button", onclick: () => decide(heldIds, "private") }, `Mark all ${held.length} private`), h("button", { type: "button", onclick: () => decide(heldIds, "public") }, "I have looked at all of them: show them"))) : null,
    ids.length ? h("div", { class: "card warn", role: "alert" },
      h("h2", {}, "Verified records that may be sensitive are on the visitor view"),
      h("p", {}, `${ids.length} of the ${ex.publicNow} records visitors can see may be sensitive and none has been marked public or private. Nothing is sent to GitHub until you decide.`),
      h("p", { class: "quiet" }, "“May be sensitive” is only a guess from the words. A record can be sensitive without being listed, so look through the list."),
      h("div", { class: "row" },
        h("button", { type: "button", class: "primary", onclick: () => decide(ids, "private") }, `Keep all ${ids.length} off the visitor view`),
        h("button", { type: "button", onclick: () => decide(ids, "public", true) }, "I have looked at all of them: show them")),
      h("details", { open: true }, h("summary", {}, `${ids.length} that may be sensitive`), h("ul", {}, ...ex.undecided.map(row)))) : null,
  ];
}

function site() {
  const st = S.site;
  const waiting = S.queue.filter((q) => q.status === "proposed").length;
  const stat = (n, label) => h("div", { class: "card" }, h("div", { class: "stat" }, String(n)), h("div", { class: "meta" }, label));
  return [
    h("div", { class: "head-row" }, h("h1", {}, "Site"), h("a", { href: "/", target: "_blank", rel: "noopener" }, h("button", { type: "button", class: "primary" }, "Open the museum ↗"))),
    h("p", { class: "quiet" }, "What visitors on this network see, built from the museum after every change the check lets stand. The queue never reaches it."),
    uploadsCard(),
    exposureCard(),
    st.built
      ? [h("h2", {}, "Visitors see"), h("div", { class: "stats" }, stat(st.records, "records"), stat(st.entities, "entities"), stat(st.questions, "questions"), stat(st.evidence, "evidence links")),
          h("p", { class: "meta" }, `Built ${localTime(st.at)} · ${Math.ceil(st.bytes / 1024)} KB`)]
      : h("p", { class: "refusal" }, "The site isn't built yet."),
    h("h2", {}, "Only the desk sees"),
    h("div", { class: "stats" }, stat(waiting, "proposals waiting"), stat(S.queue.filter((q) => q.status === "held").length, "held back"), stat(S.unanchored.length, "records naming nothing yet")),
    h("h2", {}, "Beyond this box"),
    h("p", { class: "quiet" }, "Nothing here needs the web. To publish beyond the network, send the museum to GitHub from the GitHub desk, or take the export."),
  ];
}

/* ── routing ──────────────────────────────────────────────────── */

async function refresh(go = true) {
  const s = await call("session");
  if (!s.who) {
    S = null;
    const pair = /^#\/pair(?:\/([^/]*))?/.exec(location.hash);
    if (pair && s.configured) {
      setShellChrome(false);
      return view.replaceChildren(pairScreen(pair[1] && decodeURIComponent(pair[1])));
    }
    return gate(s.configured);
  }
  const st = await call("state");
  if (st.status === 401) {
    S = null;
    return gate(true);
  }
  S = st;
  { const a = await call("app"); APP = a.app ? a : null; stamp(); }
  if (go) await route();
  else render();
}

let renderedKey = null;
function render() {
  if (activeShowTooCancel) activeShowTooCancel();
  if (!S) return;
  setShellChrome(!!S.museum);
  view.className = "";
  if (!S.museum) {
    view.replaceChildren(...[create()].flat(Infinity).filter(Boolean));
    return;
  }
  const [, tab = S.collector ? "collection" : "queue", arg] = location.hash.replace(/^#/, "").split("/").map(decodeURIComponent);
  document.querySelector('#nav a[data-tab="collection"]').hidden = !S.collector;
  const priv = S.collector && (S.tier === "owner" || S.tier === "family");
  // The register and Phones are the owner's, in every kind of museum: pairing a phone needs the register, so neither may be hidden from them.
  document.querySelector('#nav a[data-tab="register"]').hidden = S.tier !== "owner";
  document.querySelector('#nav a[data-tab="locations"]').hidden = !priv;
  document.querySelector('#nav a[data-tab="phones"]').hidden = S.tier !== "owner";
  document.querySelector('#nav a[data-tab="people"]').hidden = S.tier !== "owner" || !S.vault?.present;
  if (S.tier === "appraiser") for (const a of document.querySelectorAll("#nav a")) a.hidden = true;
  document.getElementById("museum-title").textContent = S.museum.title;
  document.getElementById("who").textContent = S.who;
  updateHud();
  document.getElementById("queue-count").textContent = String(S.queue.filter((q) => q.status === "proposed" || (q.status === "accepted" && ((q.kind ?? "text") === "text" || q.kind === "duplicate"))).length || "");
  const dot = document.getElementById("check-dot");
  dot.className = `dot ${S.check.ok ? "ok" : "bad"}`;
  dot.title = S.check.ok ? "The structure check passes (it does not say the records are true or safe to publish)" : "The check finds problems";
  for (const a of document.querySelectorAll("#nav a")) a.dataset.tab === tab ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current");
  const screens = { home: homeDesk, status: statusScreen, phones: phonesDesk, people: peopleDesk, pair: pairScreen, collection, item: itemPage, register: registerDesk, locations: locationsDesk, appraiser: appraiserDesk, queue, add, records, entities, questions, "both-stand": bothStand, evidence, check: checkDesk, site, sync, ids };
  const nodes = (S.tier === "appraiser" ? appraiserDesk : screens[tab] ?? (S.collector ? collection : queue))(arg);
  // Drawing the same screen again (after a save, a tap, a refresh) keeps the place you were reading.
  const keep = renderedKey === location.hash ? window.scrollY : 0;
  view.replaceChildren(...[nodes].flat(Infinity).filter(Boolean));
  if (keep) window.scrollTo(0, keep);
  renderedKey = location.hash;
  unpairedCard(tab);
  document.title = `${({ "both-stand": "Both Stand", home: "Home", ids: "IDs & export", sync: "GitHub", people: "People", queue: "Queue", status: "Status", phones: "Phones" })[tab] ?? `${tab[0].toUpperCase()}${tab.slice(1)}`} · ${S.museum.title} · Desk`;
}

/** MW-OVS-005: a phone signed in with the passcode is not paired, and nothing said so. Shown to the owner on a phone that holds no saved key; never on the laptop or on a paired phone. */
function unpairedCard(tab) {
  if (S.tier !== "owner" || S.device !== false || S.here !== false || tab === "pair") return;
  kv("get", "device").then((saved) => {
    if (saved || !S || document.getElementById("unpaired-card")) return;
    const input = h("input", { type: "text", inputmode: "numeric", autocomplete: "off", id: "unpaired-code", "aria-label": "The six digits from the laptop" });
    const go = () => { const c = input.value.replace(/[^0-9]/g, ""); if (c.length === 6) location.hash = `#/pair/${c}`; else say({ ok: false, refusal: "Type the six digits the laptop is showing." }); };
    view.prepend(h("div", { class: "card", id: "unpaired-card" },
      h("strong", {}, "This phone isn't paired yet."),
      h("p", { class: "meta" }, "Pairing lets it sign in with your fingerprint or face and open private details. On the laptop, open Phones, then Add a phone, and scan the picture with this phone's camera, or type the six digits here."),
      h("p", { class: "meta" }, "Open the desk with the name the laptop shows, like mill.local. A number address won't keep your fingerprint."),
      h("div", { class: "actions" }, input, h("button", { type: "button", id: "unpaired-go", onclick: go }, "Pair this phone"))));
  }).catch(() => {});
}

async function route() {
  if (!S) return refresh();
  render();
}

document.getElementById("sign-out").addEventListener("click", async () => {
  await call("logout", {});
  S = null;
  notice.hidden = true;
  await refresh();
});
window.addEventListener("hashchange", () => {
  notice.hidden = true;
  render();
});
refresh();


/* ── the packaged app: first-run wizard, status, what the box can't do yet ── */

function stamp() {
  const el = document.getElementById("ver");
  if (el && APP) el.textContent = `Museumwright ${APP.version}`;
}

/** What the box cannot do on this computer yet, said plainly, wherever it matters. */
function gaps() {
  if (!APP) return null;
  const lines = [];
  if (!APP.ocr) lines.push("No text reader is installed on this computer: photographs still go in, but no words are read off them, so no fields are suggested. You can type the fields yourself.");
  if (!APP.model) lines.push("No suggestion model is connected (optional). Fields such as year, grader, grade and set are still suggested from the words on each photograph, using your collection's own library; a model would add names the library hasn't met yet.");
  if (!APP.git) lines.push("Git isn't installed, so the collection's history can't be kept. Install Git, then open Museumwright again.");
  return lines.length ? h("div", { class: "card warn", id: "gaps" }, h("strong", {}, "What isn't working yet"), h("ul", {}, lines.map((l) => h("li", {}, l)))) : null;
}

function wizard(fr) {
  const root = h("div", { class: "narrow" });
  const body = h("div");
  root.append(h("h1", {}, "Welcome to Museumwright"), body);
  const STEPS = ["Welcome", "Your collection", "Recovery code", "Phone", "Done"];
  /** Every step says where you are, and its main button stays on screen however short the window. */
  let step = 0;
  const stepBar = () => h("p", { class: "step", id: "step", "aria-live": "polite" }, `Step ${step} of ${STEPS.length} · ${STEPS[step - 1]}`);
  const next = (...nodes) => body.replaceChildren(stepBar(), ...nodes.flat(Infinity).filter(Boolean));
  const readiness = () =>
    h("div", { class: "card" }, h("h2", {}, "What this computer has"),
      h("ul", {}, [
        h("li", {}, fr.ocr ? "A text reader is built in: the words on each photograph are read and kept sealed with it." : "No text reader yet: photographs still go in, but no words are read off them (so no suggested fields) until one is added."),
        h("li", {}, fr.model ? "A suggestion model is connected." : "No suggestion model connected yet (optional). Without one, fields such as year, grader, grade and set are still suggested from each photograph's words, using your collection's library; a model would add names the library hasn't met yet."),
        h("li", {}, fr.git ? "Git is present: every change is kept in the collection's history." : "Git is missing: the collection's history can't be kept. Install Git and open Museumwright again."),
      ]));

  const welcome = () => (step = 1, next(
    h("p", {}, "This sets up your collection on this computer. It takes about two minutes. Everything stays on this computer unless you choose to share it."),
    h("div", { class: "card" }, h("h2", {}, "Where your collection will live"), h("p", { class: "mono" }, fr.dataDir ?? ""), h("p", { class: "meta" }, "One folder. Back it up, and you've backed up the collection. Uninstalling Museumwright never touches it.")),
    (fr.warnings ?? []).map((w) => h("div", { class: "card warn" }, h("strong", {}, "Before you go on"), h("p", {}, w))),
    readiness(),
    h("div", { class: "actions wizard-actions" }, h("button", { class: "primary", onclick: details }, "Start"))));

  function details() {
    step = 2;
    const f = h("form", { class: "card" },
      h("h2", {}, "Name your collection"),
      h("label", { class: "field" }, h("span", {}, "Collection name"), h("input", { name: "title", required: true, placeholder: "for example: Angie's Cards" })),
      h("label", { class: "field" }, h("span", {}, "Your name (decisions are recorded under it)"), h("input", { name: "name", required: true, autocomplete: "name", placeholder: "for example: Angie" })),
      h("fieldset", {}, h("legend", {}, "What are you keeping?"),
        h("label", { class: "check" }, h("input", { type: "radio", name: "pack", value: "collector", checked: true }), " Items I own: cards, memorabilia, photographs of things (recommended). Each photograph becomes one private item; prices and certificate numbers stay in a sealed private register."),
        h("label", { class: "check" }, h("input", { type: "radio", name: "pack", value: "general" }), " A general archive of documents and pictures.")),
      boxNameField(),
      h("label", { class: "field" }, h("span", {}, "Choose an owner passcode (eight characters or more; a few words is good)"), h("input", { type: "password", name: "passcode", minlength: "8", required: true, autocomplete: "new-password" })),
      h("label", { class: "field" }, h("span", {}, "Type it again"), h("input", { type: "password", name: "again", required: true, autocomplete: "new-password" })),
      h("p", { class: "meta" }, "The passcode seals your photographs and private details. If you forget it, the recovery code on the next screen is the only way back in."),
      h("div", { class: "actions wizard-actions" }, h("button", { type: "submit", class: "primary" }, "Create my collection")));
    f.addEventListener("submit", async (e) => {
      e.preventDefault();
      const v = Object.fromEntries(new FormData(f));
      if (v.passcode !== v.again) return say({ ok: false, refusal: "The two passcodes are different. Type the same one twice." });
      const done = busy(f.querySelector("button[type=submit]"), "Creating…");
      const r = await call("first-run", { title: v.title, name: v.name, pack: v.pack, boxName: v.boxName, passcode: v.passcode });
      done();
      if (r.ok === false) return say(r);
      passcode = v.passcode;
      r.recovery ? recovery(r.recovery) : phoneStep();
    });
    next(f);
  }
  let passcode = "";

  /** This computer's name on the Wi-Fi: suggested, and locked. Changing it is possible, after being told what it costs. */
  function boxNameField() {
    const input = h("input", { name: "boxName", value: fr.boxName ?? "", required: true, readOnly: true, class: "locked" });
    const warn = h("p", { class: "warn", hidden: true, id: "boxname-warn" }, "Fingerprint sign-in on your phone is tied to this name. If you change it, any phone you pair will have to be set up again, and a name this computer doesn't really answer to will stop phones finding it.");
    const change = h("button", { type: "button", id: "boxname-change", onclick: () => { input.readOnly = false; input.classList.remove("locked"); warn.hidden = false; change.hidden = true; input.focus(); } }, "Change it…");
    return h("label", { class: "field" }, h("span", {}, "Name for this computer on your Wi-Fi (phones use it)"), h("span", { class: "row-inline" }, input, change), h("span", { class: "meta" }, "This is suggested for you: this computer's own name with .local after it. Leave it as it is unless you know you need to change it."), warn);
  }

  function recovery(code) {
    step = 3;
    const last = code.split("-").pop();
    const sheet = h("div", { id: "print-sheet" }, h("h1", {}, "Museumwright recovery code"), h("p", { class: "mono big-code" }, code), h("p", {}, "Keep this paper somewhere safe, away from the computer. It is the only way to open the sealed photographs and private details if the passcode is forgotten. It is not stored anywhere, and cannot be shown again."));
    const sure = h("input", { type: "checkbox", id: "written" });
    const typed = h("input", { id: "retype", autocomplete: "off", placeholder: "last four characters" });
    const go = h("button", { class: "primary", id: "recovery-continue", disabled: true, onclick: phoneStep }, "Continue");
    const gate_ = () => (go.disabled = !(sure.checked && typed.value.trim().toUpperCase() === last));
    sure.addEventListener("change", gate_);
    typed.addEventListener("input", gate_);
    next(
      h("div", { class: "card" }, h("h2", {}, "Your recovery code"),
        h("p", { class: "mono big-code", id: "recovery-code" }, code),
        h("p", {}, "This is shown once. If you forget your passcode, this code is the only way back into the sealed parts of your collection. Write it down or print it, and keep it somewhere safe, away from this computer."),
        h("div", { class: "actions" }, h("button", { type: "button", id: "print-code", onclick: () => { document.body.classList.add("printing"); window.print(); document.body.classList.remove("printing"); } }, "Print this page")),
        sheet),
      h("div", { class: "card" },
        h("label", { class: "check" }, sure, " I have written it down or printed it, and put it somewhere safe."),
        h("label", { class: "field" }, h("span", {}, "To be sure you copied it right, type its last four characters"), typed),
        h("div", { class: "actions wizard-actions" }, go)));
  }

  function phoneStep() {
    step = 4;
    const pw = h("input", { type: "password", id: "phone-pass", autocomplete: "current-password" });
    const on = h("button", { class: "primary", id: "phone-on", onclick: (e) => turnOnPhone(e.currentTarget, pw.value, "#/phones") }, "Turn on phone access");
    next(
      h("div", { class: "card" }, h("h2", {}, "Use your phone? (you can skip this)"),
        h("p", {}, "Phone access lets your own phone photograph items straight into the collection and sign in with your fingerprint. It opens this archive's sign-in page to everyone on your Wi-Fi network, so turn it on only on a network you trust, such as your home. It switches itself off every time Museumwright starts."),
        h("p", { class: "meta" }, "Windows will ask whether to allow Museumwright through its firewall: choose Private networks only. Your phone will then need to trust a small certificate this computer makes; the Phones page walks through it."),
        h("label", { class: "field" }, h("span", {}, "Owner passcode, to confirm"), pw),
        h("div", { class: "actions wizard-actions" }, on, h("button", { id: "phone-skip", onclick: finish }, "Skip for now"))));
  }

  function finish() {
    step = 5;
    next(h("div", { class: "card" }, h("h2", {}, "Your collection is ready"), h("p", {}, "Add your first item with Take a photo or Add. Phone access can be turned on later, on the Status page."), h("div", { class: "actions wizard-actions" }, h("button", { class: "primary", id: "wizard-done", onclick: () => { location.hash = "#/collection"; refresh(); } }, "Open my collection"))));
  }

  welcome();
  return root;
}

/** Turn phone access on, and see it through: the page's own address stops answering when the box moves to the secure one, so look for that, for the box saying why not, or for nothing happening at all, rather than redirecting blindly. */
async function turnOnPhone(btn, passcode, afterHash) {
  const done = busy(btn, "Turning on…");
  const r = await call("app-phone", { on: true, passcode }, { timeoutMs: 30000 });
  if (r.ok === false) {
    done();
    return say(r);
  }
  say(r);
  const until = Date.now() + 25000;
  let outcome = "timeout";
  let misses = 0; // one failed look proves nothing: a switch that fails closes the old listener for a moment before putting it back
  await new Promise((ok) => setTimeout(ok, 1500));
  while (Date.now() < until) {
    let a;
    try {
      a = await (await fetch("/desk/api/app", { credentials: "same-origin", signal: AbortSignal.timeout(3000) })).json();
      misses = 0;
    } catch {
      if (++misses >= 4) {
        outcome = "moved"; // this address has not answered four times running: the box is now on the secure one
        break;
      }
      await new Promise((ok) => setTimeout(ok, 1000));
      continue;
    }
    if (a.phoneProblem) {
      outcome = a.phoneProblem;
      break;
    }
    if (a.phone) {
      outcome = "moved";
      break;
    }
    await new Promise((ok) => setTimeout(ok, 1000));
  }
  done();
  if (outcome === "moved") return void (location.href = `https://${location.hostname}:${location.port}/desk/${afterHash}`);
  say({ ok: false, refusal: outcome === "timeout" ? "Phone access did not turn on within 25 seconds, and Museumwright gave no reason. Nothing is shown as on. If a Windows firewall question is open behind this window, answer it (Private networks), then try again." : `Phone access did not turn on. ${outcome}` });
}

/** "Move my collection out of OneDrive": pick a place, see it pass its checks, and let Museumwright do the rest. */
function moveCard(a) {
  const box = h("div", { id: "move-card" });
  const open = h("button", { type: "button", class: "primary", id: "move-open" }, a.sync ? `Move my collection out of ${a.sync}` : "Move my collection to another folder");
  if (a.move.blocked) return h("p", { class: "meta" }, a.move.blocked);
  const dest = h("input", { id: "move-dest", value: a.move.suggest ?? "", autocomplete: "off" });
  const pass = h("input", { type: "password", id: "move-pass", autocomplete: "current-password" });
  const result = h("p", { class: "meta", id: "move-result", "aria-live": "polite" });
  const check = async () => {
    const r = await call("app-move-check", { dest: dest.value });
    result.className = r.ok === false ? "bad" : "meta";
    result.textContent = r.ok === false ? (r.refusal ?? "That folder won't work.") : "That folder will do: it is empty or new, you can write to it, and it is not synced.";
    return r.ok !== false;
  };
  const go = h("button", { type: "button", class: "primary", id: "move-go", onclick: async (e) => {
    const btn = e.currentTarget; // gone after the first await
    if (!(await check())) return;
    if (!pass.value) return say({ ok: false, refusal: "Type your owner passcode to confirm the move." });
    if (!confirm(`Move your whole collection to ${dest.value}?\n\nMuseumwright will copy it, check every file, and restart from the new place. This takes a minute or two, and you will sign in again. Your current folder is left exactly as it is until you choose to delete it.`)) return;
    const done = busy(btn, "Moving…");
    const r = await call("app-move", { dest: dest.value, passcode: pass.value });
    if (r.ok === false) {
      done();
      return say(r);
    }
    box.replaceChildren(h("div", { class: "card" }, h("h3", {}, "Moving your collection"), h("p", { id: "move-progress", "aria-live": "polite" }, "Starting…"), h("p", { class: "meta" }, "Leave this page open. It comes back by itself. Nothing in your current folder is changed.")));
    followMove();
  } }, "Move it now");
  open.addEventListener("click", () => {
    open.hidden = true;
    box.replaceChildren(
      h("label", { class: "field" }, h("span", {}, "Move it to this folder (a place that isn't synced; you can type another)"), dest),
      h("div", { class: "actions" }, h("button", { type: "button", id: "move-check", onclick: check }, "Check this folder")),
      result,
      h("label", { class: "field" }, h("span", {}, "Owner passcode, to confirm"), pass),
      h("div", { class: "actions" }, go));
  });
  return h("div", {}, open, box);
}

/** Wait out the restart: ask the box how the move is going until it answers "done" or "failed". */
async function followMove() {
  const line = () => document.getElementById("move-progress");
  for (let i = 0; i < 600; i++) {
    await new Promise((ok) => setTimeout(ok, 1500));
    let a;
    try {
      const res = await fetch("/desk/api/app", { credentials: "same-origin" });
      a = await res.json();
    } catch {
      if (line()) line().textContent = "Restarting…";
      continue;
    }
    const m = a.move;
    if (!m) continue;
    if (m.state === "working" && line()) line().textContent = `${m.step ?? "Working"}…`;
    if (m.state === "failed") {
      view.replaceChildren(h("div", { class: "card warn" }, h("h2", {}, "The move didn't happen"), h("p", { id: "move-failed" }, m.message ?? "Something went wrong."), h("p", {}, "Your collection is exactly where it was, and nothing was changed."), h("div", { class: "actions" }, h("button", { onclick: () => location.reload() }, "Back to Status"))));
      return;
    }
    if (m.state === "done") {
      view.replaceChildren(h("div", { class: "card ok-card" }, h("h2", {}, "Your collection has moved"), h("p", { id: "move-done" }, `It now runs from ${a.dataDir ?? m.to}.`), h("p", {}, "Sign in again with your passcode. Your old folder is still where it was; Status will offer to delete it once you have checked everything is here."), h("div", { class: "actions" }, h("button", { class: "primary", onclick: () => { location.hash = "#/status"; location.reload(); } }, "Sign in again"))));
      return;
    }
  }
}

/** Only after it has started from the new place: the old copy can go, when the owner says so. */
function oldFolderCard(m) {
  const pass = h("input", { type: "password", id: "move-delete-pass", autocomplete: "current-password", "aria-label": "Owner passcode" });
  const b = h("button", { type: "button", id: "move-delete", onclick: async (e) => {
    if (!pass.value) return say({ ok: false, refusal: "Type your owner passcode to confirm deleting the old folder." });
    if (!confirm(`Delete the old folder?\n\n${m.oldFolder}\n\nYour collection runs from ${m.to}. Check that your photographs and details are all there first. This can't be undone.`)) return;
    const done = busy(e.currentTarget, "Deleting…");
    const r = await call("app-move-delete", { passcode: pass.value });
    done();
    say(r);
    if (r.ok !== false) refresh(false);
  } }, "Delete the old folder");
  return h("div", { class: "card", id: "old-folder" }, h("h2", {}, "Your old folder is still there"),
    h("p", {}, `Museumwright is running from ${m.to}. The old copy at ${m.oldFolder} was left untouched. Look through your collection; when you're happy it is all here, delete the old one so it isn't kept (and synced) twice. Type your owner passcode to confirm.`), h("div", { class: "actions" }, pass, b));
}

const badge = (t) => h("span", { class: `chip${t === "On" ? " good" : ""}`, style: "margin-right:6px" }, t);

/** The phone-access switch, shown on Status and on Phones so the owner turns it on where the phone is paired. */
function phoneCard(a, withLink = false) {
  const pass = h("input", { type: "password", id: "phone-pass", autocomplete: "current-password" });
  return (h("div", { class: "card", id: "phone-card" }, h("h2", {}, "Phone access"),
    a.phone
      ? [h("p", { id: "phone-state" }, badge("On"), " Anyone on this Wi-Fi network can reach the sign-in page."), h("p", {}, "Your phone opens: "), h("p", { class: "mono" }, `https://${a.name}:${a.port}/desk/`), (a.addresses ?? []).length ? h("details", {}, h("summary", {}, "Other addresses"), (a.addresses ?? []).map((u) => h("p", { class: "mono" }, u)), h("p", { class: "meta" }, "A phone keeps its fingerprint sign-in only for the name above, not for a number.")) : null,
         h("div", { class: "actions" }, h("button", { id: "phone-off", onclick: async (e) => {
           const done = busy(e.currentTarget, "Turning off…");
           const r = await call("app-phone", { on: false });
           done(); say(r);
           setTimeout(() => (location.href = `http://localhost:${a.port}/desk/#/status`), 1500);
         } }, "Turn phone access off")),
         h("p", { class: "meta" }, "Turning it off returns to this computer only, closes any pairing code, and signs everyone out. Paired phones stay paired.")]
      : [h("p", { id: "phone-state" }, badge("Off"), " The archive is reachable from this computer only."),
         a.phoneProblem ? h("p", { class: "bad", id: "phone-problem" }, `Phone access did not turn on. ${a.phoneProblem}`) : null,
         h("p", { class: "meta" }, "Turning it on opens the sign-in page to everyone on this Wi-Fi network (use a network you trust). Windows will ask about its firewall: choose Private networks only. It switches itself off each time Museumwright starts."),
         h("label", { class: "field" }, h("span", {}, "Owner passcode, to confirm"), pass),
         h("div", { class: "actions" }, h("button", { class: "primary", id: "phone-on", onclick: (e) => turnOnPhone(e.currentTarget, pass.value, "#/phones") }, "Turn on phone access"))]));
}

function statusScreen() {
  if (!APP) return [h("h1", {}, "Status"), h("p", { class: "meta" }, "This desk isn't running inside the Museumwright app. Run `mw desk` from a terminal and watch its window.")];
  const a = APP;
  const out = [h("h1", {}, "Status")];
  out.push(h("div", { class: "card ok-card", id: "running" }, h("h2", {}, "The archive is running"), h("p", {}, `Museumwright ${a.version} (build ${a.build}). The console window that opened with the app is the server. Closing it stops the archive; your collection is saved. Minimise it, and use Stop server below to stop cleanly.`), h("p", { class: "meta" }, a.sleep)));
  if (a.update) out.push(h("div", { class: "card" }, h("h2", {}, `Version ${a.update.latest} is available`), h("p", { class: "meta" }, "Nothing was downloaded or installed. Get it here when you choose, and your collection is untouched by an update."), h("a", { href: a.update.url, target: "_blank", rel: "noopener" }, "See what's new ↗")));
  out.push(gaps());
  for (const w of a.warnings ?? []) out.push(h("div", { class: "card warn" }, h("strong", {}, "Your collection folder is synced"), h("p", {}, w), a.sync && a.move && S.tier === "owner" ? moveCard(a) : null));
  const oldCopy = a.move?.state === "done" && a.move.startedOnNew && a.move.oldFolder ? a.move : null;
  if (oldCopy) out.push(oldFolderCard(oldCopy));

  // The guided move is always on offer to the owner, not only when a sync service is spotted. Dismissing it hides it for this browser session; it is never shown a second time.
  const dismissed = (() => { try { return sessionStorage.getItem("mw-move-offer") === "no"; } catch { return false; } })();
  if (!a.warnings?.length && !oldCopy && a.move && !a.move.blocked && S.tier === "owner" && !dismissed) {
    const offer = h("div", { class: "card", id: "move-offer" }, h("h2", {}, "Keep your collection somewhere else?"),
      h("p", { class: "meta" }, "Museumwright can move your whole collection to a folder you choose, check it arrived whole, and only then offer to delete the old copy. Nothing changes unless you do this."),
      moveCard(a),
      h("div", { class: "actions" }, h("button", { type: "button", class: "quiet", id: "move-dismiss", onclick: () => { try { sessionStorage.setItem("mw-move-offer", "no"); } catch {} offer.remove(); } }, "Not now")));
    out.push(offer);
  }

  out.push(phoneCard(a, true));
  out.push(h("p", { class: "meta" }, "To pair a phone, use ", h("a", { href: "#/phones" }, "the Phones page"), "."));

  out.push(h("div", { class: "card" }, h("h2", {}, "Open"), h("div", { class: "actions" },
    h("a", { href: S.collector ? "#/collection" : "#/queue" }, h("button", { type: "button" }, "Open the desk")),
    h("a", { href: "/", target: "_blank", rel: "noopener" }, h("button", { type: "button" }, "Open the collection site ↗")))));

  out.push(h("div", { class: "card" }, h("h2", {}, "Sealed backup"), h("p", { class: "meta" }, "A sealed file of every photograph, the words read off them, and every private detail. It opens only with your passcode or recovery code. This button saves it on this computer, in the folder shown below; the Register page offers the same file as a download. Backups made by this version open in this version of Museumwright or newer, not in an older one. Backups made by older versions still open here."),
    h("div", { class: "actions" }, h("button", { class: "primary", id: "backup-now", onclick: async (e) => {
      const btn = e.currentTarget;
      const done = busy(btn, "Sealing…");
      const stop = backupProgress(btn);
      const r = await call("app-backup", {}, { timeoutMs: 60 * 60 * 1000 }); // a large museum takes minutes; the button shows how far it has got
      stop(); done(); say(r);
      document.getElementById("backup-file")?.remove();
      if (r.file) btn.parentElement.after(h("p", { class: "mono", id: "backup-file" }, r.file));
    } }, "Sealed backup now"))));

  out.push(h("div", { class: "card" }, h("h2", {}, "Where things are"),
    h("p", {}, "Your collection (back this whole folder up):"), h("p", { class: "mono", id: "data-dir" }, a.dataDir ?? ""),
    h("p", { class: "meta" }, "Uninstalling Museumwright (deleting the program) never touches this folder. To move it, use the Move button above: Museumwright copies it, checks it, and remembers the new place."),
    h("p", { class: "meta" }, "Log of what the app did (no collection text, values or passcodes):"), h("p", { class: "mono" }, a.logFile ?? "")));

  const login = h("input", { type: "checkbox", id: "login-item", checked: !!a.startAtLogin, onchange: async () => { const r = await call("app-login-item", { on: login.checked }); login.checked = !!r.startAtLogin; } });
  out.push(h("div", { class: "card" }, h("h2", {}, "Start with this computer"), h("label", { class: "check" }, login, " Start the archive by itself when I sign in to this computer"), h("p", { class: "meta", id: "login-state" }, `Right now this is ${a.startAtLogin ? "on" : "off"}. It only starts the archive: you still sign in to the desk with your passcode, and Stop server above still stops it.`)));

  out.push(h("div", { class: "card" }, h("h2", {}, "Stop the server"), h("p", { class: "meta" }, "Stops the archive on purpose. Everything is already saved. Phones can't reach it until you open Museumwright again."),
    h("div", { class: "actions" }, h("button", { class: "danger", id: "stop-server", onclick: async () => {
      if (!confirm("Stop the server? Phones will lose the archive until you open Museumwright again.")) return;
      const r = await call("app-stop", {});
      say(r);
      view.replaceChildren(h("div", { class: "card" }, h("h1", {}, "The server has stopped"), h("p", {}, "Everything is saved. Open Museumwright again to start it. You can close this window.")));
    } }, "Stop server"))));
  return out;
}
