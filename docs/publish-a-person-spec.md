# Publish a person: owner action (SPEC — not built; for designer review)

Status: draft for designer review. Nothing here is implemented. Build only after sign-off.

## Purpose

Naming a face group (People tab) is private and stays private. Publishing is a
separate, deliberate owner action that creates a public **entity** (a named
person page) from that group. It never happens as a side effect of naming.

## What publishing does

1. Owner opens a named group and chooses **Publish this person**.
2. The desk asks for the **anchor**: the verbatim span that spells the person's
   name. Two ways, both owner-chosen:
   - **Supplied:** the owner types the public name, and must pick (or add) at
     least one existing record whose text contains that spelling verbatim.
   - **Picked:** the desk lists spans (already-read text on the group's plates
     and linked records) that contain the name; the owner ticks one or more.
   The machine never invents an anchor and never chooses one for the owner.
3. The existing entity rules apply unchanged: `planSaveEntity` needs at least
   one anchor that spells the name; the slug is frozen once made; `check:model`
   must pass; the verbatim-span rule holds.
4. The result is an ordinary entity (kind `person`, label, anchors, aliases
   optional). The face group keeps its private link to it (`entity` id), so
   renaming the group later never silently renames the public page.

## What stays private, always

- Embeddings, crops, the group itself, decision history, threshold: sealed, never public.
- The *fact that a group exists* is not published. Only the entity the owner wrote is.
- **Face crops are never published** by this action. A plate image appears
  publicly only if that plate is already public by its own visibility; publishing
  a person does not change any plate's visibility.
- No "approved for this release" or similar public marker on any entity.
- The audit log records the kind (`person-published`) and ids only, never the name or spans.

## Living people and consent

- Publishing asks one plain question before it saves: *"Is this person living? A
  living person's name and photographs need their agreement before you publish."*
  Answers: living / deceased / not sure. "Living" and "not sure" require an
  explicit owner confirmation ("I have their agreement") and are recorded as a
  private note on the group, not on the public entity.
- Per-entity visibility follows the existing mechanism; the default for a
  person from a face group is **draft (not published)** until the owner
  releases it through the normal release flow. So the action creates the
  entity as a draft; going public is the existing step.

## Undo and forget

- **Unpublish:** returns the entity to draft (existing flow). The group stays named.
- **Forget the group** (existing) does not delete a public entity; the desk says so
  and offers the entity delete flow separately. Deleting an entity never touches
  the sealed face data.

## Tests required (when built)

1. Naming a group creates no entity and changes no public file.
2. Publish with no anchor is refused; an anchor that does not contain the name verbatim is refused.
3. Machine-suggested spans are only offered, never auto-applied; one owner tick is required.
4. After publishing, no embedding, crop, or group id appears in any public output (built site, feed, search index, release notes).
5. Audit log holds kind and ids only.
6. Living / not-sure paths require confirmation; the note stays private.
7. `check:model` passes; slug frozen; unpublish returns to draft.
8. Forget group leaves the entity; delete entity leaves the sealed face data.

## Questions for the designer

1. Should "draft until released" be the only mode, or may the owner publish live in one step for a deceased person?
2. Is a typed name acceptable when a plate's text does not spell it, if the owner supplies a record (e.g. a caption they wrote) that does?
3. Should the desk offer to link existing items (plates) to the new entity in the same action, or leave linking to the normal editor?
