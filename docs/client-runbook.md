# Running the collector archive from a laptop: client runbook

For the owner. Plain steps, in order. The laptop hosts the archive on your home
Wi-Fi; your Android phone pairs with it, photographs into it, and signs in with
your fingerprint. Nothing here goes to the internet unless you choose to push to
GitHub.

**What has and hasn't been tested.** Everything below on the laptop side is
covered by automated tests (pairing, passkeys, sealed photographs and OCR,
backup and restore, rotation). **A real Android phone, a real fingerprint
sensor and phone-side `.local` name lookup have not been tried yet.** This
runbook is also the first live test; Section 6 says what to do where it bites.

---

## 1. Install and start (laptop on home Wi-Fi)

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
once so `https://museum.local:8080` counts as secure. This is on **Android**; menu
names vary a little by make.

1. On the laptop: desk → **Phones** → **Add a phone**. The panel shows
   *"1. Trust this computer, once"* and an address ending `/desk/ca.crt`.
2. On the phone, open **Chrome** and type that address
   (`https://museum.local:8080/desk/ca.crt`).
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
4. Back in Chrome, open `https://museum.local:8080/desk/`. **Good looks like:**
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
   code (like `K7QD-4MXA`), the address to open on the phone, and a countdown
   ("Closes in 5:00"). The code works **once** and closes after five minutes or
   three wrong tries.
2. **Phone:** open `https://museum.local:8080/desk/` (or tap the address shown).
   You see **"Pair this phone"**: *Pairing code* and *What to call this phone*.
   Type the code, name it (e.g. "Angie's Pixel"), tap **Pair this phone**.
3. **Phone:** Android asks for your **fingerprint** (or face / screen lock) to
   create a passkey. Do it. **Good looks like:** the phone shows *"<name> is
   paired. From now on this phone signs in with your fingerprint…"*.
   - If it says instead *"Paired. This connection wasn't secure enough to hand
     this phone the key…"*, you are not on the https name; redo Sections 2–3.
4. **Laptop:** the panel changes to *"<name> is paired. The code has been used
   and is closed"*, and the phone appears in the **Phones** list.
5. **Test it:** close the phone's browser, reopen
   `https://museum.local:8080/desk/`, tap **Sign in with fingerprint**, touch the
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
   public site (`https://museum.local:8080/`): the item must **not** be there.
5. **Show / hide.** On the item, set visibility to **Show on the site** (or
   **Show, no values**). The desk first warns that once shown and pushed to
   GitHub, history keeps a copy of the photographs and public details: read it,
   then confirm. **Good looks like:** the item and its public fields (never
   price, value, certificate number, location, or the words read off the
   photograph) on the public page, with stripped copies of the photographs.
   Set it back to **Private**: it disappears from the site and the copies are
   deleted. (The original always stays, sealed.)
6. **Back it up now** (Section 7). The banner "on this computer only until
   encrypted backup is set up" stays until you do.

**What the sealed words mean for you.** Words read off a photograph are sealed
with the photograph the moment they're read, even while the desk is locked, and
only you (owner) and family sessions can read them. An operator or appraiser
login sees the proposed values but never the words.

---

## 6. Known limits, and what to do if each bites

| Limit | What you'll see | What to do |
|---|---|---|
| **Revoking a phone re-pairs the others.** Revoke changes the vault key so nothing the revoked phone kept opens anything. | After a revoke, another paired phone's fingerprint sign-in still works, but it can't open private details (and says to pair again). | On that phone: sign in with the passcode, then **Phones → Add a phone** to pair it again. Revoke a *lost* phone at once; the re-pairing is the price of the safety. |
| **Old-format backups don't restore.** A backup made by an early build (before key rotation / the current vault format) is not read by current restore. | `mw restore` refuses with a plain message and writes nothing. | Make a **fresh backup now**, with this build, and keep that. Test the restore once on a spare folder (Section 7). |
| **PRF fallback.** Some phones don't offer the passkey feature (PRF) that locks the phone's saved key to your fingerprint. | Pairing still succeeds; the phone keeps its key with a browser-held key instead. The box still refuses sign-in without the fingerprint. | Nothing to do. If you'd rather not keep a key on the phone, revoke it and use the passcode there. |
| **Passkeys are tied to the box's name.** | After a rename (or opening by a number) the fingerprint button fails or "isn't paired". | Go back to the original name, or revoke and pair the phone again under the new name (the certificate must also be re-trusted if the name is new to the CA; the desk says so on start). |
| **Git history still holds pre-seal OCR.** Words read off photographs by older builds were kept in the item records, and history keeps that text. | A note on **Register**: *"Words read from photographs… the git history still holds that older text."* | Nothing breaks. Don't push that repository to a public GitHub until you've decided whether to start its history fresh (a decision for you, since rewriting history is destructive). New items since sealing leave nothing in history. |
| **No vision model yet.** Only text OCR; nothing looks at the picture to say what it is. | Chips only appear when the words are readable; a plain photo with no words proposes nothing. | Type fields by hand, or retake a closer photo of the label. |
| **Name doesn't resolve** on the phone (page opens on the laptop, not the phone). | "Site can't be reached" for `museum.local`. | Same Wi-Fi? Not a guest network? Laptop awake? Try the numeric address once (no fingerprint on it) to prove the desk is up. If only the name fails, the phone isn't resolving `.local`: tell the designer; the fix is a router-side name (a fixed address and DNS name for the laptop), not a code change. |
| **The intake folder holds an uploaded photograph in the clear until ingest finishes.** | Nothing visible. | Don't power off mid-upload; the desk's state folder (`~/.local/state/museumwright/…`) is on this laptop only. |
| **Sleep or Wi-Fi switch** | The desk window shows errors or the phone loses the page. | Wake the laptop; if the address changed, restart the desk (Section 1). |

---

## 7. Stop, back up sealed, restore

**Stop the desk.** In the window running it press **Ctrl+C**. Nothing is lost;
everything is saved as you go. Restart with the same command from Section 1.

**Back up (sealed).** Desk → **Register** → **Encrypted backup** → **Make a
backup**. It downloads `collection-private.mwbackup`: every photograph, the words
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
3. Start the desk (Section 1) and sign in. Phones must be paired again on a new
   laptop, and the new laptop makes its own certificate authority: install it on
   the phone again (Section 3).

**If you lose both the passcode and the recovery code,** the sealed material
cannot be opened by anyone, by design.
