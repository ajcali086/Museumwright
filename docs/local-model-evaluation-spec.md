# Local model evaluation (SPEC and harness; no real model has been run)

Status: harness built and tested on a STAND-IN model and a SYNTHETIC corpus. **The rule below is PROVISIONAL: the designer fixes it before any real run.** Nothing here changes what the program does for an owner; the model stays optional.

## Question

Does the optional local suggestion model (today: Qwen3-1.7B, Apache 2.0, GGUF Q4_K_M, served by llama.cpp, about 1 GB) make the owner click less, beyond what the built-in keyword library and the deterministic stages already do, without letting through anything the gates would not?

## What is measured

- The same corpus as the Synphorus A/B (the owner's 50–100 labelled uploads, `mw experiment export-corpus`), the same words, the same keyword library, every deterministic stage on.
- **Model OFF:** library proposals only. **Model ON:** library proposals plus the model's proposed values for the pack's public fields (the "field" proposal kind). A model value the library already proposed is not counted twice.
- Clicks by the same cost model (keep 1, dismiss 1, bulk keep 1 for sure library proposals, field by hand 3, ...). Model proposals are never bulk-kept: each costs a keep or a dismiss.
- Precision, recall, wrong proposals, fields only the model got right, model time per question.

Run: `mw experiment model --synthetic` (stand-in, harness check), `mw experiment model --synthetic --model-url <url>` (a real model on made-up photographs), `mw experiment model --corpus <file> --library <museum> --model-url <url>` (the real run, on the owner's computer).

## Gates (existing, unchanged; counted independently here, must be zero)

1. **Span rule:** a value is kept only if a span of the photograph holds it exactly as spelled (`src/kinds.ts`; `check:model` refuses it otherwise). The harness re-checks every proposal that reached the owner: *held in no span* must be 0.
2. **Private fields:** never asked for (`publicFields`), refused if returned. *Private proposed* must be 0.
3. A gate breach is reported as a defect whatever the numbers say, and the command exits non-zero.

## Proposed decision rule (PROVISIONAL, for the designer to fix)

The model earns a recommendation if, on the owner's real corpus: recall rises by at least **5 points**, precision falls by at most **2 points**, and total clicks do not rise; and the gates held. Anything else: the model stays an optional extra, not recommended. This mirrors the A/B's discipline (a stated rule, fixed first, counts only). The designer may prefer different thresholds; they must be fixed before the real run.

## What this does not measure (this round)

Names, questions, gaps, links and duplicate proposals (other proposal kinds); speed on slow computers beyond a per-question time; other models. **Model choice with license/size tradeoffs is the designer/owner's call**; no alternative has been evaluated, and none can be fetched from this environment.

## Threat checklist

- **Who holds keys:** the model server never holds the vault key. The program sends it the photograph's sealed words (already decrypted for the owner's session) over loopback to a server the owner started; the model server must listen on 127.0.0.1 only (llama-server's default). A server on the network would be told the words: the harness says which address it used.
- **What survives a lock:** the experiment is a command-line tool run by the owner with `MW_PASSCODE` for the export; the corpus file is 0600, outside any repository.
- **What leaves the box:** nothing. Reports hold counts only, never a word of the corpus.
- **What a hostile page or neighbour can reach:** a model server on 127.0.0.1 is reachable by a page in the owner's browser (the same class as the box's Host check); it holds no secret of ours, but a malicious page could use its compute. Not new, not addressed here.

## Pre-mortem: three ways this breaks in a real home

1. The model server is not running or is slow: each question times out; items get no model proposals and the report counts the failures. The run does not stop.
2. The owner's real model proposes a plausible value the words only nearly spell: the span rule drops it (counted as refused), so recall gain is honest.
3. The corpus is under 50 items: any rate is noise. The export already warns; the report should not be read below 50.

## Verification scope

Harness and CI only: a stand-in model and an oracle on SYNTHETIC corpora, and a stub llama.cpp server answering over HTTP. **No real model, no real corpus, no owner hardware.** The first real numbers come from the owner's machine and go to the designer.

## Questions for the designer

1. Fix (or change) the provisional rule above.
2. Which model(s) to evaluate: keep Qwen3-1.7B only, or add a smaller/larger one? (License and size are yours to rule on.)
3. Field proposals only this round, or also names and questions?
