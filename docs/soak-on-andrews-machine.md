# Running the soak on Andrew's machine (Gate 1, criterion 6)

Andrew ruled on 2026-12-21: "Run the soak on Andrew's machine, capped at 4 cores and 8 GB RAM with no GPU."

**What it is.** A Museumwright box runs for 4 hours while a script works it the owner's way, without pause:
- it takes photographs in, up to 600 items;
- it shows items, makes some private again, edits a field, and reads the Desk and the public museum;
- every cycle it asks for a kept-off item's file, which must be refused.

Every 10 minutes it records memory, open files, response times and errors, and every 30 minutes it runs the museum's check. At the end it checks the whole museum and its history.

**What it touches.** Nothing real: it makes its own museum from test photographs. The labels in its report will read: data SYNTHETIC, CPU REAL (your machine).

**How the cap works.** Docker holds the run to 4 CPUs and 8 GB, with no GPU passed in. That works the same way on macOS, Windows and Linux. The script refuses to start if it isn't under that cap.

## Steps

1. Install **Docker Desktop** (macOS or Windows) or Docker Engine (Linux), and start it.
   - On macOS and Windows, open Docker Desktop → Settings → Resources and give it at least 4 CPUs and 9 GB of memory. The run itself is capped at 4 CPUs and 8 GB; the extra 1 GB is Docker's own room.
2. Keep the computer awake for 4½ hours and plugged in.
   - macOS: run the step 4 command after `caffeinate -i`.
   - Windows: Settings → System → Power, set sleep to Never for now.
   - Close the lid only if the machine is set to stay awake with it closed.
3. In a terminal, get the code (you have access to the repository):
   ```
   git clone https://github.com/ajcali086/Museumwright.git
   cd Museumwright
   mkdir soak-out
   ```
4. Start the soak. It takes 4 hours plus a few minutes to install. One line (in Windows PowerShell, use `${PWD}` in place of `$PWD`):
   ```
   docker run --rm --cpus=4 --memory=8g --memory-swap=8g -v "$PWD":/src:ro -v "$PWD/soak-out":/out node:22 bash -c "cp -r /src /mw && cd /mw && rm -rf node_modules && npm ci --no-audit --no-fund && node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/stress/soak.ts --cap external --hours 4 --out /out/soak-4h.json 2>&1 | tee /out/soak-4h.log"
   ```
   - `--cpus=4 --memory=8g --memory-swap=8g` is the cap; swap is held at 8 GB too, so memory can't spill over.
   - No `--gpus` flag means no GPU.
   - The first log line reads `cap: external (cgroup v2): 4 CPUs, 8192 MB`. If it says anything else, stop it (Ctrl+C) and check step 1.
   - **If `npm ci` fails inside Docker** (a network or proxy problem): run `npm ci` once on the machine itself, in the `Museumwright` folder. Then use this line instead; it borrows those installed packages, which are all plain JavaScript or WebAssembly, so they work inside Docker too:
     ```
     docker run --rm --cpus=4 --memory=8g --memory-swap=8g -v "$PWD":/src:ro -v "$PWD/node_modules":/mw/node_modules:ro -v "$PWD/soak-out":/out node:22 bash -c "tar -C /src --exclude=./node_modules -cf - . | tar -C /mw -xf - && cd /mw && node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/stress/soak.ts --cap external --hours 4 --out /out/soak-4h.json 2>&1 | tee /out/soak-4h.log"
     ```
   - Build tried both lines on 2026-12-21 in a cloud container with a 2-minute run (SYNTHETIC data): the cap read back as 4 CPUs / 8192 MB, with 0 errors and 0 kept-off files served, and the final checks passed. In that container, `npm ci` inside Docker failed on its network, so the second line is the one that was proven there.
   - **Corrected 2026-12-21:** the second line first copied the code with `cp -r /src/. /mw/`. Docker 29 refuses that copy ("are the same file") because `node_modules` is mounted inside `/mw`. It now copies with `tar`, leaving `node_modules` out. Build re-tried the copy step in that form; it works.
5. When it ends, the last log line starts with `done:`. Send back the two files in `soak-out/`: `soak-4h.json` and `soak-4h.log`.
   - They hold only measurements of the synthetic run: no names, no photographs, nothing from a real museum.
   - If the machine slept or the run stopped early, send them anyway and say so. A partial run is reported as not done, not as a result.

## What happens next

Build writes the result up with its labels:
- data SYNTHETIC, CPU REAL (Andrew's machine, model and RAM as the report records them);
- the cap: 4 CPUs / 8 GB by Docker, no GPU.

It is judged against the pass thresholds. Until Shuck rules, these are Build's draft:
- no crash;
- no error;
- no kept-off file served;
- the check passes throughout and at the end;
- memory in the last hour grows by under 10%;
- p95 response time within 2× of the first hour.
