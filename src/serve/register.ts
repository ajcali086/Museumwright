/**
 * The private register at the desk: what the pack declares private, written
 * and read only through the vault. Nothing here touches the repository: a
 * private value goes into a sealed file and nowhere else, and the audit log
 * is told which field changed, never what it changed to.
 */
import { DeskError } from "./auth.ts";
import { readMuseum } from "./museum.ts";
import { typed } from "./kinds.ts";
import { packFor } from "../pack.ts";
import { emptyRegister, readLocations, readRegister, registerIds, writeLocations, writeRegister, type Location, type Register } from "../vault.ts";

const item = (dir: string, id: string) => {
  const r = readMuseum(dir).records.find((x) => x.id === id) as { id: string; subtype?: string } | undefined;
  if (!r) throw new DeskError(404, `No item ${id}.`);
  return r;
};

/** A field the pack declares private for this item's type: the only kind the register keeps. */
function privateField(dir: string, id: string, name: string) {
  const pack = packFor(dir);
  if (!pack) throw new DeskError(409, "This museum names no pack, so there are no private fields.");
  const r = item(dir, id);
  const subtype = r.subtype ?? Object.keys(pack.types)[0];
  const def = pack.types[subtype]?.fields[name];
  if (!def) throw new DeskError(422, `${name} isn't a field of ${subtype}.`);
  if (!def.private) throw new DeskError(422, `${name} is a public field: it is set on the item, not in the register.`);
  return def;
}

const day = (v: unknown, what: string) => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) throw new DeskError(400, `${what} needs a date as YYYY-MM-DD.`);
  return v;
};
const words = (v: unknown, what: string, max = 2000) => {
  if (typeof v !== "string" || !v.trim()) throw new DeskError(400, `${what} can't be empty.`);
  return v.trim().slice(0, max);
};
const money = (v: unknown, what: string) => {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n) || n < 0) throw new DeskError(400, `${what} needs a number.`);
  return n;
};

/** One item's register, as the tier reading it may see it: the family sees the estate note only once the owner has released it. */
export function regGet(dir: string, key: Buffer, id: string, tier: string): Register {
  item(dir, id);
  const r = readRegister(dir, key, id);
  if (tier !== "owner" && !r.estate_released) {
    const { estate_note: _hidden, ...fields } = r.fields;
    return { ...r, fields };
  }
  return r;
}

export function regSet(dir: string, key: Buffer, id: string, name: string, value: unknown): Register {
  const def = privateField(dir, id, name);
  const r = readRegister(dir, key, id);
  if (name === "location") {
    const where = String(value ?? "");
    if (where && !readLocations(dir, key).some((l) => l.id === where)) throw new DeskError(422, `No location ${where}: make it in Locations first.`);
    where ? (r.fields.location = where) : delete r.fields.location;
  } else if (value === "" || value === null) delete r.fields[name];
  else r.fields[name] = typed(String(value), def.type, name);
  writeRegister(dir, key, id, r);
  return r;
}

export function regAdd(dir: string, key: Buffer, id: string, list: string, e: Record<string, unknown>): Register {
  item(dir, id);
  const r = readRegister(dir, key, id);
  if (list === "provenance") {
    const n = r.provenance.length + 1;
    r.provenance.push({
      id: `t-${String(n).padStart(4, "0")}`,
      date: day(e.date, "A provenance step"),
      ...(e.counterparty ? { counterparty: words(e.counterparty, "The other party", 200) } : {}),
      ...(e.price !== undefined && e.price !== "" ? { price: money(e.price, "The price") } : {}),
      ...(e.note ? { note: words(e.note, "The note") } : {}),
    });
  } else if (list === "condition") r.condition.push({ date: day(e.date, "A condition entry"), note: words(e.note, "The condition note") });
  else if (list === "values") {
    const amount = money(e.amount, "The value");
    r.values.push({ date: day(e.date, "A value"), amount, ...(e.basis ? { basis: words(e.basis, "The basis", 200) } : {}) });
    r.fields.current_value = r.values.slice().sort((a, b) => a.date.localeCompare(b.date)).at(-1)!.amount;
  } else throw new DeskError(400, "Provenance, condition or values.");
  writeRegister(dir, key, id, r);
  return r;
}

export function regRelease(dir: string, key: Buffer, id: string) {
  item(dir, id);
  const r = readRegister(dir, key, id);
  r.estate_released = true;
  writeRegister(dir, key, id, r);
}

export function locationSave(dir: string, key: Buffer, id: string | undefined, name: string, detail?: string): Location[] {
  const all = readLocations(dir, key);
  const n = words(name, "A location's name", 120);
  if (id) {
    const l = all.find((x) => x.id === id);
    if (!l) throw new DeskError(404, `No location ${id}.`);
    l.name = n;
    l.detail = detail?.trim() || undefined;
  } else all.push({ id: `L-${String(all.length + 1).padStart(4, "0")}`, name: n, ...(detail?.trim() ? { detail: detail.trim() } : {}) });
  writeLocations(dir, key, all);
  return all;
}

/** Where everything is: each location, with the items kept there. */
export function locationsView(dir: string, key: Buffer, hidden: Set<string> = new Set()) {
  const places = readLocations(dir, key);
  const held = new Map<string, string[]>();
  for (const id of registerIds(dir).filter((x) => !x.startsWith("_") && !hidden.has(x))) {
    const where = readRegister(dir, key, id).fields.location;
    if (typeof where === "string") held.set(where, [...(held.get(where) ?? []), id]);
  }
  return { locations: places.map((l) => ({ ...l, items: held.get(l.id) ?? [] })), unplaced: readMuseum(dir).records.filter((r) => !hidden.has(r.id) && Array.isArray(r.source?.bytes_hashes) && !Object.values(Object.fromEntries(places.map((l) => [l.id, held.get(l.id) ?? []]))).flat().includes(r.id)).map((r) => r.id) };
}

export { emptyRegister };
