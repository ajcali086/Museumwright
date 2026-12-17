# Prebaked secure address (PLAN for 0.2; owner direction 2026-12-16 late; not built)

Status: plan for the designer and owner. No data-model change is proposed. Build after the answers to the questions at the end.

## Owner requirement (0.2, not nice-to-have)

The terminal step (`mw desk --https --host 0.0.0.0`) disappears for owners. First run makes the certificate; the Desk serves HTTPS by default when phone access is on; the Phones QR carries the full pairing token and the certificate fingerprint; the phone scans, trusts, asks for the fingerprint, done; the six-digit typed fallback stays; a certificate mismatch stops plainly before the fingerprint prompt; the firewall is Private networks only; phone access is off by default and off at restart; no terminal, no typed address, no warning page for the owner to interpret. **Acceptance (designer): the owner pairs a real Android phone and takes one camera photo into the collection with only the passcode and fingerprint taps.**

## What already exists (checked in the code, 0.1.12)

- **Phone access is a button on the Desk** (`app-phone`) in the packaged program.
- **The certificate is made by the program**, no outside tool (`src/serve/tls.ts`): a local authority limited by name constraints to the box's own names and private addresses, and a leaf for the box's names; its key never leaves the state folder.
- **HTTPS when phone access is on**, listener rebuilt (`switchPhone`), rolled back with a plain reason if it fails.
- **Off by default and off at restart** (the state is not saved; the app starts on this computer only).
- **QR pairing and the six-digit fallback** (0.1.12).

## What is missing

0. **The terminal text still shows in the packaged program.** The Phones tab (and the pairing panel) tell an owner whose phone access is off to restart the desk with `mw desk --https --host 0.0.0.0` (`desk/desk.js`). In the packaged program that line must be a button, "Turn on phone access", that does it. Small fix; part of this work.

1. The certificate is made on the first turn-on of phone access, not at first run (small; can make it at first run).
2. **The phone must trust the authority before it will open the secure address.** Today the owner is sent to download and install the certificate, and the first visit to the HTTPS address shows a browser warning. This is the hard part (below).
3. The QR carries the code but **not the certificate fingerprint**, and nothing stops a mismatch before the fingerprint prompt.
4. The firewall: Windows asks once when the program first listens on the network; the prompt defaults to Private networks, but the program does not choose.
5. The listener binds every address (`0.0.0.0`).

## The hard constraint, said plainly

**Android will not let a web page or a scanned code install a trusted certificate authority.** The only way, on stock Android, is the phone's own Settings flow: open the downloaded certificate, **Install anyway** on a system warning screen, and pick it. That is several taps in the phone's settings and one warning the OS shows, and no program can remove them. Therefore **"only passcode and fingerprint taps, no warning page" cannot be met with a certificate the program makes itself.** What can be done is to make that flow as short and guarded as it can be, or to remove the need for it another way (options below).

## Options

**A. Guided local trust (no outside service; recommended for 0.2).**
- Phone access on: also listen with a tiny **plain-HTTP bootstrap on a second port** that serves only two things: a "set up this phone" page and the public certificate file (no Desk, no API, nothing private; the certificate is public).
- The Phones QR points to that page and carries the pairing token and the **authority's SHA-256 fingerprint**. The page downloads the certificate and **checks its bytes against the fingerprint in the QR before offering to install**; a mismatch stops with a plain sentence ("This isn't the certificate your computer showed. Do not install it.") and **nothing is installed and the fingerprint prompt never starts**.
- It then shows the phone's own install steps in plain words with the right menu names for the phone, and, once installed, sends the phone on to the secure address with the code already in, for the single fingerprint tap.
- Honest limits: the phone's Settings steps and its OS warning remain (about 5 taps, once per phone); the bootstrap page is plain HTTP, so **an attacker already on the home network during setup could alter the page and skip the check** (the fingerprint is the owner's anchor; the QR on the laptop screen cannot be altered). That is the same exposure the current flow has, now with a check where there was none. Stated for the owner to accept or refuse.

**B. A real public certificate for the box (removes the Android steps and every warning).**
- Needs a domain the project controls and an automatic certificate request that proves control by publishing a DNS record, with the private key still made on the owner's computer. It makes the secure address work on any phone with no trust step at all.
- Costs: **an outside service** (the program contacts a certificate authority and a DNS service, so something leaves the computer, and the box's private address appears in public DNS); a domain; a running dependency. It conflicts with "nothing leaves this computer" and with the secure-from-the-start positioning, unless the owner decides otherwise. **Owner decision, not an engineering one.**

**C. A small companion Android app** that holds the trust itself and talks to the box (camera, fingerprint). No certificate trouble, but a second product to build, sign, publish and keep up. A future milestone, not 0.2.

**Not an option:** asking the owner to switch off browser security, or to accept a warning page.

## Also in 0.2, whichever option

- Bind **only the private network addresses** (and loopback), not every address, so a public or guest network interface is never reachable.
- Make the certificate at first run.
- Windows Firewall: keep Private networks, and detect and say plainly if the phone cannot reach the box ("Windows may be blocking it: allow Private networks"); adding a rule ourselves needs administrator rights and a second Windows prompt, so it is **not** done unless the owner asks.
- Test with a virtual Android passkey and a real second device on the owner's network; the acceptance test is the owner's real Android phone.

## Proposed build, if A

1. Certificate at first run; bind to private addresses only.
2. The plain-HTTP bootstrap listener (serves the page and the public certificate only; a regression test names an attempt to reach the Desk or API through it) and the fingerprint check in the page.
3. The QR with the token and the fingerprint; the mismatch stop; the guided install page per phone.
4. Overseer attack on the bootstrap listener (who can reach it, what it serves, what a hostile neighbour can do).
5. Owner's real Android test (the designer's acceptance).

## Questions for the designer and owner

1. **Which option?** A (guided local trust, with the unavoidable Android steps and the stated bootstrap limit), B (a real public certificate, which sends the box's address to public DNS and needs an outside service), or both (A now, B later).
2. Is **"no warning page"** acceptable as "no *browser* warning page; the phone's own install screen remains"? Otherwise only B or C meets it.
3. Binding to private addresses only: agreed? (It also means a phone on a guest network cannot reach the box.)
4. Windows Firewall: keep the Windows prompt (Private ticked by default) and say plainly if blocked, or add a rule ourselves with an administrator prompt?
