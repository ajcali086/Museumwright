# How we work (effective 2026-12-16)

Set by the designer, relayed 2026-12-16. Binding on every session and role. The dated memory of rulings is `docs/decision-log.md`.

## Shared rules

- The machine proposes; the owner decides. Nothing auto-labels or silently rewrites. Disagreements stand (they are recorded, not overwritten).
- Synthetic numbers are never acceptance. Every number is labelled **synthetic** or **real**, with the corpus and the date.
- No likeness, private values, passcodes, or secrets in the repo, fixtures, logs, or relays.
- State verification scope plainly: **harness**, **CI**, **real hardware**, **second device**. Anything not tested is named as untested, never implied.
- The decision log in the repo is the memory. Rulings, thresholds, and rejected alternatives are recorded the same day.

## Roles

- **Owner:** direction, approval of significant changes, real-hardware acceptance counts.
- **Designer:** spec before build; thresholds fixed before experiments; sign-off gates; a single relay channel with dedupe IDs; verify before reporting.
- **Engineer:** confirm an overseer finding from the code before fixing it, or rebut it with evidence. Every security fix ships a regression test that names the attack. Pre-mortem before merge: three ways this breaks in a real home. Merge on green CI. Threat checklist per feature (below).
- **Overseer / tester:** read-only clone; reproduce first; each finding carries an ID, a severity, and whether an owner install should hold. Start from the attack pre-mortem list and the invariants.

## Threat checklist (every feature)

1. Who holds the keys?
2. What survives a lock or sign-out?
3. What leaves the box?
4. What can a hostile page or a network neighbour reach?

## Flow

Designer spec → engineer build → overseer attack → fix with regression test → CI green → merge → release with its limits stated → owner acceptance → counts to designer → tune.

Security findings preempt feature work; the order resumes after.

## Merge discipline (engineer)

CI is green only when every check is `success`: a cancelled or never-started job is not green. Re-run it; never merge past it. (A lapse of this kind on 2026-12-16 is recorded in the decision log.)

## Pre-mortem template (before merge)

Three ways this breaks in a real home: 1) ... 2) ... 3) ...
