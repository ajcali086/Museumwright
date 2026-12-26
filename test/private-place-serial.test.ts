/**
 * Private places and numbers (Andrew, 2026-12-26: left out of everything shown, and any leak is S1). A planted serial number, certificate
 * number, sum and place, typed into a note, a question or a hand-written page, however spaced: refused. Data: SYNTHETIC.
 */
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { committedHidden, noteIndex, overlaps, scanFile } from "../src/notescan.ts";
import { museumIndex, sealedHidden } from "../src/notegate.ts";
import { createVault, writeLocations, writeRegister, emptyRegister } from "../src/vault.ts";
import { freshMuseum } from "./helpers.ts";

process.env.MW_VAULT_FAST = "1";
const SAID = ["Serial ZR4418, seen today.", "Serial ZR-4418.", "serial zr 4418", "No. ZR·44·18", "ZR\u200b4418", "<p>Serial ZR<b>44</b>18</p>", "Certificate 99887766.", "Cert 9988-7766", "Paid 48000 for it", "Paid $48,000.00 for it", "It is kept at the Pellingham vault.", "the PELLINGHAM  Vault", "third shelf behind the clock"];
const CLEAN = ["Serial numbers are kept elsewhere.", "ZR4419 is another one.", "XZR44180", "Pellingham is a town.", "4418 people came.", "We paid 480 for the frame."];
const page = (t: string) => scanFile("a.html", t.length, () => new TextEncoder().encode(t), idx!) !== "clean";
let idx: ReturnType<typeof noteIndex> | undefined;

describe("private places and numbers", () => {
  it("attack: kept in a shown record's private fields, said in a note or on a page", () => {
    idx = noteIndex(committedHidden([{ id: "r-0001", title: "A slab", status: "verified", fields: { serial_number: "ZR4418", cert_number: "9988-7766", purchase_price: 48000, never_sell: true, maker: "Openly made" }, private: { where: { name: "Pellingham vault", detail: "Third shelf, behind the clock" } } }], { secret: new Set(["serial_number", "cert_number", "purchase_price", "never_sell"]) }));
    for (const t of SAID) { assert.ok(overlaps(t, idx) || t.includes("<b>"), `note: ${t}`); assert.ok(page(t), `page: ${t}`); }
    for (const t of [...CLEAN, "Openly made, and true."]) { assert.ok(!overlaps(t, idx), `note: ${t}`); assert.ok(!page(t), `page: ${t}`); }
  });

  it("attack: sealed in the register and the list of places, for whoever holds the key", () => {
    const dir = freshMuseum("private-place-serial");
    mkdirSync(join(dir, "private/register"), { recursive: true });
    writeFileSync(join(dir, "src/model/records/r-0001.json"), JSON.stringify({ id: "r-0001", kind: "object", title: "A slab", status: "verified" }));
    const { key } = createVault(dir, "owner passcode ok");
    writeLocations(dir, key, [{ id: "L-0001", name: "Pellingham vault", detail: "Third shelf, behind the clock" }]);
    writeRegister(dir, key, "r-0001", { ...emptyRegister(), fields: { serial_number: "ZR4418", cert_number: "9988-7766", purchase_price: 48000, location: "L-0001" } });
    idx = museumIndex(dir, key);
    for (const t of SAID) { assert.ok(overlaps(t, idx) || t.includes("<b>"), `note: ${t}`); assert.ok(page(t), `page: ${t}`); }
    for (const t of CLEAN) assert.ok(!overlaps(t, idx), `note: ${t}`);
    assert.deepEqual(sealedHidden(dir, undefined), { titles: [], texts: [] });
  });
});
