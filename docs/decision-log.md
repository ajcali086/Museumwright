# Decision log

The repo's memory. Newest last. Each entry: date, ruling, who, and the alternatives rejected. Numbers are labelled **synthetic** or **real**.

## 2026-12-15

- **Face clustering, not identification.** Faces are grouped; naming is the owner's and private. Cutoff **0.93**, bounds 0.88–0.97, step 0.01, tuned after 20 answers. Proposals sealed; names private; no public entity "approved for this release". (Designer sign-off.) *Rejected:* a 0.90 default (dlib unit-normalised cosine for different people was about 0.885; too close).
- **WebP plates are decoded** (wasm), not converted. (Designer.)
- **Release notes state production advisories** by count and severity; moderate acceptable if none critical or network-facing. (Designer.)

## 2026-12-16

- **Synphorus A/B experiment.** Corpus 50–100 owner-labelled uploads; identical readings and library in both runs; per-stage switches and `--no-synphorus`; precision, recall, clicks per item; leave-one-out and alone ablation. **Decision rule fixed: a stage earns its place if removing it costs at least 20% more clicks at equal recall (also equal pair recall).** Cost model: keep 1, dismiss 1, bulk keep 1, field by hand 3, pair by hand 3, retry 1, pair keep 1. Real numbers only from the owner corpus; designer sign-off before any stage removal. Built in PR #29. Synthetic harness result (seed 1, 60 items, **synthetic**, 2026-12-16): 44.8% fewer clicks all-on vs all-off; this checks the harness only. Known limits: the null-state filter is not measurable on a real corpus; typo recovery matches single-word vocabulary only. *Real result: none yet.*
- **Publish-a-person:** spec written (`docs/publish-a-person-spec.md`), not built. Designer answers to its three questions held pending owner relay timing.
- **Local model evaluation:** queued after the A/B; same clicks harness; proposals under the existing span and private-field gates. Not started.
- **Host allowlist (security).** The box answers 421 to any Host that is not an address, localhost, its own name, this computer's name, or its public address. Regression test names DNS rebinding. Shipped 0.1.4.
- **Five review findings, shipped 0.1.5:** old-folder delete needs the owner passcode; a face scan ends when the desk locks; the move health check uses https with the box CA and name when phone access is on; `MW_SYNPHORUS_OFF` checked strictly once and ignored mid-run; corpus file ends 0600. Verification scope: harness and CI; the https move check was **not** run on a real second device.
- **Failed move rolls back correctly, shipped 0.1.6:** the new place is closed before the original listens again. Verification: one-port harness test and CI; not a real failed move.
- **Flaky leak check fixed (test only, PR #34):** long hex runs (hashes) are scrubbed before matching secrets.
- **Workflow adopted** (`docs/team-workflow.md`). 0.1.6 is the version the owner installs next for the Samuel face acceptance (real hardware, real plates; counts go to the designer for cutoff tuning).
- **Engineer lapse, recorded:** PR #34 was merged while its macOS smoke job was `cancelled`; I treated "completed" as done. The job was re-run afterward and passed; the change was test-only. Rule now written down: green means every check `success`.

## 2026-12-16 (later)

- **MW-DEFECT-001 (designer report; 0.1.6, owner laptop, 35 WebP plates, scan sat at 0 with no error).** Engineer finding, from the code: progress was published only after the first photograph finished; the face reader had no time limit; and nothing stopped a scan whose every photograph failed. Reproduction: **not reproduced as a hang** here (harness, Linux): a 40-megapixel WebP reads in about 1.5 s. So the cause on the owner laptop is **unconfirmed**; what is confirmed is that the scan could not show it. Fix, shipped 0.1.7: the total is shown at once; each photograph has a two-minute limit (the reader is killed); three unreadable photographs in a row stop the scan with the reader's own last message in plain words; a finished scan that skipped some says so; the desk says "still on photograph N" after 30 s of nothing; the reader waits for its answer to be written before exiting. Regression tests name the failure (a reader that never answers; a reader that fails with a message). **Untested:** a real Windows laptop with the owner's plates; the owner's run will show the reader's real message if it still fails.
