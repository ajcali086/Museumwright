# Face-to-caption proposals (SPEC, with engineer review; not built)

Status: designer draft of 2026-12-16 (owner's idea), received 2026-12-17, with the engineer's review added. **Nothing here is built.** Build only after the designer answers the questions at the end (workflow: spec, then build; data-model changes and threshold defaults need the owner).

## The idea (owner, Andrew)

Apply the named faces to captions: "a man" becomes the named person, so smart identifiers need to guess less from text. Positioning: **named faces are the power; a deep internal archive, secure from the start**, not a sharing app with privacy added later.

## Rule

**Face identity is evidence, not an edit.** A source caption is never rewritten in place.

## Flow (designer)

1. People scan groups faces; the owner names a cluster once.
2. For each photograph in that cluster, read the caption or passage text linked to the plate.
3. Generic person phrases ("a man", "an older woman", "the boy on the left") become proposal targets.
4. Queue a proposal: replace the phrase with the named person, citing (a) the verbatim caption span, (b) the face cluster and its strictness score, (c) the photograph or plate id.
5. Owner keeps or dismisses. Keeping makes a corrected reading layer beside the original (Both Stand); the original stands. A dismissal teaches: that phrase and cluster pairing loses weight.
6. Later matches generate proposals only: never an auto-label, never an auto-rewrite.

## Safeguards (designer)

- Living people: private unless the owner publishes the person.
- Several faces in a photograph: a positional phrase ("left", "centre") is proposed only if the face position matches; ambiguous means ask, never propose.
- Confidence in plain words: how many grouped, the score, "agrees in N places", never "verified".
- Embeddings stay sealed in the register; the caption layer carries a name and a citation, not biometric data.
- Text guessing demoted: it fills gaps only where no named face exists; face evidence outranks text inference; a conflict goes to the Queue as Both Stand.

## Acceptance test (designer)

Samuel plates: name Samuel once; count caption proposals generated, correct, false, missed. Target: fewer manual identifier decisions per photograph than the text-only baseline. Real numbers only, labelled with corpus and date.

## Engineer review (from the code, 2026-12-17)

**What already exists and fits.** The proposal kinds (`src/kinds.ts`: contradiction, question, field, gap, duplicate, link) with the span rule (every quote must be verbatim in the source, else dropped). Corrections are files in `src/data/corrections`, status proposed, kept or dismissed by the owner. Both Stand exists as a model file. Face boxes (fractions of the picture, display orientation) and the sealed per-picture faces are in `private/faces`; groups, names and the owner's decisions are in the sealed state. The text reader's words are sealed per photograph. So: a new proposal **kind** that reads a sealed name and sealed caption words and writes an ordinary correction is the natural shape.

**Where it is hard, said plainly.**
1. **Positional phrases need a face-to-person match inside the picture.** A cluster says "this photograph contains Samuel" and where his box is. "The boy on the left" can be checked against box positions only when the picture's faces are all named or clustered; with one named face among several unknown ones, "left" cannot be confirmed. Proposal: positional phrases are proposed only when every face in the picture is named, or the phrase's side matches the only named face's side AND no unnamed face lies on that side; otherwise ask.
2. **"A man" with two named men in the picture** is ambiguous: ask, never propose (as the designer says). With one named face and one unnamed, "a man" is not safe either unless the other is clearly not a man, which the machine cannot know: ask.
3. **Phrase finding is a language task.** A fixed phrase list ("a man", "a woman", "the boy") works offline and is checkable; free wording needs the local model and is subject to the span rule. Proposal: start with a fixed, owner-visible list; a model is a later, separate decision (it falls under local model evaluation).
4. **The corrected reading layer is a data-model change** (a new correction shape or a new kind of record: the caption as the owner reads it, citing the original span and the cluster). **Escalate before build: the owner decides the shape.** The original text and its source span must stay untouched and unchanged, and the new layer must carry the name and the citation only, no embedding or crop.
5. **The name is private.** Naming stays private until the owner publishes the person (publish-a-person). A kept proposal puts a private name into a record, so the corrected layer must be **private by default** (sealed, like the register fields), and **publishing a person must not publish the corrected layers** unless the owner does that separately, per record. This is the main security question; it needs the overseer's attack before release.
6. **"Dismissal teaches" must be bounded.** Weights that change silently are the kind of thing the workflow forbids ("nothing silently rewrites"). Proposal: a dismissal is recorded and shown; the pairing is not proposed again for that photograph; any wider learning is a visible, owner-undoable change, like the cutoff's.
7. **Counts for the acceptance test** need the baseline (text-only identifier decisions per photograph on the same plates), so the harness should count manual decisions with and without the face evidence, as the A/B experiment does.
8. **Threat checklist.** Who holds keys: the vault key opens names, faces and captions together, as now. What survives lock: nothing new in the clear. What leaves the box: nothing. What a hostile page or neighbour can reach: the same owner-only routes as People (owner, at the desk, never a paired phone).

## Questions for the designer (answers needed before build)

1. May the first version use a **fixed phrase list** (no model)? Which phrases? (Proposed: a man, a woman, a boy, a girl, an older man, an older woman, the man, the woman, the boy, the girl, and the same with "left", "right", "centre".)
2. For a **positional** phrase, is the rule above (every face named, or the named face alone on that side) right, or stricter?
3. Is the **corrected reading layer private by default and never published with the person**, unless the owner publishes that record separately?
4. What should a **dismissal** change: only "do not propose this again for this photograph", or a visible per-cluster weight?
5. Which **model of data** for the layer: a new correction kind inside the existing corrections folder (smallest change), or a separate record? (Owner approval needed: data-model change.)
6. Acceptance: confirm the baseline (text-only decisions per photograph on the Samuel plates) and who counts it.

## Designer ruling (relayed with the owner's go-ahead, 2026-12-16 late)

1. **Fixed phrase list first, no model dependency.** (The list itself is still to be agreed; the proposal above stands as the starting point.)
2. **Positional phrases only on a clear face-position match; ambiguous means ask, not propose.**
3. **The corrected-reading layer is private by default, and publishing a person must not publish those layers.**
4. **A dismissal loses weight for that phrase and cluster pairing, and is recorded.** Engineer note, to build against: the weight change is shown to the owner and can be undone, like the cutoff's (the workflow rule that nothing silently rewrites).
5. **The data-model shape still needs the owner's approval before any build.** Not built until then.
6. **Acceptance baseline: the Samuel plates.** Name Samuel once; count proposals correct, false and missed; compare with the text-only decisions per photograph. Real numbers only.

Open: the phrase list; the shape of the layer (item 5); who counts the baseline.
