# QoS defect ledger: the grade-76 build (0.1.17), DRAFT

Drafted by Build on 2026-12-21, at Andrew's request (relayed by the designers). Shuck has final say on every severity and disposition.
**This is a draft.** Andrew's definitions are applied below; where a term is still undefined, the gap is flagged and nothing is invented.

## Definitions (Andrew, 2026-12-21, relayed by the designers)

| Term | Definition | Build's held reading / still open |
|---|---|---|
| **QoS score** | Weighted: privacy 30, Queue 20, Records 20, People 15, older surfaces 15. Pass at 85 overall, no surface below 75, privacy at least 90. | "Older" = every surface outside Queue, Records and People (stricter reading, held until confirmed). **How each surface is scored inside its weight is undefined:** Build's draft rubric is below, for Shuck to rule. |
| **S1** | Any leak, false merge, data loss, or a failure of publish, retract or restore. | S2 and S3 not defined; Build's draft: S2 = wrong output the owner could act on, or a broken main path with a workaround; S3 = the rest. S-levels below are **Build's draft assignment**; Shuck has final say. |
| **Soak** | 4 hours, capped at 4 cores and 8 GB RAM, no GPU. | Workload and pass marks: Build's proposal in `docs/gate-1-criteria.md`, now at 4 h and these caps. |
| **Forced kill** | 5 times. | Read as 5 kills per risky operation, everything must survive (stricter than 5 in all). |
| **Identity baseline** | On Andrew's labels; false ≤ 1. | Read as at most 1 false merge in the hold-out set (stricter than the Chief's ≤ 0.5% for a set under 200). |
| **Visitor count** | Still undefined. | What is counted and where it is read. |
| **Ergo caps** | Still undefined. | The caps. |

### Draft per-surface rubric (Build's proposal, for Shuck)

Each surface starts at 100 and is scored on the build being graded, by someone other than Build, from its open findings and a scripted pass:
- Any open S1 on the surface: the surface scores 0 and the gate fails, whatever the total.
- Each open S2: −15. Each open S3: −3.
- Scripted pass: each step of the surface's script (written beforehand, run on a fresh museum and on real data) that fails or dead-ends: −10.
- Counts that don't reconcile on the surface: −10 each.
- Total = Σ weight × surface score / 100.

## Defects on 0.1.17 (commit 74d56f4)

| ID | Found by | Overseer severity | S-level | State | Evidence |
|---|---|---|---|---|---|
| MW-OVS-011 public slice side doors (link cites, Both Stand closing evidence, alias sources) | Designers' stress test, 2026-12-21; also in 0.1.16 | High, hold install | S1 (leak) | **Fixed** (b104fb3); designers' retest: holds | `test/mw-ovs-011-public-slice-side-doors.test.ts` fails on 74d56f4, passes with the fix |
| MW-OVS-016 shareable / phone export keeps rows quoting hidden records | Same | High, hold install | S1 (leak) | **Fixed** (b104fb3); designers' retest: holds for what the test covers | `test/mw-ovs-016-shareable-export.test.ts`, `test/shareable-scrub.test.ts` |
| MW-OVS-018 a held-off record's own upload file (`public/images/uploads/<id>.<ext>`) served by the box, deployed, kept in the shareable copy | Designers' retest of b104fb3, 2026-12-21 | High, hold | S1 (leak); deploy side **fixed** (0ba992f, #109), not retested | **Box and shareable copy: fixed** (5fce0ad); designers' retest: holds. **Deploy side: fixed** under Andrew's "uploads out, deploy": uploads live in `media/uploads`, the build copies only shown records' files into git-ignored `public/images/uploads`; existing museums migrate through Update the museum's tools on the owner's yes. Awaits independent retest. Files already pushed stay in git history | `test/mw-ovs-017-019-retest-b104fb3.test.ts` (deploy check now real), `test/mw-ovs-018-uploads-guard.test.ts`, `test/uploads-move.test.ts` |
| MW-OVS-017 an entity label spelled only by a hidden anchor survives in the slice and the copy | Same | Medium | S1 (leak) | **Fixed** (5fce0ad); retest: holds for the case tested | same retest file; `nameByShown` cases |
| MW-OVS-019 the shareable copy deleted `meta/sequences.json`, so it was not a museum | Same | Low | S2 | **Fixed** (5fce0ad); retest: holds | same retest file |
| MW-OVS-020 an alias typed with no source, spelled only by a hidden record, published and shared | Designers' retest of 5fce0ad, 2026-12-21 | Medium, hold | S1 (leak) | **Fixed** (4375060, #103); designers' retest of 4375060: holds | `test/mw-ovs-020-021-retest-5fce0ad.test.ts` |
| MW-OVS-022 the box re-read every record on every public request (about 125 ms each at 2,000 records, blocking the Desk) | Same | Medium, hold (availability) | S2 | **Fixed** (4375060, #103); designers' retest of 4375060: holds | same file |
| MW-OVS-021 files named for a hidden record in other ways ("r-0002 copy.txt", "r-0002_back.jpg", "R-0002.txt") served and shared | Same | Low | S1 (leak) | **Fixed** (4375060, #103); designers' retest of 4375060: holds | same file; `namedFor` cases |
| Free-text notes can quote hidden records (Markdown and other non-JSON text isn't scrubbed in the shareable copy) | Designers' retest note | not rated | S1 (leak), **open** | **For Shuck** (design) | none yet |
| MW-OVS-012 box serves the public museum with no script policy on the Desk's origin (SVG) | Same | Medium (fix before the box is opened to others) | S1 (leak path: script on the Desk's origin) | **Fixed** (a358126, #108); designers' retest of a358126: holds | `test/mw-ovs-012-box-public-csp.test.ts` |
| MW-OVS-013 skip record carries an absolute folder path | Same | Low | S1 (leak of a local path) | **Fixed** (a358126, #108); designers' retest of a358126: holds | `test/mw-ovs-013-014-intake-odd-files.test.ts` |
| MW-OVS-014 dotted names silently dropped; direction-control characters kept in titles | Same | Low | S2 (a file left out without a word); S3 (direction marks) | **Fixed** (a358126, #108); designers' retest of a358126: holds | Same file |
| MW-OVS-015 `/api/cite` and `/api/mcp` send `Access-Control-Allow-Origin: *` | Same | Low, design question | S1 (unpublished text readable by any site) | **Fixed** (a358126, #108; box only, the static cite.json stays open); designers' retest: holds | `test/mw-ovs-015-cite-cors.test.ts`; `test/cite.test.ts` updated |
| MW-OVS-023 a link (symlink) in public/ with an ordinary name serves a hidden record's file, or a file outside the museum | Designers' retest of 4375060, 2026-12-21 | Medium, hold install | S1 (leak) | **Fix in review** (authorized by Andrew under the privacy exception), not yet retested. The box judges the real file a path opens: outside public/ and media/uploads, or a hidden record's, it answers 404 | `test/mw-ovs-023-025-retest-4375060.test.ts`; `test/mw-ovs-023-028-build-cases.test.ts` |
| MW-OVS-024 a sourceless alias spelled by no record is published when the entity has only shown anchors | Same | Low | S1 (leak, when the alias was copied from a hidden record) | **Fix in review**, not yet retested. The 020 rule now applies to every anchored entity, in the slice and in the shareable copy | same files |
| MW-OVS-025 the hidden-files cache statted every record and upload on every public request (16 ms each at 2,000 + 2,000) | Same | Low | S2 (availability) | **Fix in review**, not yet retested. The collection is statted at most once a second (at once after a Desk write); a name made from an id is judged from that record's file on every request | same files |
| MW-OVS-026 an uploaded page or script under /images/ runs on the Desk's origin | Designers' retest of a358126, 2026-12-21 | Medium, hold install (with 023) | S1 (leak path: script on the Desk's origin) | **Fix in review**, not yet retested. Everything under /images/ is sandboxed with no script; a page, script or XML there goes out as plain text to download; an SVG stays an image under the sandbox (a deviation from the designers' patch, which made SVG plain text); a PDF keeps the museum policy | `test/mw-ovs-026-028-retest-a358126.test.ts`; Build cases |
| MW-OVS-027 every Mac folder's .DS_Store added a "What the batch skipped" record | Same | Low | S3 | **Fix in review**, not yet retested. System litter (.DS_Store, ._ files, Thumbs.db, desktop.ini, Spotlight and Trash folders) passed over quietly; other dotted names still listed | same file |
| MW-OVS-028 a pulled web page's title kept direction marks | Same | Low | S3 | **Fix in review**, not yet retested. Stripped wherever a record title is made | same file |
| MW-OVS-029 a link in media/uploads (the 023 attack on the new layout) is served by the box and copied by the build into public/images/uploads: a hidden record's file, or any file outside the museum | Designers' retest of 0ba992f, 2026-12-21 | High | S1 (leak) | **Fix in review** (authorized by Andrew under the privacy exception), not yet retested. Box side already closed by #110's 023 fix; tightened so a file is served only when its real path is inside the folder serving it and isn't a hidden record's. The build copies plain files only, never follows a link, and takes out a copy an earlier build made of a link's target | `test/mw-ovs-029-030-retest-0ba992f.test.ts`; `test/mw-ovs-029-031-build-cases.test.ts` |
| MW-OVS-030 a folder in media/uploads stops the build (EISDIR) | Same | Low | S2 (Build's draft: the site can't be built) | **Fix in review**, not yet retested. Folders are passed over | same files |
| MW-OVS-031 the uploads move skipped a same-named but different file, leaving the record on the other file and the old one to be overwritten | Same | Low | S1 candidate (data loss from the working tree; recoverable from git history) | **Fix in review**, not yet retested. Different same-named files make the preview and the move refuse (409), naming every pair; byte-for-byte twins are skipped quietly | `test/mw-ovs-031-uploads-move-twin.test.ts`; Build cases |
| Forced kill: a kill between `git add` and `git commit` left the Desk stuck (Discard couldn't undo a staged change; a stale lock survived restarts) | Build's forced-kill run, 2026-12-21 (SYNTHETIC data, REAL cloud CPU) | not rated | S2 (Build's draft) | **Fixed** on Andrew's word (0ba992f, #109); re-run 120 of 120 kills recovered; not retested | `test/forced-kill-recovery.test.ts`; `docs/forced-kill-2026-12-21.md` |
| A killed restore leaves its staging folder `.private.restoring-…` (sealed copies; git ignores it twice; not cleaned later) | Same, 1 of 15 restore kills | not rated | S3 (Build's draft) | Open, not authorized | `docs/forced-kill-2026-12-21.md` |
| MW-DEFECT-003 "on a live backup/restore, there was no indication" (Andrew's words, nothing added) | Andrew, 2026-12-21, relayed by the designers | not rated | S2 draft; S1 if the operation didn't finish or lost data | Open; detail asked of Andrew (phase, which indication, outcome, surface, whether live Spirit of Martinez). Synthetic reproduction 2026-12-21 (`docs/mw-defect-003-repro-2026-12-21.md`): **a backup fails once private files pass ~380 MB** (both buttons show only the engine error "Cannot create a string longer than 0x1fffffe8 characters"); no progress on either button or `mw restore`; the box stalls up to 3 s at 300 MB. Not fixed. Facts: backup buttons show "Sealing…" then a message; restore exists only as `mw restore` in a terminal (one line at the end, no progress) | none yet |
| Desk pull builds the public slice even when the check refuses | Same (seen in code) | not rated | S2 | Open. Its leak is closed by MW-OVS-011's fix (the slice itself now filters), but the build still ignores a refusing check | `src/serve/server.ts`, sync pull |
| Windows upload named CON, NUL, AUX… accepted, file lost | Same (seen in code) | not rated | S1 if confirmed (data loss), unreproduced | Open | not reproduced (needs Windows) |
| `face-caption.test.ts` "a name in a log" ECONNRESET (keep-alive race in the test harness) | Same; seen once by Build earlier, not reproduced in 8 runs | not product | not product | Open | `test/admin/box.ts` |
| People slow at scale (5–7 s at 1,500 faces, 25–33 s at 2,500) | Build, synthetic | not rated | S3 | Open, after the pilot (pilot-first order) | decision log |
| Sensitive fields not masked by default at field level (records are flagged and held back instead) | Build, against the Chief's privacy threshold | not rated | S2 (gap) | Gap, not a regression | decision log, QoS gates entry |

## Measurements against the Chief's thresholds

None of these has been measured: 0 raw sensitive fields across UI, store, logs, exports and network; blind screen captures; blind workflow; the 4-hour capped soak (Andrew, 2026-12-21; to run on Andrew's machine); blind restore; recovery time; p95 cold start, search and ingest; Ergo task success. False merges (Gate 1: at most 1 in the hold-out) and missed matches need Andrew's labelled hold-out, which doesn't exist yet. **Measured since:** the forced kill (SYNTHETIC data, REAL cloud CPU). Its stuck-Desk finding is fixed and re-run: 120 of 120 kills recovered from the Desk, and a killed restore's leftover staging folder is open (Build's draft S3); see `docs/forced-kill-2026-12-21.md`. Not independently retested. **QoS score: not computed** (the per-surface rubric is a draft, and S1s are open). **Claimed: nothing.**

## Not on this ledger

Anything from the owner's real 158 records, 348-card queue or a real phone: none of it has been run on 0.1.17.
