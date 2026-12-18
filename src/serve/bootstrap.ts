/**
 * The phone setup page (secure address, option A: guided local trust).
 *
 * A second, plain-HTTP listener that serves exactly three things and nothing
 * else: a "set up this phone" page, its script, and the box's public
 * certificate-authority file. It has no Desk, no API, no cookie and no state,
 * so nothing private is reachable through it; a regression test names an
 * attempt to reach the Desk or API here.
 *
 * Why plain HTTP: the phone cannot open the secure address until it trusts
 * the certificate, and Android lets only its own Settings install one. The
 * page downloads the certificate and checks its bytes against the SHA-256
 * fingerprint carried in the picture on the owner's laptop screen before it
 * offers to install anything. Stated limit: someone already on the owner's
 * network during setup could alter this page and skip that check; the
 * fingerprint on the laptop screen is the owner's anchor.
 *
 * Only private-network callers are served (see `privateRemote`).
 */
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { isPrivateIp } from "./tls.ts";

/** A caller on this computer or the owner's private network; anything else is dropped. */
export function privateRemote(addr: string | undefined): boolean {
  if (!addr) return false;
  const a = addr.replace(/^::ffff:/i, "").toLowerCase();
  if (a === "::1") return true;
  if (a.includes(":")) return /^fe[89ab]/.test(a) || /^f[cd]/.test(a); // link-local and unique-local IPv6
  return isPrivateIp(a) || /^169\.254\./.test(a);
}

/** Drop any connection that does not come from a private address. */
export function privateOnly(server: Server) {
  server.on("connection", (sock) => {
    if (!privateRemote(sock.remoteAddress)) sock.destroy();
  });
}

const PAGE = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Set up this phone</title>
<style>body{font:17px/1.45 system-ui,sans-serif;margin:0;padding:18px;max-width:34rem;margin-inline:auto;color:#1c1b19;background:#faf8f4}h1{font-size:1.4rem}.bad{color:#9b1c1c;font-weight:600}.ok{color:#14532d}a.btn,button{display:block;width:100%;box-sizing:border-box;padding:14px;margin:12px 0;border-radius:10px;border:0;background:#1f4b99;color:#fff;font:inherit;text-align:center;text-decoration:none}ol{padding-left:1.2rem}li{margin:.5rem 0}.quiet{color:#555}@media(prefers-color-scheme:dark){body{background:#161513;color:#eee}.quiet{color:#aaa}.bad{color:#ff8a8a}.ok{color:#86efac}}</style>
</head><body><h1>Set up this phone</h1><p id="msg" aria-live="polite">Checking…</p><div id="steps" hidden></div><script src="/setup.js"></script></body></html>`;

const SCRIPT = String.raw`(function () {
  var msg = document.getElementById("msg"), steps = document.getElementById("steps");
  function sha256(bytes) {
    var K = [], p = 2, n = 0, i, j;
    function frac(x) { return ((x - Math.floor(x)) * 4294967296) | 0; }
    while (n < 64) { for (j = 2; j * j <= p && p % j; j++); if (j * j > p) { K[n] = frac(Math.pow(p, 1 / 3)); n++; } p++; }
    var H = [], q = 2; n = 0;
    while (n < 8) { for (j = 2; j * j <= q && q % j; j++); if (j * j > q) { H[n] = frac(Math.pow(q, 1 / 2)); n++; } q++; }
    var l = bytes.length, words = [], bitLen = l * 8, total = (((l + 8) >> 6) + 1) * 16;
    for (i = 0; i < total; i++) words[i] = 0;
    for (i = 0; i < l; i++) words[i >> 2] |= bytes[i] << (24 - (i % 4) * 8);
    words[l >> 2] |= 0x80 << (24 - (l % 4) * 8);
    words[(((l + 8) >> 6) + 1) * 16 - 1] = bitLen;
    for (var o = 0; o < words.length; o += 16) {
      var w = words.slice(o, o + 16), a = H.slice();
      for (i = 16; i < 64; i++) {
        var s0 = ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^ ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^ (w[i - 15] >>> 3);
        var s1 = ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^ ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      var A = a[0], B = a[1], C = a[2], D = a[3], E = a[4], F = a[5], G = a[6], Hh = a[7];
      for (i = 0; i < 64; i++) {
        var S1 = ((E >>> 6) | (E << 26)) ^ ((E >>> 11) | (E << 21)) ^ ((E >>> 25) | (E << 7));
        var ch = (E & F) ^ (~E & G);
        var t1 = (Hh + S1 + ch + K[i] + w[i]) | 0;
        var S0 = ((A >>> 2) | (A << 30)) ^ ((A >>> 13) | (A << 19)) ^ ((A >>> 22) | (A << 10));
        var mj = (A & B) ^ (A & C) ^ (B & C);
        var t2 = (S0 + mj) | 0;
        Hh = G; G = F; F = E; E = (D + t1) | 0; D = C; C = B; B = A; A = (t1 + t2) | 0;
      }
      H[0] = (H[0] + A) | 0; H[1] = (H[1] + B) | 0; H[2] = (H[2] + C) | 0; H[3] = (H[3] + D) | 0;
      H[4] = (H[4] + E) | 0; H[5] = (H[5] + F) | 0; H[6] = (H[6] + G) | 0; H[7] = (H[7] + Hh) | 0;
    }
    return H.map(function (x) { return ("00000000" + (x >>> 0).toString(16)).slice(-8); }).join("");
  }
  function params() {
    var out = {};
    location.hash.replace(/^#/, "").split("&").forEach(function (p) { var k = p.split("="); if (k[0]) out[k[0]] = decodeURIComponent(k.slice(1).join("=")); });
    return out;
  }
  function say(text, cls) { msg.textContent = text; msg.className = cls || ""; }
  var P = params();
  history.replaceState(null, "", location.pathname);
  if (!P.f || !P.c || !/^https:\/\//.test(P.to || "")) return say("Open this page by scanning the picture on your computer's screen.", "bad");
  fetch("/ca.crt", { cache: "no-store" }).then(function (r) { return r.text(); }).then(function (pem) {
    var b64 = pem.replace(/-----[A-Z ]+-----/g, "").replace(/\s+/g, "");
    var bin = atob(b64), bytes = [];
    for (var i = 0; i < bin.length; i++) bytes.push(bin.charCodeAt(i));
    if (sha256(bytes) !== P.f.toLowerCase().replace(/[^0-9a-f]/g, "")) {
      return say("This isn't the certificate your computer showed. Do not install it. Close this page and ask for a new picture on the computer.", "bad");
    }
    say("Your phone will ask once to trust this box. After that, fingerprint only.", "ok");
    var ua = navigator.userAgent, how;
    if (/Android/i.test(ua)) how = ["Tap Download the certificate below.", "Open Settings and search for “CA certificate”.", "Tap CA certificate, then Install anyway.", "Choose the file you just downloaded.", "Come back to this page and tap I've done that."];
    else if (/iPhone|iPad/i.test(ua)) how = ["Tap Download the certificate below, then Allow.", "Open Settings, tap Profile Downloaded, then Install.", "Open Settings, General, About, Certificate Trust Settings, and turn it on.", "Come back to this page and tap I've done that."];
    else how = ["Download the certificate below and install it as a trusted authority in your phone's settings.", "Come back to this page and tap I've done that."];
    steps.hidden = false;
    var ol = document.createElement("ol");
    how.forEach(function (t) { var li = document.createElement("li"); li.textContent = t; ol.appendChild(li); });
    var dl = document.createElement("a"); dl.className = "btn"; dl.href = "/ca.crt"; dl.setAttribute("download", "museumwright-box.crt"); dl.textContent = "Download the certificate";
    var done = document.createElement("button"); done.type = "button"; done.textContent = "I've done that";
    var note = document.createElement("p"); note.className = "quiet"; note.textContent = "This certificate only vouches for this computer's own address on your network.";
    steps.append(ol, dl, done, note);
    var direct = document.createElement("a"); direct.className = "btn"; direct.hidden = true; direct.textContent = "Open the pairing page directly";
    // The check above can fail for reasons a page can't see (a blocked port, a phone setting). Opening the address is the real test: if the certificate isn't trusted the phone says so itself.
    function fail() {
      say("This page couldn't confirm it from here. That can mean the certificate isn't trusted yet, or only that this page isn't allowed to check. Tap Open the pairing page directly: if your phone shows a warning there, go through the steps again.", "bad");
      direct.href = P.to + "/desk/#/pair/" + encodeURIComponent(P.c);
      direct.hidden = false;
    }
    steps.append(direct);
    done.addEventListener("click", function () {
      say("Checking…");
      fetch(P.to + "/desk/api/reachable", { mode: "no-cors", cache: "no-store" }).then(function () {
        location.href = P.to + "/desk/#/pair/" + encodeURIComponent(P.c);
      }, function () {
        // Two different problems look the same from here, so tell them apart: the same secure address by number, which needs the certificate but no name lookup.
        var u = new URL(P.to);
        if (location.hostname === u.hostname) return fail();
        fetch("https://" + location.hostname + (u.port ? ":" + u.port : "") + "/desk/api/reachable", { mode: "no-cors", cache: "no-store" }).then(function () {
          say("Your phone trusts the certificate, but it can't find this computer by its name (" + u.hostname + "). Some phones can't look up names ending in .local. Nothing is wrong with the certificate.", "bad");
        }, fail);
      });
    });
  }, function () { say("This page couldn't reach your computer. Is Museumwright open and phone access on?", "bad"); });
})();`;

export function createBootstrap(o: { ca: string }): Server {
  const h = (res: ServerResponse, status: number, type: string, body: string | Buffer) => {
    res.writeHead(status, {
      "content-type": type,
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      "content-security-policy": "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'self' https:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    });
    res.end(body);
  };
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== "GET" && req.method !== "HEAD") return h(res, 405, "text/plain; charset=utf-8", "Not allowed.");
    const path = (req.url ?? "/").split(/[?#]/)[0];
    if (path === "/" || path === "/setup") return h(res, 200, "text/html; charset=utf-8", PAGE);
    if (path === "/setup.js") return h(res, 200, "text/javascript; charset=utf-8", SCRIPT);
    if (path === "/ca.crt") {
      res.setHeader("content-disposition", 'attachment; filename="museumwright-box.crt"');
      return h(res, 200, "application/x-x509-ca-cert", o.ca);
    }
    return h(res, 404, "text/plain; charset=utf-8", "Not here.");
  });
  privateOnly(server);
  return server;
}
