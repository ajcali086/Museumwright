# Running the collector archive from a laptop: client runbook

For the owner. Plain steps, in order. You run one program, **Museumwright**,
on a laptop. It keeps the collection on that laptop; your Android phone can
pair with it, photograph into it, and sign in with your fingerprint. Nothing
here goes to the internet unless you choose to push to GitHub.

You do not need Node, npm or a terminal. (The terminal way is Appendix A.)

**What has and hasn't been tested.** The program, its first-run setup, pairing,
passkeys, sealed photographs and OCR, backup and restore, and rotation are
covered by automated tests, including a test that starts the packaged program
itself. **A real Android phone, a real fingerprint sensor, phone-side `.local`
name lookup and a real Windows firewall prompt have not been tried yet.** This
runbook is also the first live test; Section 6 says what to do where it bites.

---

## 1. Get it, start it, set it up

### 1a. Download and open

Download the file for your computer from the project's Releases page (or the
build's artifacts):

| Computer | File |
|---|---|
| Windows (most laptops) / Windows on ARM | `Museumwright-<version>-win-x64.exe` / `-win-arm64.exe` |
| Mac (Apple chip / Intel) | `Museumwright-<version>-mac-arm64` / `-mac-x64` |
| Linux (Intel or AMD / ARM) | `Museumwright-<version>-linux-x64` / `-linux-arm64` |

`<version>` is the release's own number (for example 0.1.10): take the newest
release, and check that the file name and the number the program shows on its
Status screen agree. Each release also lists `SHA256SUMS.txt`; to check a
download on Windows, run `certutil -hashfile <file> SHA256` and compare it with
the line for that file.

Put it anywhere you like (Desktop is fine) and double-click it. The program
never writes into the folder it sits in; uninstalling is deleting the file
(your collection is kept, see 1d).

**Windows: the "unrecognized app" screen.** The program is not yet signed with a
paid publisher certificate (a decision for the owner), so Windows shows:

> **Windows protected your PC**
> Microsoft Defender SmartScreen prevented an unrecognized app from starting.
> Running this app might put your PC at risk.

Click **More info**, then **Run anyway**. Your antivirus may also scan it for a
few seconds the first time (it unpacks about 200 MB on first start). To be
sure it is the file that was published, compare its checksum with the
`.sha256` file next to it (`certutil -hashfile <file> SHA256`).

**Mac:** if it says it "can't be opened because it is from an unidentified
developer", right-click the file → **Open** → **Open**.

A black window opens and stays open. It says: *"This window is the Museumwright
server. Closing it stops the archive; your collection is saved. Use Status → Stop
server to stop cleanly."* Minimise it; don't close it. Your browser opens on the desk and, if one is installed, a
small app-style window shows the **Status** screen (running or not, the version,
whether a newer version exists, phone access, Back up now, and **Stop server**).
Opening Museumwright again while it runs just brings up the same desk; it never
starts a second copy.

### 1b. The setup wizard (first run only)

The desk opens on **Welcome to Museumwright** and walks you through, with no
files to edit:

1. **Welcome.** Shows exactly where your collection will live, and says in plain
   words what this computer has and lacks (see 1e). It warns if that folder is
   inside OneDrive, iCloud, Dropbox or similar, which would keep copies.
2. **Details.** Name the collection, the name phones will use for this computer (its own name with `.local`, e.g. `museum.local`; keep it, fingerprint sign-in is tied to it), your name (decisions are recorded under
   it), what you are keeping (**Items I own**, the collector pack, is chosen for
   you), and an **owner passcode**, typed twice. Make it long. It protects
   everything.
3. **Your recovery code.** Shown once. **Print this page** or write it on paper;
   the button to continue stays off until you tick that you wrote it down and
   type its last group back. It is the only other way in, and nobody can
   recover it for you.
4. **Phone access (optional).** Skip it. You can turn it on later from Status.

### 1c. Phone access, on and off

Phone access is **off every time Museumwright starts**: the archive answers on
this computer only. Turn it on from **Status → Phone access** (it asks for the
owner passcode, and says it opens the sign-in page to everyone on your Wi-Fi, so
use a network you trust, such as home). Turning it on restarts the server on
your network with a secure address (`https://<name>.local:8787`).

**Windows Firewall will ask once.** The prompt reads:

> **Windows Defender Firewall has blocked some features of this app**
> Allow Museumwright box (museumwright-box.exe) to communicate on these networks:
> ☑ Private networks, such as my home or work network
> ☐ Public networks, such as those in airports and coffee shops (not recommended)

Leave **Private networks** ticked and **Public networks** unticked, then **Allow
access**. If you pick Cancel, phones cannot reach the archive; turn phone access
off and on again to see the prompt again.

Turning phone access **off** puts the server back on this computer only, closes
any open pairing window and signs every phone out until you turn it on again.
Then continue at Section 2 (the name), Section 3 (certificate) and Section 4
(pairing).

### 1d. Where things live

| What | Where |
|---|---|
| Your collection (back this folder up) | `Documents\Museumwright Collection` (`Collection` = the museum, `Backups` = sealed backups) |
| The program's own settings, log, secure-connection files | Windows `%LOCALAPPDATA%\Museumwright`; Mac `~/Library/Application Support/Museumwright`; Linux `~/.local/share/museumwright` |
| The log | `logs/museumwright.log` in that folder: what the program did, never collection text, photograph words, values or passcodes |

Status shows both paths. **Uninstalling never touches your collection.** To
remove the unpacked program files as well, run the program from a terminal with
`--uninstall` (it prints your collection's location and that it was left alone;
add `--yes` to delete the unpacked cache). Then delete the file.

**Moving the collection folder** (e.g. to another drive): stop the server, move
the whole folder, then start Museumwright from a shortcut whose Target ends with
`--data "<the new folder>"`; it remembers the new place. If your Documents
folder is inside OneDrive, consider moving the collection out of it.

### 1e. What this computer has, in plain words

- **The text reader is built in.** The program carries its own copy of
  tesseract (the same open-source engine, built to run inside the program, with
  the English data), so photographs get their words read with nothing to install.
  The words are sealed with the photograph the moment they are read. It reads
  English; each photograph takes about a second. (If a computer somehow can't run
  it, Status and the wizard say so in plain words.)
- **Suggested fields work without any model.** The program matches the words
  on a photograph against its built-in vocabulary (graders, grades, years, card
  numbers, common sets) and your collection's own library, and suggests fields
  (the chips) that quote the exact words. Nothing is kept until you tap ✓, and
  private fields (cert number, location, price) are never suggested. Words it
  has never seen come up as "New word?". Each ✓ and ✕ teaches it, so the next
  similar photograph is suggested faster and ranked higher.
- **A suggestion model is optional (a separate choice).** Without one,
  everything above still works. A model adds what the library doesn't know yet
  (for example a player's name it hasn't met). The wizard and Status say which
  state you are in.
- **git.** Windows: included in the program. Mac/Linux: uses the git already on
  the computer, and says so if there is none (changes then aren't kept in
  history).

### 1g. Moving your collection out of OneDrive (or Dropbox, Google Drive, iCloud)

If Status says your collection folder is inside a synced folder, it shows a **Move my collection out of OneDrive** button. Syncing can copy half-written files and put your private register in the cloud, so move it once:

1. Press the button. A folder such as `C:\Museumwright Collection` is suggested; you can type another, as long as it is not synced.
2. Press **Check this folder**. It says in plain words if the place won't do (not empty, not writable, synced, inside the current folder).
3. Type your owner passcode and press **Move it now**. Leave the page open. Museumwright copies everything, checks every file, runs the museum's own check, opens the private register in the copy, then restarts from the new place. Sign in again afterwards.
4. Your old folder is left exactly as it was. When you have looked through your collection, Status offers **Delete the old folder**. It appears only once Museumwright has started from the new place.

If any step fails, nothing changes: the old folder and the app's setting stay as they were, and the message says why. The button is not offered when the folder was chosen with `--data` or `MW_DATA_DIR`. `/admin` on the box simply opens the Desk; the Desk is the admin.

### 1h. People in photographs

The **People** tab (owner only, once the private register is on) groups faces that match each other and asks you who it is. It never names anyone itself, never looks anything up outside your collection, and nothing leaves this computer.

1. Press **Look at my photographs**. The face reader inside the program looks at each photograph once (a fraction of a second to a few seconds each).
2. For each group: "These N photographs show the same person. Who is it?" The face crops are shown only here. Type a name, or pick someone already named, and press **That's them**. Every face in the group is then that person, by your decision.
3. Later photographs that look like someone you named appear as "Is this Samuel?" You answer yes or no; nothing changes until you do. Your answers slowly adjust how strict the matching is (kept inside fixed limits; **Undo the last change** puts it back).
4. A wrong grouping (a Frank in with Samuel): press **Not them** under that face. It leaves the group, and is never grouped with those faces again. **Merge** joins two people who are one.
5. **Forget** removes a name; it asks whether to delete the face data kept for their photographs too. Retiring an item deletes its photographs' face data.

What is kept: a list of numbers per face and where in the photograph it is, sealed with your private register exactly like the photographs. It is never in the public site, `cite.json`, git, or the audit log (which records only that a grouping, naming or split happened), and it travels in the encrypted backup. Names given here stay private; nothing is published from this screen.

Limits: JPEG and PNG photographs only; accuracy on very old, small or turned faces is lower, so the matching is strict by default and misses before it merges wrongly.

### 1f. Everyday use

- **Sleep or closing the lid** pauses the server. Phones lose the page until
  the laptop wakes (and sometimes a few seconds after). While pairing or
  photographing, keep the laptop awake (open, or "prevent sleep when plugged
  in"). The desk locks itself after 15 minutes idle; that is normal.
- **Start at login** is a tick-box on Status. It is **off** unless you turn it on.
- **Updates.** The program asks GitHub once a day for the newest release number
  and tells you on Status. It sends nothing about your collection, never
  downloads or installs anything on its own, and can be turned off by starting it
  with `--no-update-check`. To update, download the new file and replace the old
  one; your collection is untouched.
- **If it won't start**, the window says why in plain words (port 8787 in use,
  the collection folder locked or read-only, disk full) and where the log is.
- **Stop.** Status → **Stop server** (asks to confirm), or Ctrl+C in the window,
  or close the window. Nothing is lost; everything is saved as you go.
- **Status window / tray.** There is no tray icon yet (it needs a native helper
  and is an owner decision); the Status screen and the black window are the
  controls.

---

## 2. The HTTPS name, and why that name

Use **one name, always: `museum.local`** (or whatever you set in step 2).

- Phones only allow the camera and fingerprint sign-in on a secure (`https`)
  address, and a passkey is bound to the *name* in the address. It will not work
  on a bare number like `192.168.1.20`.
- A `.local` name is answered by the laptop itself, so it keeps working when the
  numeric address changes.
- The name must be the laptop's real hostname (step 2). A made-up name the
  laptop doesn't answer to would simply not be found by the phone.
- **Do not change the name later.** Fingerprint sign-ins (passkeys) are tied to
  it. Changing it means pairing the phone again (Section 6).
- The box's own certificate authority is limited to this name and private
  home-network addresses, so even if its key leaked it could not vouch for any
  other website.

---

## 3. Install the certificate on Android

The laptop made its own small certificate authority. The phone must trust it
once so `https://museum.local:8787` counts as secure. This is on **Android**; menu
names vary a little by make.

1. On the laptop: desk → **Phones** → **Add a phone**. The panel shows
   *"1. Trust this computer, once"* and an address ending `/desk/ca.crt`.
2. On the phone, open **Chrome** and type that address
   (`https://museum.local:8787/desk/ca.crt`).
   - **Expected warning:** Chrome says *"Your connection is not private"* /
     `NET::ERR_CERT_AUTHORITY_INVALID`. That is correct: the phone doesn't trust
     the laptop yet. Tap **Advanced → Proceed to museum.local (unsafe)**. This is
     the only time you will do it.
   - A file named `museumwright-local-ca.crt` downloads. (If Chrome says it
     can't download over an insecure connection, use the numeric address from
     the desk panel just for this file.)
3. Open **Settings → Security & privacy → More security settings → Encryption &
   credentials → Install a certificate → CA certificate** (on some phones:
   Settings → Security → Install from storage / Install certificates).
   - **Expected warning:** *"Your data won't be private."* Tap **Install
     anyway**. It is expected: it says a certificate authority can vouch for
     websites. This one was made by your laptop, only vouches for the laptop's
     name and home addresses, and can be removed again.
   - Confirm with your screen lock, then choose `museumwright-local-ca.crt`
     from Downloads. You'll see *"CA certificate installed"*.
4. Back in Chrome, open `https://museum.local:8787/desk/`. **Good looks like:**
   the padlock, no warning, and the desk's sign-in page.
   - If a warning remains, close Chrome fully and reopen it.
   - **Not expected:** warnings for any other website. Stop and ask if you see
     that.

To remove it later: Settings → Security & privacy → More security settings →
Encryption & credentials → User credentials → *Museumwright local CA* → Remove.

---

## 4. Pair the phone with your fingerprint

Pairing needs the owner passcode at the laptop; the phone never sees it.

1. **Laptop:** sign in as owner → **Phones** → **Add a phone**. The desk shows a
   QR picture (and, the first time, one for the certificate), the address, a
   six-digit code (like `482-913`) and a countdown ("Closes in 5:00"). The code
   works **once** and closes after five minutes or three wrong tries.
2. **Phone, easiest:** point the camera at the second picture. The desk opens with
   the code already in; tap **Pair this phone** (one tap, nothing to type).
   **If the picture will not scan:** open the address shown, type the six digits,
   name the phone (e.g. "Angie's Pixel"), tap **Pair this phone**.
   The first time only, the certificate in Section 3 must be trusted on the phone.
3. **Phone:** Android asks for your **fingerprint** (or face / screen lock) to
   create a passkey. Do it. **Good looks like:** the phone shows *"<name> is
   paired. From now on this phone signs in with your fingerprint…"*.
   - If it says instead *"Paired. This connection wasn't secure enough to hand
     this phone the key…"*, you are not on the https name; redo Sections 2–3.
4. **Laptop:** the panel changes to *"<name> is paired. The code has been used
   and is closed"*, and the phone appears in the **Phones** list.
5. **Test it:** close the phone's browser, reopen
   `https://museum.local:8787/desk/`, tap **Sign in with fingerprint**, touch the
   sensor. **Good looks like:** you're in as owner, with the collection screen.
   Wrong finger → refused; the passcode always still works.

A phone session is the owner's but cannot pair other phones, set people's
passcodes, change the key or revoke; those need the passcode at the desk.

---

## 5. First collection upload, end to end

On the phone, signed in.

1. **Take a photo.** The collection screen opens on a big **Take a photo**
   button. Tap it, photograph a card or item (flat, evenly lit, label readable),
   accept. **Good looks like:** a new item appears at once, a private draft
   ("Saved as a private draft"), with its photograph. No form to fill in.
2. **Photograph the back.** The screen offers **Photograph the back**: tap and
   shoot, and it joins the *same* item. If it was a different item, tap **No,
   next item**. **Check:** the item shows 2 photographs, not 2 items.
3. **Chips.** Under the item, small proposed values appear (for a card:
   player, year, set, grader), each with the words it was read from. **Good
   looks like:** values that really are on the card. A wrong one is fixed by
   editing the field or dismissing the chip. Private things (price, value,
   certificate number, where it is kept) are **never** proposed as chips; you
   type those yourself under the item's **Private register**.
   - A value read in **two** places (front and back) gets *"agrees in 2
     places"*. **Keep the N that agree in 2 places** keeps only those. Anything
     else you keep one at a time. (The words are never claimed "verified"; they
     are machine-read.)
4. **Check privacy before showing.** Items start **Private**. Look at the
   public site (`https://museum.local:8787/`): the item must **not** be there.
5. **Show / hide.** On the item, set visibility to **Show on the site** (or
   **Show it, no values**). The desk first warns that once shown and pushed to
   GitHub, history keeps a copy of the photographs and public details: read it,
   then confirm. **Good looks like:** the item and its public fields (never
   price, value, certificate number, location, or the words read off the
   photograph) on the public page, with stripped copies of the photographs.
   **Show it, no values** also leaves out the grader, the grade, the condition
   note and whatever gives a price or a grade; the panel lists them first.
   Set it back to **Private**: it disappears from the site and the copies are
   deleted. (The original always stays, sealed.)
6. **Back it up now** (Section 7). The banner "on this computer only until
   encrypted backup is set up" stays until you do.

**What the sealed words mean for you.** Words read off a photograph are sealed
with the photograph the moment they're read, even while the desk is locked, and
only you (owner) and family sessions can read them. An operator
login sees the proposed values but never the words.

---

## 5b. The collection's own vocabulary (the keyword library)

Photographs are read in three steps, and the first two use no AI:

1. **Noise out.** Glare, scan specks and runs like `XXXX` or `BCDFGH` are dropped
   before anything is matched. Graders (PSA, BGS, SGC, CGC, CSG, BVG), grade
   words like `NM-MT`, years and card numbers always pass.
2. **Your library.** Each collection keeps its own list of terms in
   `src/data/lexicon.json`, on top of a small built-in list for the kind of
   collection (card sets, graders and grade words for collectors). Anything on
   a photograph that matches is proposed as a chip that cites its words, ranked
   by how often you've kept it and how clear the reading was.
3. **A model, if you connect one** (optional), adds what the library didn't know.

**It learns only from what you decide.** Keep a chip and that term gains weight.
Dismiss one and it stops being proposed. Retype a value (say a slip like `TOPS`
into `Topps`) and the slip becomes a spelling of your term, so next time it is
recognised and kept your way. Words it has never seen show on the item as
**New word?**: ✓ remembers it, ✕ never asks again (a refused word is stored
only as a scrambled hash).

**What it never does.** It never learns a private field (a certificate number,
a price, where something is kept): the desk refuses to edit those into the
library. The library file is not part of the public slice and nothing in it is
sent anywhere. Sharing is an explicit export of public-field terms only, with no
counts of your decisions. The library is capped (20,000 terms), unused terms fade,
and each lesson is its own commit, so it is versioned and undoable.

Turn it off with `MW_LIBRARY=off` (the model-only behaviour of earlier builds).

---

## 5c. What the machine does around the reading (no model needed)

All of this runs on this computer, in milliseconds, with no AI. Everything it does is a *suggestion* you keep or drop; none of it writes a value on its own.

- **Glued words are split.** A photograph read as `1986FLEER` or `PSA10` is read as `1986 FLEER` and `PSA 10` before suggestions are made. The suggestion still quotes the original glued word.
- **Misreadings are matched by shape.** `B0WMAN` (a zero for the letter O) is offered as "Bowman" when your collection knows Bowman. The suggestion says it is a possible misreading and quotes what the photograph actually says; when you keep it, your own spelling is written.
- **Fronts and backs are suggested.** When two photographs agree on the year, card number, set or player, the desk says "Looks like the same card as …". Nothing is paired until you pick **Pair as back of…**. If two photographs *disagree* (a different year, number or player), the desk stops with a CONFLICTED warning first; you can still pair them if you are sure.
- **A photograph that keeps failing is set aside.** After the same failure three times in a row (only glare came out, nothing came out, or what was suggested kept failing the check), the machine stops retrying, says so on that item, and leaves it for you to fill in by hand. **Let it try again** lifts that. Each stop is on the audit log by kind, never with any words from the photograph.
- **The ranking learns from you.** After about twenty decisions the desk moves its "ready to confirm", "worth a look" and "weak photograph" lines toward where *your* collection actually keeps and drops suggestions, inside limits set by the designer, a quarter of the way at a time. Each change is in the history and can be undone from the desk. It only changes the order and labels; it never loosens any rule about what may be written.

## 5e. Measuring the five stages (the A/B experiment)

For the designer. This measures what the machine's five deterministic stages
(plus the null-state filter) save in clicks, with the same readings and the
same keyword library in both runs. It never removes a stage; removing one needs
the designer's sign-off on a real corpus.

**Switches.** `--no-synphorus` turns every stage off for a command;
`--no-synphorus=seams,typos` turns off just those. Stages: `nullstate`,
`seams`, `typos`, `pairing`, `breaker`, `triage`. An unknown name is refused.

**Run it on the built-in synthetic corpus** (invented names; checks the
harness only, never an acceptance result):

    mw experiment synphorus --synthetic [--items 60] [--seed 1] [--out report.json]

**Run it on the owner's own corpus** (50-100 labelled uploads; these are the
only numbers that count):

    MW_PASSCODE=... mw experiment export-corpus <museum> --out ~/corpus.json
    mw experiment synphorus --corpus ~/corpus.json --library <museum>

The export refuses to write inside a git repository, writes the file readable
by you alone, and warns under 50 items. Keep the corpus out of every repository
and out of chat. The report holds counts only, never a word of the corpus.

**Cost model.** keep 1, dismiss 1, bulk keep 1, typing a field by hand 3,
pairing by hand 3, retry 1, pair keep 1. **Decision rule (fixed):** a stage
earns its place if turning it off costs at least 20% more clicks at equal
recall (no recall loss, and none in pairs). Each stage is shown removed from the
full set and alone, against all on and all off.

**Limits.** On a real corpus `nullstate` is not measurable (only the words after
the filter are stored). Typo recovery matches single-word vocabulary only.

## 5d. Pulling a page (a memorial site, an article)

- **Pictures are content.** Every photograph on the page, including an album or gallery section beside the text, comes in as a plate, with its caption where the page gave one (a caption under it, or a real description in its alt text, never a file name). Thumbnails linked to a full-size picture bring the full-size one.
- **Nothing is left out silently.** The report after a pull names each kind of piece it skipped (menus and footers, tiny icons, pictures that could not be downloaded) with how many and an example. A picture that fails to download is named; it does not stop the pull.
- **Pulling again is safe.** The report says "N new, M already here". Nothing doubles, and a name you dismissed stays dismissed.
- **Names without a model.** Names in the text (people, families, places, organisations) are suggested by their shape and checked against what the collection already has, each quoting its passage. A connected model, if you choose one, reads more of them.

## 6. Known limits, and what to do if each bites

| Limit | What you'll see | What to do |
|---|---|---|
| **Revoking a phone re-pairs the others.** Revoke changes the vault key so nothing the revoked phone kept opens anything. | After a revoke, another paired phone's fingerprint sign-in still works, but it can't open private details (and says to pair again). | On that phone: sign in with the passcode, then **Phones → Add a phone** to pair it again. Revoke a *lost* phone at once; the re-pairing is the price of the safety. |
| **"Something the museum keeps can't be read."** A private file is damaged, so nothing can be checked against it. | No push, shareable copy, note or hand-written page goes out. The desk still opens. | The message at the laptop names what is damaged. Restore the last good backup into a new folder (section 7) and copy that one file from its `private` folder into the museum's. If a phone was revoked or a passcode changed since that backup, the old file may not open here: keep both folders and ask for help. Don't delete the file to get past the message. |
| **Old-format backups don't restore.** A backup made by an early build (before key rotation / the current vault format) is not read by current restore. | `mw restore` refuses with a plain message and writes nothing. | Make a **fresh backup now**, with this build, and keep that. Test the restore once on a spare folder (Section 7). |
| **PRF fallback.** Some phones don't offer the passkey feature (PRF) that locks the phone's saved key to your fingerprint. | Pairing still succeeds; the phone keeps its key with a browser-held key instead. The box still refuses sign-in without the fingerprint. | Nothing to do. If you'd rather not keep a key on the phone, revoke it and use the passcode there. |
| **Passkeys are tied to the box's name.** | After a rename (or opening by a number) the fingerprint button fails or "isn't paired". | Go back to the original name, or revoke and pair the phone again under the new name (the certificate must also be re-trusted if the name is new to the CA; the desk says so on start). |
| **Git history still holds pre-seal OCR.** Words read off photographs by older builds were kept in the item records, and history keeps that text. | A note on **Register**: *"Words read from photographs… the git history still holds that older text."* | Nothing breaks. Don't push that repository to a public GitHub until you've decided whether to start its history fresh (a decision for you, since rewriting history is destructive). New items since sealing leave nothing in history. |
| **No vision model yet.** Only the built-in text reader; nothing looks at the picture to say what it is. | Chips (suggested fields) only appear once a suggestion model is connected and the words are readable; a plain photo with no words proposes nothing. | Type fields by hand, or retake a closer photo of the label. |
| **Name doesn't resolve** on the phone (page opens on the laptop, not the phone). | "Site can't be reached" for `museum.local`. | Same Wi-Fi? Not a guest network? Laptop awake? Try the numeric address once (no fingerprint on it) to prove the desk is up. If only the name fails, the phone isn't resolving `.local`: tell the designer; the fix is a router-side name (a fixed address and DNS name for the laptop), not a code change. |
| **The intake folder holds an uploaded photograph in the clear until ingest finishes.** | Nothing visible. | Don't power off mid-upload; the desk's state folder (the program's state folder (Section 1d)) is on this laptop only. |
| **Sleep or Wi-Fi switch** | The desk window shows errors or the phone loses the page. | Wake the laptop; if the address changed, stop and start the server again (Section 1). |

---

## 7. Stop, back up sealed, restore

**Stop the server.** Status → **Stop server**. Nothing is lost; everything is
saved as you go. Start it again by opening Museumwright.

**Back up (sealed).** Status → **Back up now** (it saves into `Documents\Museumwright Collection\Backups`), or Desk → **Register** → **Encrypted backup** → **Make a
backup**. It makes `collection-private.mwbackup`: every photograph, the words
read off them, and every private detail, sealed. It shows nothing without your
owner passcode or recovery code. **Good looks like:** the banner changes to
*"Last encrypted backup: <date>"*. Copy the file somewhere off the laptop (a
USB stick, another computer). Make a new one after each session of adding items.

**What the backup doesn't hold:** the public parts (records and slice) live in
git: `mw sync` pushes them to GitHub (only after you've read the history
warning above).

**Restore** (new laptop, or after a disaster):
1. Get the museum itself back: `git clone <your repo> my-collection` (or copy
   the folder). It has no `private/` folder; that is expected.
2. Restore the sealed files into it, giving the owner passcode (or the recovery
   code):
   ```
   MW_PASSCODE='your owner passcode' mw restore collection-private.mwbackup --into my-collection
   ```
   or `MW_RECOVERY='XXXX-XXXX-…'` for the recovery code. **Good looks like:**
   *"Restored N files into …/private. Open the desk there and sign in with the
   passcode."* A wrong passcode writes nothing, and says so.
3. Start Museumwright (Section 1) pointing at it (`--data`), and sign in. Phones must be paired again on a new
   laptop, and the new laptop makes its own certificate authority: install it on
   the phone again (Section 3).

**If you lose both the passcode and the recovery code,** the sealed material
cannot be opened by anyone, by design.

---

## Appendix A. The terminal way (for the designer, or if the program can't run)

This is the same software run from source. It needs Node 22.6 or newer, git and
(for reading words off photographs) `tesseract`. In the commands below the desk
uses port 8080, not 8787; replace 8787 with 8080 in the addresses above.

You need: Node 22.6 or newer, git, and (for reading words off photographs)
`tesseract`. Phone and laptop on the **same Wi-Fi network** (not a guest
network: guest networks usually stop devices seeing each other).

1. Install and check:
   ```
   npm install -g github:ajcali086/Museumwright-
   mw doctor
   ```
   `mw doctor` says in plain words what is missing. If it says there is no OCR
   engine, install tesseract (`brew install tesseract`, or
   `sudo apt install tesseract-ocr`). Without it photographs still go in, just
   with no words read off them.
2. Name the laptop. Pick a short name with no spaces, such as `museum`:
   - Mac: System Settings → General → Sharing → Local hostname → `museum`.
   - Windows: Settings → System → About → Rename this PC → `museum`, restart.
   - Linux: `sudo hostnamectl set-hostname museum` and make sure `avahi-daemon`
     is running (`sudo apt install avahi-daemon`).
   The laptop is now reachable on the home network as **`museum.local`**
   (Section 2 says why this name).
3. Make the museum (once), in a folder you will keep:
   ```
   mw new "My Collection"
   cd my-collection
   ```
   Open `src/model/museum.json` and add two lines inside the braces, so the
   museum uses the collector pack (each photograph becomes one private item)
   and reads words off photographs:
   ```
   "pack": "collector",
   "media_ocr": true,
   ```
   (There is no command for this yet; it is a one-time hand edit.)
4. Start the desk, secured, visible to the phone:
   ```
   mw desk --https --host 0.0.0.0 --name museum.local
   ```
   It prints `Setup code: XXXX-XXXX-XXXX-XXXX` the first time. Leave this window
   open: **the desk runs as long as this window does.** The desk is at
   `https://museum.local:8080/desk/`.
5. On the laptop, open `https://localhost:8080/desk/`. The laptop's browser
   doesn't trust the box's certificate authority either, so it shows the same
   "not private" warning once: **Advanced → Proceed** (it is your own laptop).
   Then type the setup code, choose an
   **owner passcode** (long; this is what protects everything), and enter your
   name. **Write down the recovery code shown once**, on paper. It is the only
   other way in and is never shown again.

**How the phone finds the laptop.** The phone asks the network for
`museum.local` and the laptop answers (this is called mDNS). No router setup is
needed if it works. The desk also prints the laptop's numeric address
(`https://192.168.x.x:8080`) as a fallback for *reaching* the page, but passkeys
refuse numbers; see Section 2.

**If the laptop's address changes** (new router, new Wi-Fi, a restart that
hands out a different number): nothing to do on the phone, because the phone
uses the name, not the number. Stop the desk (Ctrl+C) and start it again with
the same command; it re-issues its own certificate for the new address and
keeps its certificate authority, so **the phone does not need to trust anything
again**. If the *name* stops working (the page won't open on the phone but opens
on the laptop), see Section 6, "name doesn't resolve".

**Keep the laptop awake** while using the phone: lid open, or "prevent sleep
when plugged in". The desk locks itself after 15 minutes idle; that is normal.

## Field test: what would my photographs queue and match?

`mw field-test <photo-or-folder>... --museum <museum folder>` reads each photograph's words (the same reader the desk uses) and compares them, read-only, with a museum: documents and notes it already holds (a weighted word overlap, rare words counting more), objects' front/back facts (year, number, set, player), names it keeps and names it doesn't, and which of the photographs look like a front and back of one thing. It writes nothing to the museum and decides nothing: every match is a prompt to look.

- Worked example, no photographs of yours needed: `mw field-test --example --museum ../spirit-of-martinez`. It makes a few stand-in photographs from that museum's own public words (needs ImageMagick's `convert`) and says SYNTHETIC: it checks the plumbing, not how well your things will read. The museum may be hand-made (no `meta/sequences.json`): its words are read from titles, notes and document fields.
- Your own photographs stay on your computer. The terminal shows counts, levels and field names; add `--show` to also see the words read and the words each match shares (on that terminal only). `--out report.json` writes the counts, never a word.
- Label every number: REAL (your photographs, with the date and build) or SYNTHETIC. Front/back pairing and set/player matching need the collection's keyword library (collector pack); a museum without one only gets year and number.
- What would queue is the new names plus the field signals, one total; names the museum already keeps are counted as sightings and never queued. A year alone is no match: it adds nothing to a document's score, an object that agrees only on a year is left out (and counted), and a year on its own queues nothing.
- The match levels are provisional. To tune them, label a sample: a JSON file of photograph file name to the record it really is, or `null` (`{"merit.jpg": "merit", "portrait.jpg": null}`), then `mw field-test <folder> --museum <museum> --labels labels.json`. Levels are picked on part of the sample and judged on a hold-out it never saw (`--holdout 0.3`), with precision, recall and false queues. Then test them on photographs from a box not used in tuning: `--labels new-box.json --levels possible=0.1`. It proposes levels; nothing is ever filed by itself.
