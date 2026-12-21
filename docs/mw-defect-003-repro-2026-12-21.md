# MW-DEFECT-003 synthetic reproduction, 2026-12-21

Andrew's report, word for word: "on a live backup/restore, there was no indication." The detail he was asked for (which phase, which indication was missing, whether it finished, the version and surface, whether "live" means live Spirit of Martinez) has not arrived. Nothing here assumes it.

**SYNTHETIC data, REAL cloud CPU** (Linux container, Node 22, Chromium driven by Playwright). The private files are random bytes standing in for sealed photographs. Live Spirit of Martinez was not touched, and **no fix was made**.

Main at 00d85a3. The box was started with the packaged app's hooks, so that both backup buttons are on the page. The script is kept outside the repo; it was run at 30, 300, 400 and 500 MB of private files.

## What the owner sees

### Register, "Download a sealed backup"
| Private files | Seen, in order | Time |
|---|---|---|
| 30 MB | button "Sealing…" (greyed) → green notice at the top "Backup downloaded. Keep a copy off this computer, and the anchor below." → banner "Last sealed backup: <date>." and the browser's own download | 0.5 s |
| 300 MB | the same | 3.5 s |
| **400 MB** | button "Sealing…" → **red notice: "Cannot create a string longer than 0x1fffffe8 characters"**; no file | 1.6 s |
| **500 MB** | the same failure (confirmed by a direct call; the browser run waited for a download that never came) | — |

### This computer (Status), "Sealed backup now" (the packaged program only)
| Private files | Seen, in order | Time |
|---|---|---|
| 30 MB / 300 MB | button "Sealing…" → green notice "Backup saved: <path>" and the path under the button | 0.3 s / 3.2 s |
| **400 MB** | button "Sealing…" → **the same red notice, the same words**; no file | 1.6 s |

### `mw restore <file> --into <museum>` (terminal only; there is no Desk or app screen)
| Backup | Printed | Time |
|---|---|---|
| 30 MB | nothing until the end, then one line: "Restored 4 files into <museum>/private. Open the desk there and sign in with the passcode." | 0.4 s |
| 300 MB | the same single line ("Restored 31 files …") | 2.4 s |
| into a museum that already has a vault | "There is already a vault here; restore into an empty folder. Nothing was written." (exit 1) | — |

There is no progress line while it works. "Files" counts the audit log as well as the media.

## Findings (Build's drafts; ratings are Shuck's)

1. **A backup fails once a collection's private files pass about 380 MB.** A direct call to `makeBackup` succeeded at 100, 200 and 300 MB (0.9 s, 2.0 s, 3.0 s) and failed at 400 and 500 MB. The cause is in `src/vault.ts`: the whole backup is built in memory and the sealed body goes through `JSON.stringify` as one string, which passes the engine's limit of 0x1fffffe8 characters (about 512 MiB). The restore reads the file the same way (`JSON.parse` of the whole body), so a file over that size could not be restored either. Both buttons fail the same way: nothing is written, and an earlier backup is untouched.
   - Draft S2. It becomes S1 if the owner believes they have a backup. The owner does get a red notice, so it is not silent; but its words are an engine error that says neither "backup failed" nor "too large", and the banner keeps the date of the last successful backup.
   - A collection of photographs passes 380 MB quickly. The private files of live Spirit of Martinez were not measured.
2. **No progress, anywhere.** On both buttons the only sign of work is the button's own label ("Sealing…"). `mw restore` prints nothing until it ends. A long operation therefore looks like nothing is happening, which may be what "no indication" means.
3. **The whole box stops while a backup is sealed.** Requests to the box were held for up to 3.0 s at 300 MB (1.4 s at 400 MB before the failure). Phones and other tabs wait.
4. **The "Download" button reports success when the download is handed to the browser.** That is after the file is fully in memory, so it is not a false success here; a browser that blocks downloads would still show the green notice. This was not tested.

## Not covered

- Andrew's actual case: which button or command he used, his version, his collection's size, and what he saw. The five questions are still open.
- Windows and macOS, and the packaged program's own window (it was emulated with the app's hooks).
- Restoring a file over 380 MB (one can't be made today).
- No fix starts without Andrew's detail and the word.
