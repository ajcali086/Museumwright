# Collector archive: spec v2

15 Dec 2026. Revises the 14 Dec spec ("Collector archive: easy GUI, upload,
track, site builds itself") against what the core actually does. Read the
sections marked **Changed** first; the rest keeps the original's intent.

## The product in one sentence
A person's photographs of their collection become an archive: the software
proposes what each item is, citing words it read; the person confirms with
taps; the record and the public site build from what was confirmed. Nothing
reaches the site that the owner did not keep, and nothing private is ever
on the site's path.

## Who first, and who runs it
Baseball cards and memorabilia first; then coins, stamps, watches, wine.
Firearms are out of scope until serial numbers have their own rule (below).

**Changed: phase 1 is operator-run.** Collectors do not run boxes. The
operator runs intake and the desk; the owner receives a static site, an
insurance PDF, and the folder. Phase 2: the owner's own box, paired by QR.
No hosted multi-tenant service: it would contradict the offline test and
make the operator the custodian of every collection.

## The four things the core needs first
1. **Visibility** (Changed). Every record, and every field of a record, has
   a visibility: `private`, `public`, or `public-no-value`. The public slice
   is a projection that allow-lists fields; it is no longer "everything in
   these folders". New records are `private`.
2. **Private storage** (Changed). Values, purchase prices, locations, the
   value log, the estate note, and the original photographs live in
   `private/`, which is outside `public/`, never read by the public slice,
   and never in the sync unless encrypted. A plaintext value must never be
   committed: git history is permanent.
3. **Honesty for photographs** (Changed). The core accepts a proposal only
   if it cites words, verbatim. Photos get words by OCR: the card's printed
   name, the back's stats, the slab label, the certificate number are stored
   as machine-read spans on the record (marked `machine-read`). A proposal
   with no span to cite shows no chip. A vision model, if added later, makes
   a separate, weaker class of suggestion that cannot be bulk-kept.
4. **Pack-declared fields** (Changed). Record kinds are hard-coded. A pack
   (`structure/packs/collector.json`) declares its record kinds, typed
   fields, which fields are private, and its registers, and the check reads
   the declaration. Without this every pack is a fork.

## Collector pack
Kinds: item, set, person, certificate, transaction, location. Registers:
provenance chain, condition log, value log (private), want list, Both Stand
for authenticity. Desk labels in collector words. An item is an `object`
record with typed fields; front and back are two image records under it
(`found_in`, `position`), not a duplicate proposal.

## Upload-first desk (collector mode)
- First screen: one target, "Add to your collection". Drag, folder, or the
  phone's file picker with the camera option (live camera needs HTTPS and
  will not work over a plain LAN page).
- Each photo is a draft item at once; ID claimed by input hash. No form
  before saving. Ever.
- Proposals appear as chips citing the words they came from. Tap keeps,
  edits, or dismisses.
- **Changed: bulk keep means mechanically verified.** "Keep all N" applies
  only to proposals whose value appears verbatim in two independent spans
  (front and back, or slab label and card). The core has no model
  confidence and should not gain one. Everything else is one at a time.
- Pairing: two photos, one tap, "same card" (sets `found_in`/`position`).

## Tracking views (owner only)
Collection grid; item page (provenance, condition, certificates, comps the
owner typed, transactions, never-sell flag, estate note); locations view;
insurance export; estate view in plain words.

**Insurance export:** print-styled HTML rendered to PDF; photos, IDs,
owner-reported values labelled "owner-reported, not an appraisal"; dated;
fingerprinted over the records it lists.

## The site builds itself
- The public slice rebuilds on every keep.
- Per item: private, public, public-without-value. Default private until
  the first publish.
- **Changed: publishing is gated.** A preview shows exactly what becomes
  public (files, fields, text) and needs a typed confirmation. The owner is
  told plainly that unpublishing cannot recall copies already taken by
  search engines, caches or archives.
- **Changed: public images are derivatives** with EXIF (including GPS) and
  other metadata stripped. Originals stay in `private/`.
- Serial numbers are private by default; publishing one is a separate,
  explicit choice per item.
- **Changed: the build also writes `archive.html`**, one self-contained
  file with the data inlined, so a person given only the folder can open
  the archive offline. (The viewer fetches its data; browsers block that
  from a file.)

## Sensitive-data layer (before any paid pilot)
- Private register encrypted at rest. A random data key is wrapped twice:
  by a key derived from the owner's passcode, and by a recovery code
  printed once at setup. Changing the passcode re-wraps; it does not
  re-encrypt. Lose both and the data is gone, and setup says so.
- Tiers: owner; family viewer (a second, read-only passcode); public.
  Audit log of opens, append-only.
- **Changed: pairing, not an open LAN.** The box binds 127.0.0.1. For a
  phone, the desk opens a pairing window (QR with a one-time token) during
  which it listens on the LAN, then closes. TLS or a tunnel is a later,
  explicit choice. Closes baseline finding B1 for this pack.
- Single-repo fine-grained token guidance in setup (finding B3).

## MVP cut
Visibility and private storage; EXIF stripping; pack-declared fields; OCR
spans and the field proposal kind; upload, chips, keep/dismiss, pairing;
grid and item page; public site with highlights and sets; `archive.html`;
insurance PDF. No marketplace, no price scraping, no accounts beyond box
passcodes.

## Acceptance tests
Kept from the original:
- 100 photos: 100 drafts, zero duplicates on re-upload.
- No unkept proposal in the public slice or `cite.json`.
- Insurance PDF counts and totals match kept records.
- A second person, given only the folder, opens the archive offline.

Changed or added:
- **Structural, not grep:** every private field is typed; the slice builder
  allow-lists fields; `check:model` fails if any private field name, or any
  private-storage path, appears in the slice. A grep for value bytes is a
  supplement only.
- Every public image has its metadata removed; none keeps GPS.
- Private photographs are absent from `public/` and from the built output.
- A sync never pushes a private value in plaintext, including earlier in
  history.
- The passcode and the recovery code each open the register; changing the
  passcode keeps the data readable.
- Bulk keep never keeps a proposal that fails the two-span rule.
- Editing a value changes the PDF's totals and its fingerprint.
- Publishing without the typed confirmation publishes nothing.

## Build order
0. **Pilot** one real collection with today's tools, operator-run, to see
   whether anyone pays before the upload screen exists.
1. Core: visibility, private storage, metadata stripping, pack-declared
   fields. **Done** (visibility; `media_policy: strip` with originals in
   `private/originals`; packs, with private fields held out of the repository
   and the slice). Still to come in step 4: the encrypted private register
   that reads and writes `private/fields`.
2. OCR spans and the field proposal kind. **Done** (`media_ocr: true` reads
   words off each photograph with tesseract or `MW_OCR_CMD` into a
   machine-read span; the model proposes only public pack fields, each value
   verbatim in a span, citing every span that holds it; "keep what the machine
   can vouch for" keeps only values in two or more spans with no rival).
3. Upload screen and chips. **Thin slice done**: one item record per object
   (photographs attach to it), private by default with its files in
   `private/media`; the desk's "My collection" screen (drop, folder, camera,
   chips with keep, edit and dismiss, pairing, per-item visibility); a check
   that a private record's photographs are never in `public/`. Not yet:
   tracking views, the private register, phones over HTTPS.
4. Private register, encryption, tiers, pairing. **Done** except phone
   pairing over local HTTPS: sealed register (owner passcode, printed recovery
   code, no operator key), four tiers enforced server-side, audit hash chain,
   idle lock, 127.0.0.1 bind, locations and provenance through the register,
   owner-only item page, encrypted backup and `mw restore`.
5. Insurance PDF and `archive.html`. **Done**: the report is built on request
   for the owner and never stored (an appraiser gets a
   separate report of the items the owner picks, with nothing private); `archive.html` is built from
   the public slice and removed when nothing is shown.

## Pricing shape
Unchanged: service by item count; free template; annual support retainer.
