# Milestone 0.2: plan (draft for the designer; owner decides)

Status: proposal. Nothing here is decided until the designer signs it off. 0.1.12 (easier pairing) ships first; 0.2 is what follows.

## Rule for cutting 0.2

0.2 is cut only when every item below is marked **accepted on real hardware** (with counts, labelled real, with corpus and date) or **explicitly deferred with a reason in the decision log**. Synthetic numbers are never acceptance. Same gate as the face scan.

## Items, in order

| # | Item | State on 2026-12-17 | What is needed to accept | Who |
|---|---|---|---|---|
| 1 | Face scan | Accepted: 35 of 35 on the owner's laptop, 0.1.11 (real) | Done | Owner |
| 2 | Faces: groups, crops, naming, cutoff | Built; not checked on real data | Owner opens People, names the Samuel group, answers about 20 "is this them" prompts; counts go to the designer; tune 0.93 only from those counts | Owner, designer |
| 3 | Easier pairing (QR, one tap, six digits, unpaired-phone card) | 0.1.12 released; Linux and CI only | A real phone scans, taps, uses its fingerprint; the unpaired card shows and clears | Owner |
| 4 | Publish a person | Spec written, not built; three designer answers held | Designer releases the answers; build; overseer attack; then owner accepts on a real named group. Faces' naming stays private; publishing is a separate owner action | Designer, engineer |
| 4b | Face-to-caption proposals | Designer spec received 2026-12-16; engineer review and six questions in `docs/face-to-caption-spec.md`; not built | Designer answered 2026-12-16 (fixed phrases, ask when ambiguous, private layer, recorded dismissal); owner approves the data shape (data-model change); build; overseer attack on privacy of the corrected layer; acceptance on the Samuel plates against the text-only baseline (real counts) | Designer, owner, engineer |
| 4c | Both Stand v2 | Approved by the owner 2026-12-16 (evidence weight per side, source independence, resolution states, contradiction search, time layer, sealed sides never leak to the public slice). **The spec is in the owner's workspace and has not reached the engineer, so it is not reviewed or scheduled** | The spec in the repo (`docs/`), engineer review, data-model questions to the owner, overseer attack on the sealed-sides rule; then build | Designer, owner, engineer |
| 5 | Local model evaluation | Harness merged; no real run | Designer fixes the rule (provisional: recall +5 points, precision down at most 2, no more clicks), chooses models (licence and size), and scope (fields only, or names and questions); a real run on the owner's corpus | Designer, owner |
| 6 | Synphorus A/B | Harness built; real corpus not run | Owner exports the corpus (`mw experiment export-corpus`); real run; no stage removed without designer sign-off | Owner, designer |
| 7 | Open design question: loopback-only plain listener | Not changed | Designer decides; changes the listener model, so a security review first | Designer |
| 8 | Test debt | People-scan guard on moves untested; WebP in packaged exe now tested | Add the test | Engineer |

## Order of work

1. Owner steps (2, 3, 6) can start now and need no build.
2. Engineer: item 8 now; item 4 as soon as the designer releases the held answers; item 5 once the rule and models are fixed.
3. Every security finding preempts feature work.

## Out of scope for 0.2 (unless the designer adds it)

Code signing of the Windows program; any change to what leaves the computer.

## Decisions needed

- Designer: release the three held answers for publish-a-person; fix the model-evaluation rule, models and scope; decide item 7.
- Owner: timing of the People session and the phone pairing test.
