# Both Stand v2 (SPEC, with engineer review; not built)

Status: designer spec of 2026-12-16, approved by the owner (Andrew) 22:53 PST; received by the engineer 2026-12-17 with the engineer's review added. Companion: `docs/face-to-caption-spec.md`. **Build status (2026-12-17): step 1, the security base, is built (release flag, resolution states with history, sealed-side rule, listed migration, tool update). Steps 2–6 are not.** Shuck holds owner approvals for shapes from 2026-12-16 23:59 (owner direction).

## Core (unchanged)

Conflicts are never flattened and no winner is silently picked. Source words are never edited in place. Questions close only on evidence. The machine names facts and gaps; meaning stays with the human.

## The eight improvements (designer)

1. **Evidence weight per side:** a cited verbatim span, a named face cluster with its score, a dated document, or memory alone. Shown as "agrees in N places", never "verified".
2. **Source independence:** detect copied or derived sources (same text, same informant, a derivative record). Dependent sources count once and are labelled dependent.
3. **Resolution states:** standing; leaning (evidence heavier on one side, still open); resolved by evidence (citing the closing evidence); resolved by owner decision (labelled a decision, not evidence). All reversible; history kept.
4. **Face-to-caption feed:** a named face against a generic or contradictory caption makes a Both Stand pair and a Queue proposal. The original caption stands; the named reading is a layer.
5. **Contradiction search:** "Where do we disagree with ourselves?" lists every standing pair, ranked by evidence weight and age. This list is the research agenda.
6. **Time layer:** a belief-as-of date per side: what was believed when, what the record shows now, both standing.
7. **Public slice:** only owner-released pairs publish; sealed sides never leak through counts, search or cite.json. Public wording names the gap plainly.
8. **Learning:** dismissed proposals lose weight; kept ones strengthen the phrase and cluster pairing; local only, proposals only, never auto-resolve.

## Acceptance (designer)

Samuel corpus: name Samuel once; count caption proposals, Both Stand pairs created, correct, false, missed; the contradiction list contains the known pairs; **no sealed leakage in a public export test.** Real numbers only, labelled.

## Engineer review (from the code, 2026-12-17)

**What exists.** A Both Stand pair is a file in `src/model/both-stand` with `claim_a`, `claim_b` (each a cited span), `status` of only `standing` or `settled`, a `settled_note`, who opened it and when, and `from_proposal`. The public slice already **drops any pair that cites withheld material** (`structure/scripts/lib/public.ts`), and `cite.json` is built from that slice, so the base of improvement 7 exists. Evidence links have a `verified`/`unverified` field of their own; the display rule (never "verified" for machine agreement) applies to what the new weight line says, not to that existing field.

**What is new, and a data-model change (owner approves each):**
- Per-side evidence type and weight inputs (item 1), as-of dates (6), independence marks (2), and four resolution states with a history (3) in place of `standing`/`settled`. Existing pairs map: `standing` stays `standing`; `settled` becomes "resolved by owner decision" unless it cites evidence, which the owner confirms, **never assumed**.
- A **release flag** on the pair (7). Today a pair is public unless it cites withheld material; the new rule is "only owner-released pairs publish". **This changes what is public for existing pairs: after the change, a pair that is public today would disappear from the public slice until the owner releases it.** Proposed: a one-time, listed, owner-confirmed migration, never silent.

**Risks and proposals, said plainly:**
1. **"Leaning" is a machine saying which side is heavier.** To keep "no winner silently picked": show it as counts per side in words ("the first side cites 3 places, the second 1; still open"), never one combined score, never ordering that reads as a verdict; the owner changes or clears it at any time. Please confirm: no numeric score.
2. **Independence detection** is easy and safe for identical text (same hash) and for owner-declared sources; "same informant" and "derivative record" need fields the model does not have. Proposal: the machine marks dependence only on identical text or an owner declaration, and **says "may be dependent" for anything else, never decides**.
3. **Learning ("kept strengthens, dismissed weakens") must be visible and undoable**, like the matching cutoff, never silent; it ranks proposals only.
4. **Sealed sides never leak (the main security point).** Counts, search, cite.json, the public slice, the git history and the audit log are each a place a sealed side's existence or words could show. Proposal: an overseer attack with an export test that plants a sealed side with a marker and asserts the marker is in none of them (public export, cite.json, search results, counts, `meta`, the commit history), and that a pair with a sealed side is not counted in any public total.
5. **Face-evidence weight is biometric-adjacent.** Weight text for a face side shows a count and "agrees in N places" to the owner only; the score and the cluster stay sealed, and a public pair never carries a face side.
6. **Contradiction search** ranks by weight and age; it is an owner-only desk list. Its cost is small; its danger is that the ranking reads as a verdict, so it is labelled "where to look next", not "what is true".
7. **Time layer:** needs a date parser the museum accepts (year, year-month, a range, "about"); uncertain dates are kept as written, never normalised silently.

## Proposed order of build (after the owner approves shapes)

1. Resolution states with history, and the release flag with its listed migration, plus the leakage export test (this is the security base, so it goes first).
2. Evidence weight display (counts, words).
3. Independence marks (identical text and declared only).
4. Contradiction search.
5. Time layer.
6. The face-to-caption feed and learning, together with face-to-caption (still awaiting the owner's approval of its data shape).

## Questions for the designer and owner

1. Confirm **no combined numeric score**, only counts per side in words.
2. Is the **release flag migration** acceptable: public pairs hidden until the owner releases them, listed once?
3. Is **"settled" mapped to "resolved by owner decision"** right unless the owner points to the closing evidence?
4. Independence: machine marks only identical text and declared ones; "may be dependent" otherwise. Agreed?
5. Which **date forms** must the time layer accept?
6. Who holds the **Samuel corpus list of known pairs**, and who counts the baseline?
