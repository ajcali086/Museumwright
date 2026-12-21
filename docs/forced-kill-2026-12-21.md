# Forced kill, 2026-12-21 (Gate 1, criterion 7)

**Labels.**
- Data: **SYNTHETIC**. The photographs are fixtures, each made distinct by a trailing byte; the records are hand-made with made-up words.
- CPU: **REAL**, this cloud container (4 logical CPUs, Intel Xeon, 16 GB).
- GPU: none.
- No real museum was touched.

**Definition** (Andrew): "forced kill x5". Held reading: 5 kills for each risky operation.

**Script:** `scripts/stress/forced-kill.ts`, run on the PR #109 head (a358126 plus the 018 change).

## How it runs

Each operation runs once uninterrupted, to time it. It then runs five more times, each on a fresh copy of the same museum, and is killed with SIGKILL at 1/6, 2/6, 3/6, 4/6 and 5/6 of that time.

- **What is killed:** the whole process group, so the box and everything it started (git, the build) go at once, as in a crash or power cut. For restore, it is the `mw` process doing the work.
- **Checks on the museum as the kill left it:**
  - every JSON file under `src/`, `meta/`, `packs/` and `public/data/` parses;
  - `git fsck` passes;
  - every record's media file exists;
  - whether a `.git/index.lock` was left.
- **The owner's way back:** start the box again, sign in, and press Discard on the Sync desk if anything is uncommitted.
- **Checks after that:**
  - nothing is left uncommitted;
  - the model check passes on the working tree;
  - the model check passes on HEAD, which is what a push would send;
  - no record is lost unless the operation was kept.

## Results

| Operation | Uninterrupted | 1/6 | 2/6 | 3/6 | 4/6 | 5/6 |
|---|---|---|---|---|---|---|
| intake: take in 40 photographs | 529 ms | not kept, nothing lost | not kept, nothing lost | not kept, nothing lost | not kept, nothing lost | **stuck: 41 staged** |
| publish: show 40 items | 409 ms | not kept, nothing lost | not kept, nothing lost | not kept, nothing lost | **stuck: lock + 40 left** | **stuck: 80 staged** |
| retract: 40 items private again | 314 ms | not kept, nothing lost | not kept, nothing lost | not kept, nothing lost | **stuck: 80 staged** | **stuck: 80 staged** |
| merge a duplicate pair (300 records) | 306 ms | not kept, nothing lost | not kept, nothing lost | not kept, nothing lost | **stuck: lock + 4 staged** | **stuck: 4 staged** |
| uploads-move: 300 files | 397 ms | not kept, nothing lost | not kept, nothing lost | not kept, nothing lost | **stuck: lock + 602 left** | **stuck: 602 staged** |
| restore a sealed backup (400 files) | 363 ms | not kept, nothing lost | not kept, nothing lost | not kept, nothing lost | not kept, nothing lost | not kept, nothing lost |

**What held in all 30 kills:**
- no truncated JSON;
- `git fsck` passed;
- no original lost: every record's file was where it said;
- HEAD always passed the check, so nothing half-done was ever committed and a push could not send it;
- restore was all-or-nothing, with no partial `private/` and no staging folder left.

**Finding: a kill during the commit leaves the Desk stuck. 9 of the 25 box kills.**
Confirmed from the code (`src/serve/actions.ts` `settle`, and `discard` in `src/serve/git.ts`).

1. `settle` runs `git add -A` and then `git commit`. A kill between the two leaves the change **staged**.
   - `discard()` runs `git checkout -- .`, which restores the working tree *from the index*, where the half-made change sits, so it changes nothing.
   - The Desk then refuses every write: "The museum has changes no commit holds".
   - Discard can't clear it.
   - Pressing Commit on the Sync desk would **keep** the half-made operation. The check would still stand in its way only where the check fails.
2. If the kill lands inside a git command, `.git/index.lock` is left behind. It survives a restart (3 of 25).
   - `discard()` ignores git's failure and still runs `git clean -fdq`. That removes the new untracked files (the stripped copies, the moved files) while the edited records stay.
   - The working tree then fails the check: records point at missing files.
   - The originals are safe, in `private/` or in HEAD, but getting back needs a git command by hand.

A kill that came **before** `git add` was recovered by Discard every time (12 kills). Unstaged changes go back cleanly.

**S-level: Build's draft is S2.** The owner is blocked, and recovery needs a terminal. Nothing was lost for good in these runs, and HEAD stayed sound. It would be S1 "data loss" only if the stuck state led to losing something, for example by committing the half-made operation. Shuck rules.

**Fix: built on Andrew's word (2026-12-21, "Build the stuck-Desk fix now"). Results in "After the fix" below.** What was proposed:
- `discard()` becomes `git reset -q --hard HEAD`, then `git clean -fdq` only if the reset succeeded. A failed discard is reported to the owner, not swallowed.
- The box, on start and before Discard, removes a `.git/index.lock` that is older than a few seconds while no git process is running in the museum.
- Regression test: this script's kills at 4/6 and 5/6, run as a test.

**Limits of this run:**
- Five evenly spaced kills per operation can show a window but can't prove there is none. The window for a torn JSON write (a few microseconds inside `writeFileSync`) was not hit, which is no proof it can't be.
- Records are written in place, not by a temporary file and rename. A kill exactly inside a write could still truncate one file before it is committed. Only Discard, once fixed, would undo that.
- A kill is not a power cut at the disk level. Data still in the operating system's write cache is not tested.

## After the fix

**What changed:**
- `discard()` in `src/serve/git.ts` now resets the index as well as the files (`git reset --hard HEAD`), so a staged half-made change goes too.
- It cleans untracked files only if that reset succeeded, so there's no more half-discard.
- A failure goes back to the owner: "Couldn't go back to the last commit, so nothing was changed. If the box has just been restarted, try again in a few seconds."
- A `.git/index.lock` older than 10 seconds (git holds its lock for milliseconds) is removed when the box starts and before every Discard. A younger lock is left alone, since a running git may hold it.

**Regression test:** `test/forced-kill-recovery.test.ts`, 4 cases:
- a change staged between add and commit;
- a dead git's lock;
- a fresh lock: Discard refuses whole and deletes nothing;
- a box started after the kill clears an old lock.

All 4 fail on the old code and pass with the fix.

**Re-run on the fixed code.** Same data and CPU labels.

| Run | Kills | Kills that left a staged change | Kills that left a lock | Recovered by the owner from the Desk |
|---|---|---|---|---|
| 5 per operation | 30 | 7 | 4 | **30 of 30** |
| 15 per operation (denser sweep) | 90 | 21 | 6 | **90 of 90** |

"Recovered" means:
- after a restart, sign-in and Discard, nothing is uncommitted;
- every record's file is where it says;
- the check passes on the tree and on HEAD;
- no record is lost.

In 10 of the 120 kills, the first Discard refused because the box had restarted within 10 seconds of the kill, so the lock was still young. The owner's second press, 11 seconds later, worked. Across all 120 kills, no JSON file was truncated and `git fsck` passed every time.

**Harness correction.** The first dense run flagged two kills as "S1 data loss": a record already edited while its file was not yet copied or moved. Those were mid-write states, not losses. After Discard, nothing was missing and the check passed. The script now counts a missing file as lost only if it is still missing after the owner's way back.

**New finding: not fixed, outside Andrew's word.** In 1 of 15 restore kills, the staging folder `.private.restoring-…` was left beside `private/`.
- It holds copies of what the backup restores: the sealed vault file, the audit log and media.
- Its permissions are owner-only, and git ignores it twice over: by its own `.gitignore`, and by the museum's `.private.restoring-*/` line, which covers the moment after the restore removes its own.
- It doesn't block a retry, but nothing cleans it up later.
- Build's draft S-level: S3. Proposed fix: a restore removes any older staging folder before it starts.
