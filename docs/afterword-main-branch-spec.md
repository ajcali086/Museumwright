# Afterword — Main Branch Spec
Designer: Shuck for owner Andrew Calicura. Dec 16, 2026.
Status: spec, not approved for build. Build order after Museumwright 0.1.11 acceptance.

## 1. What Afterword is
Afterword is the house and the onramp: a personal estate archive for any household.
Museumwright by Afterword is the professional line for collectors and museums.
One engine, one record model, three doors: household, collector, museum.
Tagline: The family archive that outlives the shoebox.

## 2. Who it serves, broadest use first
- Household: documents, photographs, valuables, accounts inventory, executor handoff.
- Serious collector: provenance, grading, insurance, chain of custody.
- Small museum / historical society: public exhibit, cited archive, disagreements standing.
- Estate attorney, insurer, dealer: referral channel, client arrives organized.
General archive is the default. Collector is a pack, never the assumption.
Lesson Dec 16: a scan that only sees collection items silently zeroes a household archive.

## 3. Laws, learned the hard way
1. Machine proposes, owner decides. Nothing auto-labels, ever.
2. Silent zero is impossible. Every job ends with a plain summary: done, failed with reason, timed out with message.
3. Every proposal cites its source span or photograph. No citation, no proposal.
4. Private values sealed under owner passcode. No operator key, no escrow, no reset.
5. Local box is source of truth. Cloud, if any, is a sealed mirror, never required.
6. Face clustering groups and asks. Never identify a stranger, never match outside.
7. Disagreements stand. Both Stand, append never rewrite.
8. Acceptance counts on real hardware in release notes, or "Not yet accepted" stated plainly.
9. Signed releases, consistent publisher identity, reputation built release by release.
10. Every defect ships a regression test named for the failure.

## 4. First run, ten minutes
- Double-click one signed executable. No terminal, no account, no cloud signup.
- Name the archive, choose door: Household / Collector / Museum. Household pre-chosen.
- Owner passcode, printed recovery code, confirm written down.
- Phone pairing by QR code shown in Desk: scan, fingerprint prompt, done.
  Six-digit code fallback. Pairing expires five minutes, single use.
- First capture prompt: photograph one document or valuable. Proposal chips appear.
  Owner keeps or dismisses. First record in under ten minutes or the flow failed.

## 5. Capture
- Phone camera upload, laptop upload, website pull, folder import.
- OCR spans verbatim, keyword library grows from kept proposals, dismissed lose weight.
- Face clustering across every photograph the archive holds, originals preferred.
- Front/back pairing proposed, owner confirms. Conflicts flagged, never auto-merged.
- Learning stays in the archive. No shared training, no telemetry.

## 6. Record model
- One record per object, document, photograph, person, place, transaction, location.
- Fields carry visibility: public, public-without-value, family, sealed.
- Provenance packet export: public version for listing or exhibit,
  private version for insurer or executor with values sealed until released.
- Transfers append. History is never rewritten.

## 7. Tiers and executor handoff
- Owner: everything. Family/executor: released tiers only.
- Appraiser: insurance PDF only. Operator: no values, ever.
- Estate note releases on owner action. No automatic death trigger in v1.
- Recovery envelope: printed code, handed to executor like a key.
- Lost passcode plus recovery code means lost sealed values, stated at setup.

## 8. Security and trust
- Sealed private register, encrypted at rest, audit log of kinds not values.
- Passkeys with fingerprint on phone. Fingerprint never leaves the phone.
- Host validation, loopback default, phone access explicit toggle with plain warning.
- Guided move out of synced folders, verified copy, old folder kept until owner deletes.
- Open client, reproducible builds, license audit before fundraising.

## 9. Appliance path
- Phase 1: software on customer laptop, signed exe, $149-$249 once.
- Phase 2: professional installation, larger storage, packs, training, $1,499-$2,499.
- Phase 3: Afterword appliance, small box in the house, $499-$649,
  landed cost target $200 at modest volume. Optional sealed cloud backup $5-$8/mo.
Hardware follows paying software customers, never precedes them.

## 10. What Afterword never does
- No cloud account required. No subscription lapse locks the archive.
- No auto-identification, no external face matching, no advertising, no data sale.
- No silent failures. No install-ready claim without real-hardware acceptance.
- No new rooms without a door: narrow and deep beats broad and shallow.

## 11. Acceptance gates, in order
1. Samuel 35-plate scan counts past zero, finishes, grouped/false/missed reported.
2. QR phone pairing on real Android, fingerprint sign-in, camera upload.
3. OneDrive guided move on a real collection folder, verified.
4. Spirit of Martinez reapply as second corpus, copy only, live site untouched.
5. One paying pilot, museum or estate, scoped and delivered.
Each gate roughly doubles credibility. Skip none.

## 12. Git and session instructions
- New Claude Code session for Afterword. Main Build session stays on Museumwright acceptance.
- Work in the Museumwright repo (github.com/ajcali086/Museumwright) on a named
  afterword branch. Never commit to main directly. No force push, no history rewrite.
- One PR per change. Every CI check green before merge; a job that never ran
  (runner never acquired) is infrastructure, exception logged in the decision log
  with each cancellation, re-run on main after merge when a runner appears.
- Every defect ships a regression test named for the failure, failing before, passing after.
- Decision log entry per designer ruling. Team workflow rules in docs/team-workflow.md bind.
- Release notes state acceptance counts on real hardware, or "Not yet accepted" plainly.
  No install-ready claim without them. Signed releases, consistent publisher identity.
- Overseer reviews before merge. Designer sign-off gates: data model, money,
  credentials, publishing, deletions, weakening an invariant.
- First task in the new session: spec review and questions to designer.
  No code until Samuel acceptance gate passes in the main session.
- Spirit of Martinez repo is read-only QA for designer. Never push there.

## 13. Open owner decisions
- Final house name adoption: Afterword leading, not filed.
- Pricing per door. Pilot target and outreach timing.
- Code signing account: Azure Artifact Signing recommended, owner identity steps.
- Vision/suggestion model choice, measured model-on versus model-off.
- Cloud mirror build approval. Appliance capital and manufacturing partner.
