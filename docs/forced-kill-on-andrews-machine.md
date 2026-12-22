# Running the forced kill on Andrew's machine (Gate 1, criterion 7)

Andrew's definition: "forced kill x5". Held reading: 5 kills for each risky operation.

Shuck ruled on 2026-12-21:
- It runs on a disposable fresh test-folder copy only, never Andrew's live archive.
- Build supplies the steps first, and Andrew runs it or approves it.
- No run is authorized by these steps alone.

**What it does.** For each of six risky operations, the script builds a brand-new museum of made-up records and test photographs. It runs the operation once, uninterrupted, to time it. Then, five more times, it starts again on a fresh copy and kills the box hard (SIGKILL) at 1/6, 2/6 … 5/6 of that time. For restore, it kills the `mw` process instead.

After each kill, it checks what was left: any broken JSON, git's own check, and whether the Desk opens. Then it starts the box again, uses the owner's way back (sign in, then Discard on the Sync desk), and checks again.

The six operations:
- intake (40 photographs);
- show 40 items as public;
- make 40 items private again;
- merge a duplicate pair (300 records);
- move held files out of `public/`;
- `mw restore` of a sealed backup into an empty folder.

**What it touches.** Only folders it makes for itself inside the container's own temporary space. When the container ends, they are gone. It never opens, reads or writes a real museum, and no folder of Andrew's is passed into it except the code (read-only) and an empty output folder.

The report's labels read: data SYNTHETIC, CPU REAL (your machine).

## Steps

1. Docker and the code: use the same setup as the soak, steps 1 and 3 of `docs/soak-on-andrews-machine.md`. Then, in the `Museumwright` folder:
   ```
   git pull
   mkdir fk-out
   ```
2. Run it. It takes a few minutes. One line (in Windows PowerShell, use `${PWD}` in place of `$PWD`):
   ```
   docker run --rm --cpus=4 --memory=8g --memory-swap=8g -v "$PWD":/src:ro -v "$PWD/fk-out":/out node:22 bash -c "mkdir -p /mw && tar -C /src --exclude=./node_modules -cf - . | tar -C /mw -xf - && cd /mw && npm ci --no-audit --no-fund && node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/stress/forced-kill.ts --out /out/forced-kill.json 2>&1 | tee /out/forced-kill.log"
   ```
   - **If `npm ci` fails inside Docker** (a network or proxy problem): run `npm ci` once on the machine itself, in the `Museumwright` folder, then use this line instead:
     ```
     docker run --rm --cpus=4 --memory=8g --memory-swap=8g -v "$PWD":/src:ro -v "$PWD/node_modules":/mw/node_modules:ro -v "$PWD/fk-out":/out node:22 bash -c "tar -C /src --exclude=./node_modules -cf - . | tar -C /mw -xf - && cd /mw && node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/stress/forced-kill.ts --out /out/forced-kill.json 2>&1 | tee /out/forced-kill.log"
     ```
   - The default is 5 kills per operation. For the denser sweep run earlier (15 per operation), add `--kills 15` after `forced-kill.ts`.
3. Send back the two files in `fk-out/`: `forced-kill.json` and `forced-kill.log`. They hold only measurements of the synthetic run: no names, no photographs, nothing from a real museum.

Build tried the second line on 2026-12-21 in a cloud container, with a short run (1 kill, merge only, SYNTHETIC data). It ran and wrote both files. The first line was not tried there, because that container's `npm ci` inside Docker can't reach the network.

## What happens next

Build writes the result up with its labels, beside the cloud runs in `docs/forced-kill-2026-12-21.md`. Shuck sets the S-levels, and the independent retest compares.
