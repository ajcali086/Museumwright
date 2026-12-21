# QoS defect ledger: the grade-76 build (0.1.17), DRAFT

Drafted by Build on 2026-12-21, at Andrew's request (relayed by the designers). Shuck has final say on every severity and disposition.
**This is a draft.** Where a term isn't defined, the gap is flagged below; nothing here invents a definition.

## Undefined terms (flagged, not filled in)

| Term | Status | What's needed |
|---|---|---|
| **QoS grade 76** | The number came from the Chief's directive. No rubric reached Build, so Build can't recompute it or say what moves it to 85. | The rubric (what is scored, the weights), or the grading note behind 76. |
| **S1 / S2 / S3** | Not defined anywhere Build can see. The overseer uses High / Medium / Low. | A severity scale. Until then the overseer's words are shown, and **no S1/S2 count is claimed**. |
| **Visitor count** | Not defined. Build can see GitHub release download counts (2 per 0.1.17 asset, 3 for win-x64; one of each is Build's own verification download) but not page views or clones (refused, 403). The live Spirit of Martinez site's traffic isn't visible to Build. | What is counted (site visitors, downloads, installs?) and where it is read. |
| **Blind workflow / blind restore / soak "reference hardware"** | The workflows are named but no script or observer is set; the reference mini-PC's spec is decided after the benchmarks. | A written test script, an observer, and the hardware. |
| **Ergo caps** | Not agreed. The one capped run (2B) used caps Build chose. | The caps. |

## Defects on 0.1.17 (commit 74d56f4)

| ID | Found by | Overseer severity | S-level | State | Evidence |
|---|---|---|---|---|---|
| MW-OVS-011 public slice side doors (link cites, Both Stand closing evidence, alias sources) | Designers' stress test, 2026-12-21; also in 0.1.16 | High, hold install | *undefined* | **Fixed** (b104fb3); designers' retest: holds | `test/mw-ovs-011-public-slice-side-doors.test.ts` fails on 74d56f4, passes with the fix |
| MW-OVS-016 shareable / phone export keeps rows quoting hidden records | Same | High, hold install | *undefined* | **Fixed** (b104fb3); designers' retest: holds for what the test covers | `test/mw-ovs-016-shareable-export.test.ts`, `test/shareable-scrub.test.ts` |
| MW-OVS-018 a held-off record's own upload file (`public/images/uploads/<id>.<ext>`) served by the box, deployed, kept in the shareable copy | Designers' retest of b104fb3, 2026-12-21 | High, hold | *undefined* | **Box and shareable copy: fixed** (5fce0ad); designers' retest: holds. **Deploy side: open**, awaits Shuck's ruling on where uploads live | `test/mw-ovs-017-019-retest-b104fb3.test.ts` (its deploy check is marked todo), `test/mw-ovs-018-uploads-guard.test.ts` |
| MW-OVS-017 an entity label spelled only by a hidden anchor survives in the slice and the copy | Same | Medium | *undefined* | **Fixed** (5fce0ad); retest: holds for the case tested | same retest file; `nameByShown` cases |
| MW-OVS-019 the shareable copy deleted `meta/sequences.json`, so it was not a museum | Same | Low | *undefined* | **Fixed** (5fce0ad); retest: holds | same retest file |
| MW-OVS-020 an alias typed with no source, spelled only by a hidden record, published and shared | Designers' retest of 5fce0ad, 2026-12-21 | Medium, hold | *undefined* | **Fix in review**, not yet retested | `test/mw-ovs-020-021-retest-5fce0ad.test.ts` |
| MW-OVS-022 the box re-read every record on every public request (about 125 ms each at 2,000 records, blocking the Desk) | Same | Medium, hold (availability) | *undefined* | **Fix in review**, not yet retested | same file |
| MW-OVS-021 files named for a hidden record in other ways ("r-0002 copy.txt", "r-0002_back.jpg", "R-0002.txt") served and shared | Same | Low | *undefined* | **Fix in review**, not yet retested | same file; `namedFor` cases |
| Free-text notes can quote hidden records (Markdown and other non-JSON text isn't scrubbed in the shareable copy) | Designers' retest note | not rated | *undefined* | **For Shuck** (design) | none yet |
| MW-OVS-012 box serves the public museum with no script policy on the Desk's origin (SVG) | Same | Medium (fix before the box is opened to others) | *undefined* | Open | Overseer's `mw-ovs-012-box-public-csp.test.ts` (received 2026-12-21; held, fix not authorized) |
| MW-OVS-013 skip record carries an absolute folder path | Same | Low | *undefined* | Open | Overseer's `mw-ovs-013-014-intake-odd-files.test.ts` (received; held) |
| MW-OVS-014 dotted names silently dropped; direction-control characters kept in titles | Same | Low | *undefined* | Open | Same file |
| MW-OVS-015 `/api/cite` and `/api/mcp` send `Access-Control-Allow-Origin: *` | Same | Low, design question | *undefined* | **For Shuck** (conflicts with the existing test "open to any origin") | Overseer's `mw-ovs-015-cite-cors.test.ts` |
| Desk pull builds the public slice even when the check refuses | Same (seen in code) | not rated | *undefined* | Open. Its leak is closed by MW-OVS-011's fix (the slice itself now filters), but the build still ignores a refusing check | `src/serve/server.ts`, sync pull |
| Windows upload named CON, NUL, AUX… accepted, file lost | Same (seen in code) | not rated | *undefined* | Open | not reproduced (needs Windows) |
| `face-caption.test.ts` "a name in a log" ECONNRESET (keep-alive race in the test harness) | Same; seen once by Build earlier, not reproduced in 8 runs | not product | *undefined* | Open | `test/admin/box.ts` |
| People slow at scale (5–7 s at 1,500 faces, 25–33 s at 2,500) | Build, synthetic | not rated | *undefined* | Open, after the pilot (pilot-first order) | decision log |
| Sensitive fields not masked by default at field level (records are flagged and held back instead) | Build, against the Chief's privacy threshold | not rated | *undefined* | Gap, not a regression | decision log, QoS gates entry |

## Measurements against the Chief's thresholds

None of these has been measured: 0 raw sensitive fields across UI, store, logs, exports and network; blind screen captures; blind workflow; 2-hour soak; blind restore; recovery time; p95 cold start, search and ingest; Ergo task success. False-merge and missed-match rates need the owner's labelled identity hold-out, which doesn't exist yet. **Claimed: nothing.**

## Not on this ledger

Anything from the owner's real 158 records, 348-card queue or a real phone: none of it has been run on 0.1.17.
