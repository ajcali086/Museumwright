# Queue findings chain, steps 1, 2, 3 and 6, on Spirit of Martinez (2026-12-21)

**This is Spirit of Martinez, not the 348-card queue.** Read-only run by Build on `ajcali086/spirit-of-martinez`, main at `762d9c3`, extracted into a scratch folder with `git archive`. Nothing was written to that repository, the live site, or any museum. No private count is given: private records are left out by rule (stricter reading, until Shuck rules).

Spirit of Martinez is the hand-made museum behind the live site, older than the `mw` schema. It has no corrections queue (`src/data/corrections` holds only `.gitkeep`), so it has **no proposals**: no name, duplicate or classification proposals and no decisions on any. It has no `meta/sequences.json`.

## Step 1. Counts (records, private left out)

| | Count | Reconciles |
|---|---|---|
| Records | 135 | = 61 + 74 (by kind); = 106 + 29 (by status) |
| kind `photograph` | 61 | all verified, all with media |
| kind `object` | 74 | 45 verified with media + 29 not-held without media |
| status `verified` | 106 | = `held: true` 106; = records with media 106; = records with a plate 106 |
| status `not-held` | 29 | = `held: false` 29; none has media |
| unverified / unconfirmed | 0 | |
| duplicates | 0 | see step 3 |
| Entities | 89 | event 31, person 28, place 15, organization 14, family 1 |

Each count was taken from the record files themselves, and each id matches its file name. **Discrepancies named:**
1. **Kind names differ from Museumwright's schema.** Spirit of Martinez uses `photograph`; Museumwright requires `image`. Run through `mw`'s check, its 61 photographs would be refused as an unknown kind. Not a counting error, but the two can't be counted with one rule as they stand.
2. **"Documents" is 0 here.** Press clippings and papers (series `press` 18, `cited` 11, `personnel` 3) are filed as `object` or `photograph`, not `document`. A type filter on this museum would show Documents 0 unless they are reclassified, and that is the owner's call (step 2).
3. The 80 vs 98 field-test count doesn't apply here: no field test was run on this museum.

## Step 2. Types missing

- No record lacks a kind; no unknown kind beyond the schema difference above (`photograph`). Unclassified: **0**.
- **"Artifact" does not exist** here or in Museumwright's schema. The nearest kind is `object` (74 here: 45 held, 29 known but not held). Mapping Artifacts → object is Shuck's to rule.
- Nothing reclassified.

## Step 3. Merge canonical

- **No duplicate groups.** No two records share a title, even ignoring case and punctuation. No two of the 106 media files have the same bytes (SHA-256; all 106 files present). The Desk's own rule (same photograph bytes, or the same title unless it's generic) finds none.
- One related pair that is **not** a duplicate: `signatures` is marked `detail_of: ticket` (a close-up of the same object). The relationship is already recorded. Proposed reading: not to merge, owner to confirm.
- So there is no canonical record to propose. No rule was applied, and nothing was merged.

## Step 6. Audit prior

**Identity merges: 6, all applied, none owner-confirmed on record.** Each entity carries an `identity_assertions` entry with `action: "merge"` and `curator: "Draft for Andrew's review"`, dated 2026-10-02. They were introduced in commits `55422c0` (#24, 2026-10-01) and `9c93e33` (#25), and `13373b0` (#33, 2026-10-12) also touched them. Git history shows no later change to the curator field. **Flag: applied without a recorded owner confirmation.** The merged names show on the live site as aliases of one entity.

| Entity | Names folded in | Sources | Proposed by |
|---|---|---|---|
| Bill Calicura | Billy, William | rodia, biro, fourbrothers | draft (curator field) |
| Charles Beatie | Charles Beattie | tribune1939 | draft |
| Contra Costa Gazette | Gazette | gazette | draft |
| Dominic F. Calicura | Dominick | brothers | draft |
| John R. Barnes | BARNS | clarkbarnes | draft |
| Sam Calicura Jr. | Sam Calicura | tribune1939, beatie | draft |

- **Specific flag: "Sam Calicura" is folded into "Sam Calicura Jr."** Shuck's 12-19 triage found "Sam" is at least two men in the 348-card queue. The rationale given cites one 1939 runway story in two sources. It may be right for those passages, but it is an identity merge of the kind the 12-19 ruling says the owner decides. Andrew to confirm or split.
- **Reversibility:** each is a plain edit to one entity file (remove the alias and the assertion) and is in git history; there is no in-app undo, because this museum predates the Desk.
- **Aliases:** 109 in all, each listing its sources. None is sourceless, so MW-OVS-020's case doesn't arise here.
- **Classifications:** kind and status were set by hand in the original filing (#23, "Records: one JSON file per plate"). No machine classification is on record.
- **Text freeze:** `src/model/frozen.json` (2026-10-02) freezes passage ids "by the author's decision" (#26). That is the one decision recorded as the author's own.

## What this can't show

Real queue numbers (the 348 cards), duplicate proposals, decision provenance (`decided_by`, `decided_on`) and the field-test count all need Andrew's own museum folder. The designers' `tools/queue-census.mjs` is meant for that.
