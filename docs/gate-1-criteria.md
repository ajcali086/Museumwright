# Gate 1 greenlight criteria (aim: 0.2), status and proposals

Set by Andrew on 2026-12-21 and relayed by the designers. **No 0.2 greenlight until all eight are met; the 0.2 decision comes only after.** The freeze holds, apart from the privacy-leak fixes already authorized. Everything below marked *proposal* is Build's draft for Shuck or Andrew to accept, change or reject.

| # | Criterion | Status (2026-12-21) | Waiting on |
|---|---|---|---|
| 1 | Retest 020–022 | **Done: held** (designers' retest of 4375060). The retest found 023–025: fixed under the privacy exception, in review, awaiting retest | Designers: retest of 023–025 |
| 2 | Fix the 018 deploy side | **Fixed and merged (#109, 0ba992f), awaiting retest.** Andrew ruled "uploads out, deploy" (option A below); built: `media/uploads` + build copy + owner-confirmed migration | Independent retest; Andrew's go-ahead before migrating live Spirit of Martinez |
| 3 | Disposition 012–015 | **Done: all four fixed, none deferred** (#108); designers' retest of a358126: held. The retest found 026–028: fixed, in review, awaiting retest | Designers: retest of 026–028 |
| 4 | QoS ≥ 85 | **Not computed.** Weights and thresholds are Andrew's (verbatim in the ledger); the per-surface rubric is Build's draft; open S1s (023, 026 until retested; the free-text note) set their surfaces to 0 | Rubric ruled (Andrew, 2026-12-21: Build's draft, scripts approved before scoring, both seats score the same build); waits on Andrew's "older 15" |
| 5 | Zero S1 | **Not met.** *2026-12-21, 9:36 PM PT:* Shuck rated MW-OVS-035 and the backup vault-settings gap **S1** (confirmed), and Andrew rated MW-OVS-036 **S1**: each counts against zero S1 until its fix is merged and the designers' V2 passes (035 and 036 in #117; the vault-settings gap queued after the backup date gap). *2026-12-21 evening:* Andrew authorized both the free-text note fix (S1 until built and V2-passed, Shuck's shape) and the MW-DEFECT-003 backup fix (severity still owed by Andrew); the backup fix is merged (#113; V2 passed on f1798c3). Later Andrew authorized the phone private count and the backup date gap, and at 6:06 PM PT put the editor's config leak (public/admin/config.yml: visitor-safe and never deployed) at the front of the queue. Queue: config.yml (merged, #116; V2 owed), phone count (reshaped under Shuck's 17:36 ruling and Andrew's 7:09 PM rulings: handles away from the laptop, random IDs; in review), notes rework (#114 closed unmerged; reworked to Andrew's ruled scope, in review), backup date gap. Residual for privacy and Gate 1, accepted by Andrew on Dec 21 at 7:09 PM PT: visitors see the real IDs of records already shown, with gaps that can say how many private records exist. None counts until V2-passed. Earlier: S1 is Andrew's definition; the levels are Build's draft. Open: 023 and 026 (fixed, not retested), the free-text note quoting a hidden record (needs Shuck), the Windows trailing-dot/:stream guard (untested on Windows); 018 deploy fixed (#109), not retested; MW-DEFECT-003 could be S1 depending on Andrew's detail | Designers' retests; Shuck: the note fix; a Windows run; Andrew: detail on MW-DEFECT-003 |
| 6 | Soak | **Not done; to run on Andrew's machine** (Andrew, 2026-12-21: capped at 4 cores / 8 GB RAM, no GPU). Steps in `docs/soak-on-andrews-machine.md`: Docker holds the cap, and the script refuses to start without it. Tried here for 2 minutes in Docker: cap read 4 CPUs / 8192 MB, 0 errors. An earlier cloud attempt (19:27 UTC) was lost to a container suspend | Andrew runs it and sends back the two result files. Limits ruled (Andrew, 2026-12-21: Build's current draft plus the older draft's fixed response-time limits, approved before judging) |
| 7 | Forced kill | **Fixed and merged (#109), awaiting retest.** The stuck-Desk finding is fixed on Andrew's word. Re-run: 120 of 120 kills recovered from the Desk (30 at 5 per operation, 90 at 15). One new low finding is open: a killed restore leaves its staging folder (Build's draft S3). See `docs/forced-kill-2026-12-21.md` | Independent retest; Shuck: S-levels; the word to fix the restore staging leftover |
| 8 | Identity baseline | **Blocked.** Needs a labelled hold-out set; format below | Andrew |

**Added to Gate 1's work (Andrew, 2026-12-21, 11:57 PM PT):** the core provenance ledger, before the backup settings signature. The full order is in the decision log for that date. The eight criteria above are unchanged. Nothing is built; the ledger's shape is Shuck's.

## 2. The 018 deploy side: options (proposal; nothing moved)

Today intake writes `public/images/uploads/<id>.<ext>` and commits it, and the host deploys `public/` as it is. So a held-off record's file is published. On a public repository it is also readable in git.

| Option | What changes | For | Against |
|---|---|---|---|
| **A. Deploy a filtered copy** | The build writes `dist/` = `public/` minus the hidden files (`hiddenFiles`, the same rule as the box); the host deploys `dist/` | Uploads stay where they are; one rule for box, copy and site | Each museum's host setting changes (output folder) through Update the museum's tools; the files stay in the repository |
| **B. Held off means kept private** | Intake writes unverified uploads to `private/media` (git-ignored, as items already do); a public copy is made only when the record is shown | Nothing held off ever reaches git or the host | Changes intake and the verify step; existing museums keep what is already committed |
| **C. Move uploads out of public/** | Uploads live in `media/`; the build copies only shown records' files into the output | Cleanest split | Biggest restructure; every museum moves its files and paths |
| D. Filter in the host workflow | The museum's CI deletes hidden files before deploying | Smallest change | Covers one host only; local viewers and other hosts are not covered |

**Build's recommendation:** A now (closes the deploy leak with the rule already tested), and B as the default for new intake (stops new held-off files entering git). With any option, files already pushed stay in git history: retracting can't reach them (see the retract limits in the decision log).

## 3. Dispositions 012–015: recommendations for Shuck

- **012, no script policy on the box's public pages (SVG on the Desk's origin): fix before the pilot.** Send the published museum's Content-Security-Policy on the box's public responses, and serve an SVG under uploads with `sandbox` (or as a download). The Desk shares that origin, so a script there could act as the owner.
- **013, absolute folder path in the skip record: fix.** Keep only the file name. It is a privacy item: the owner's account and folder names are committed, and on a public repository they are published. Small.
- **014, dot-names dropped silently; bidi controls in titles: fix.** List every skipped file in the skip record, and strip direction-control characters from titles. Low, small.
- **015, `/api/cite` and `/api/mcp` open to any origin on the box: accept the designers' reading.** The box's live copy answers only its own pages; the published static `cite.json` stays open. That conflicts with the existing test "open to any origin", which was written for the published API, so the ruling should say the box and the published site differ.

## 4–5. Definitions needed before QoS ≥ 85 or zero S1 can be claimed

1. **The QoS rubric:** its categories, their weights, how each is scored, who scores (independent of Build), and how the 74 and 76 were computed, so the same rubric scores 0.2.
2. **S1, S2, S3:** a definition of each, with examples. *Proposal for S1:* any loss of the owner's data; any private, sealed or held-off material reaching someone who may not see it; any way past sign-in or pairing. (*S2:* wrong output the owner could act on, or a broken main path with a workaround. *S3:* the rest.)
3. **Which build is scored**, and whether the 0.17 ledger's open items carry over.

## 6. Soak test (proposal)

- **Where:** the reference hardware, once named (an owner-class laptop and/or the reference mini-PC). Results labelled REAL hardware, SYNTHETIC data.
- **How long:** 24 hours (8 hours as a minimum first run).
- **Workload:** a museum of 2,000 synthetic records and 1,500 faces, half held off.
  - Visitor traffic: one request a second across public pages and uploads.
  - The owner at the Desk: one action every 5 minutes (verify, note, decide, undo).
  - A paired phone polling every 30 seconds.
  - A pull and push against a local bare repository every hour.
  - A backup every 6 hours.
- **Pass:**
  - No crash or restart, and zero server errors.
  - Memory no more than 10% above its level after the first hour, and no growth in open files.
  - Public requests under 50 ms and Desk requests under 500 ms at the 95th percentile.
  - At the end: the model check passes, `git fsck` is clean, every audit line is whole, and the last backup restores.

## 7. Forced-kill test (proposal)

- **What is killed:** the box process, by SIGKILL (on Windows, `taskkill /F`). 50 times per operation, each at a random moment during that operation: an intake batch commit; deciding N proposals; a merge (retire); vault sealing and unlock; a backup write; restore staging; a sync pull and push; an audit-log append.
- **What must survive each kill:**
  - The museum opens, and the check passes or names the file that was half-written.
  - `git fsck` is clean. A stale `index.lock` is cleared safely or reported.
  - HEAD never holds a half-written record.
  - The vault opens with the passcode and with the recovery code.
  - No sealed or private plaintext is left outside `private/`.
  - A torn audit line is skipped and reported.
  - A backup is either complete and verified or flagged incomplete.
  - A half-staged restore is ignored.
- **Risk known from the code:** museum JSON is written in place (`writeFileSync`), not written to a temporary file and then renamed. A kill mid-write can leave a truncated file in the working tree; git still holds the last commit. A finding is expected here.
- **Needs:** Shuck's or Andrew's acceptance. The power-cut case (no disk flush) needs real hardware.

## 8. Identity baseline: the format needed from Andrew

- **Now, at photo level:** the format the field test already reads (`mw field-test --labels`). It is a JSON file mapping each photograph's file name to who is in it: `{"IMG_0412.jpg": ["Frank Calicura", "Sam Calicura Jr."], "IMG_0413.jpg": null}`. `null` means nobody known. Two people with the same name are told apart by a suffix (Sr./Jr. or a short id).
- **Sample:** at least 200 faces from at least two boxes, with one box kept unseen as the hold-out.
- **Later, at face level** (for false-merge ≤ 0.5% and missed-match ≤ 5%): each face as the Desk numbers it in a photograph, with its person or "unknown" or "not a face".
- **Where it runs:** on Andrew's machine; only the counts leave it (photographs and names stay private).
