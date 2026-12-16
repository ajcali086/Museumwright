# Afterword spec: review and questions for the designer

Reviewer: engineer (Afterword session). 2026-12-16. Reviews `docs/afterword-main-branch-spec.md` against the code at 0.1.11 (`6e85b6e`), `docs/team-workflow.md`, `docs/decision-log.md` and `docs/collector-archive-spec-v2.md`.

**Status: review only. No code is written until the Samuel acceptance gate (spec §11.1) passes in the main session.** Every statement about the code below was checked by reading the source; nothing was run on real hardware.

## Summary

The spec fits the engine well: most of its laws are already invariants in the code (citation-only proposals, sealed vault with no operator key, clustering without identification, silent-zero summaries, loopback default and Host allowlist, guided move out of synced folders, appended audit log). It is mostly a new front door (door chooser, household defaults, QR pairing) over the existing engine.

It also changes some things the code does today without saying so. Four of them hit designer sign-off gates (data model, credentials, weakening an invariant, publishing). They are marked **[gate]** below and need a ruling before any of them is built.

## A. Where the spec conflicts with the code or with earlier rulings

**A1. [gate: data model] Visibility goes from three levels to four.** The code has `private`, `public`, `public-no-value` (`src/items.ts`). Spec §6 lists `public`, `public-without-value`, `family`, `sealed`.
- Is `sealed` just a new name for today's `private`, or a stricter level?
- `family` is new. Every record written so far is `private`, so does an existing `private` record become `sealed` or `family`? A migration of record visibility is a data-model change.
- *Recommendation:* keep the stored values, show `private` as "Sealed" in the Desk, and add `family` as a fourth stored value. New records stay sealed by default.

**A2. [gate: credentials] What family and executor can see.** Today `family` is a keyed tier (`KEYED_TIERS = ["family","appraiser"]`, `src/vault.ts`). It holds its own wrap of the vault key and **reads values and the whole register**. Only the estate note is hidden until the owner releases it (`src/serve/register.ts:45`). Spec §7 says "Family/executor: released tiers only", which reads as stricter.
- Does family see values before release, yes or no? If no, family must stop holding a key until release. That changes who holds keys (threat checklist item 1).
- Release is per item today (`estate_released` on each register). Spec §7 says "estate note releases on owner action". Is that per item, or one release for the whole archive?

**A3. [gate: weakening an invariant] A six-digit pairing code is weaker than today's.** Today's fallback code is 8 characters from a 31-symbol alphabet (about 40 bits), with 3 tries and a 5-minute window (`src/serve/devices.ts`). Six digits is about 20 bits. With 3 tries and 5 minutes it is still hard to guess, but it is a weakening, so it needs your sign-off.
- *Recommendation:* the QR code carries the full token, and the typed fallback stays the current 8-character `XXXX-XXXX` code. Either way the code stays single use, expires, and closes after 3 wrong tries.

**A4. Phone trust is the real blocker for gate 2, and it is still an open design question.** Passkey sign-in on the phone exists (`src/serve/webauthn.ts`). The phone's camera and WebAuthn both need HTTPS that the phone trusts. Today the box serves its own certificate authority. Spec §4 ("scan, fingerprint prompt, done") gives no step where an Android phone comes to trust that authority. The decision log entry for MW-DEFECT-002 still has an open question for you: the laptop's own browser warns on the secure address, and a loopback-only plain listener beside the secure one would fix that.
- Please rule on the listener model, and on how the phone trusts the box (install the CA profile, a pinned per-box certificate shown in the QR, or something else). Gate 2 cannot pass a ten-minute first run without this.

**A5. Which phase comes first: the earlier spec says operator-run, this one says the customer's own laptop.** Collector spec v2 says "phase 1 is operator-run. Collectors do not run boxes." Afterword §9 makes phase 1 a signed exe on the customer's laptop, with professional installation as phase 2. Does Afterword replace collector spec v2 on this point?

**A6. [gate: publishing] Does the "no cloud" law cover today's GitHub sync and public site?** Law 5 says the cloud is at most a sealed mirror. Today the Desk can hold a GitHub remote and token (`src/serve/auth.ts`, `remote`) and publish a public site (Vercel). Publishing the public slice is not a sealed mirror.
- *Recommendation:* the rule reads "nothing private leaves the box unsealed; publishing the public slice is an owner action behind the existing typed-confirmation preview." Please confirm, or say if the household door should hide publishing by default.

**A7. A private packet with "values sealed until released" can't stay sealed once it is a file.** After a PDF leaves the box, nothing keeps it sealed. A password-protected PDF is weak protection.
- *Recommendation:* the private packet is only generated, from inside the Desk, after release, and its audit entry records that kind. Before release there is no private file at all. Or choose an encrypted container format. Your call.

**A8. Branch name.** §12 asks for a branch named for Afterword. This session is fixed by its environment to `claude/lucid-mccarthy-tvg1ci`. Do you accept that name for Afterword work, or should the owner start a session on a branch named `afterword/...`?

## B. Gaps: things the spec needs before it can be built

**B1. There is no "Household door" in the code.** There is a collector pack (`structure/packs/collector.json`), and without it you get the general archive (decision log, MW-DEFECT-001-C). Is Household simply "no pack", or a new `household.json` pack with record kinds such as document, account, policy, valuable? If it is a new pack, it is a data-model sign-off.

**B2. [gate: credentials] "Accounts inventory" (§2).** Does it ever store passwords, PINs, or full account numbers?
- *Recommendation:* never store passwords. Store the institution, the account type, the last 4 digits, and who to contact, with the account fields sealed by default. A password manager is a different product with a different threat model.

**B3. "Place" and "location" in §6.** Are they two record kinds or one? The collector pack's `location` means "where an item is kept", and it is private. A `place` sounds public and historical.

**B4. Person records depend on publish-a-person.** Person records plus face clusters need the three questions in `docs/publish-a-person-spec.md` answered. They are still pending (decision log, 2026-12-16).

**B5. The ten-minute first run needs a way to measure it.** Who times it, on what hardware, and from which click to which click? *Proposal:* a first-time user who is not the owner, on a real Windows laptop, from double-click to first kept proposal. The time is recorded as **real**, with the date. If it's over 10 minutes, the flow failed.

**B6. Printing the recovery code.** Is "printed" literal (a print button, plus retyping some of its characters to confirm), or is writing it down enough? Today the code is shown once when the vault is made. The spec's statement that a lost passcode plus a lost recovery code means the sealed values are lost already matches the vault (no escrow).

**B7. Fix the counting procedure for gate 1 before the run.** "Grouped/false/missed" needs a ground truth: the owner's own count of faces and people across the 35 plates, made before reading the scan's groups. Workflow rule: thresholds are fixed before the experiment. Is the cutoff fixed at 0.93 for this run (decision log, 2026-12-15)?

**B8. Where the gate 4 copy lives.** Spirit of Martinez as a second corpus: the copy has to live on the owner's machine, outside this repo. The workflow forbids likenesses in repos and fixtures. Please confirm, and say whether its numbers are reported as **real**.

**B9. Who oversees Afterword.** §12 requires overseer review before merge. Is that the same overseer session as Museumwright, or a new one?

## C. Risks to flag now

**C1. Name and publisher identity.** Signed-release reputation (SmartScreen) builds up under one publisher name. If the house name changes after the first signed release, that reputation starts again. Settle the name (§13) before the first signed release, or sign as a stable legal entity whatever the product is called.

**C2. GPLv3 and the appliance.** The repo is GPLv3 (`LICENSE`). Under GPLv3 §6, an appliance sold to households is a "User Product", so buyers must get the Installation Information needed to run modified builds on the box. A locked, signed-boot appliance would conflict with that. This also bears on "open client" and on how paid packs are licensed. Put it in the license audit (§8) well before phase 3.

**C3. "Signed executable" while signing isn't set up yet.** Signing is an open owner decision (§13). Until it is settled, releases are unsigned, and the first run starts with a Windows warning. Should first-run docs and release notes say so plainly in the meantime?

**C4. The spec doesn't depend on Synphorus or the model.** §5's growing keyword library is the existing lexicon learning. The Synphorus A/B and the model evaluation both still have no real results. Afterword should not assume either stays. Noted only so nobody builds on them as settled.

## D. Already matching the code (no action)

Proposals only with a cited span (`check:model`, `src/kinds.ts`). No operator-held key; the operator never reaches the register. The appraiser gets the insurance PDF and nothing else (`src/serve/server.ts:458`). The audit log records kinds, not values. Clustering only, cutoff 0.93. Every face scan ends with a summary (0.1.11). Host allowlist and loopback default. Guided move with a verified copy, and the old folder deleted only with the passcode. Moves are refused during intakes. No telemetry in the code (searched: none).

## Requested order of rulings

1. A2 and A1 (key holding and visibility), because everything in §6 and §7 rests on them.
2. A4 (phone trust), because it blocks gate 2.
3. A3, B1, B2.
4. The rest, at your pace.
