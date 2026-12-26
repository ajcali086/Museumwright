/**
 * The insurance report: every item with its photograph, what it is, where it
 * is kept, what it is insured for and worth, how it was acquired. Built from
 * the register on request, for the owner alone, and never written
 * to the museum: it exists in the response and in whoever saves it. Photographs
 * go in with their metadata stripped. Estate notes and the never-sell flag are
 * not the insurer's business and are left out.
 *
 * With `picked`, the report to hand to an appraiser: those items only, and
 * nothing from the private register or the museum's places, no record ID and
 * no field the pack keeps private. The register is not even opened for it.
 */
import { readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { isStrippable, stripMetadata } from "../media.ts";
import { packFor } from "../pack.ts";
import { secretFields } from "../notegate.ts";
import { DeskError } from "./auth.ts";
import { isSealed, openMedia, readLocations, readRegister, registerIds, type Register } from "../vault.ts";
import { readMuseum } from "./museum.ts";

const W = 612;
const H = 792;
const M = 48;

const latin = (s: string) => Array.from(s.normalize("NFKD").replace(/[̀-ͯ]/g, "")).map((c) => (c.charCodeAt(0) < 256 ? c : "?")).join("");
const esc = (s: string) => latin(s).replace(/[\\()]/g, (c) => `\\${c}`).replace(/[\r\n]+/g, " ");
const width = (s: string, size: number) => s.length * size * 0.52;
function wrap(s: string, size: number, max: number): string[] {
  const lines: string[] = [];
  let line = "";
  for (const word of latin(s).split(/\s+/).filter(Boolean)) {
    if (width(`${line} ${word}`, size) > max && line) {
      lines.push(line);
      line = word;
    } else line = line ? `${line} ${word}` : word;
  }
  return line ? [...lines, line] : lines;
}

/** Width, height and colour components of a JPEG, from its first frame header. */
function jpegInfo(b: Uint8Array): { w: number; h: number; comps: number } | undefined {
  for (let i = 2; i + 9 < b.length; ) {
    if (b[i] !== 0xff) return undefined;
    const m = b[i + 1];
    const len = (b[i + 2] << 8) | b[i + 3];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8], comps: b[i + 9] };
    i += 2 + len;
  }
  return undefined;
}

type Img = { name: string; bytes: Uint8Array; w: number; h: number; comps: number };
type Page = { ops: string[]; imgs: Img[] };

const money = (n: unknown) => (typeof n === "number" ? n.toLocaleString("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 2 }) : "not recorded");

const missing = (id: string): never => { throw new DeskError(404, `No item ${id}.`); };

export function insuranceReport(dir: string, key: Buffer, preparedBy: string, now = new Date(), picked?: string[]): Buffer {
  const m = readMuseum(dir);
  const pack = packFor(dir);
  const places = new Map((picked ? [] : readLocations(dir, key)).map((l) => [l.id, l.detail ? `${l.name} (${l.detail})` : l.name]));
  const all = m.records.filter((r) => Array.isArray(r.source?.bytes_hashes)) as (typeof m.records[number] & { subtype?: string; fields?: Record<string, unknown> })[];
  const items = picked ? picked.map((id) => all.find((r) => r.id === id) ?? missing(id)) : all;
  const secret = secretFields(dir);
  const have = new Set(picked ? [] : registerIds(dir));
  const pages: Page[] = [{ ops: [], imgs: [] }];
  let y = H - M;
  const cur = () => pages[pages.length - 1];
  const text = (s: string, x: number, size: number, bold = false) => cur().ops.push(`BT /${bold ? "F2" : "F1"} ${size} Tf ${x} ${y} Td (${esc(s)}) Tj ET`);
  const line = (s: string, size = 10, bold = false, x = M) => {
    text(s, x, size, bold);
    y -= size + 4;
  };
  const room = (n: number) => {
    if (y - n < M + 20) {
      pages.push({ ops: [], imgs: [] });
      y = H - M;
    }
  };

  line(picked ? "Items for appraisal" : "Insurance report", 20, true);
  line(m.museum?.title ?? "Collection", 12);
  line(`Prepared ${now.toISOString().slice(0, 10)} by ${preparedBy}. ${items.length} item${items.length === 1 ? "" : "s"}.`, 10);
  y -= 10;
  let insured = 0;
  let worth = 0;

  for (const [n, it] of items.entries()) {
    const reg: Register = have.has(it.id) ? readRegister(dir, key, it.id) : { fields: {}, provenance: [], condition: [], values: [] };
    const type = pack?.types[it.subtype ?? Object.keys(pack.types)[0]];
    const publicBits = Object.entries(it.fields ?? {}).filter(([k]) => !secret.has(k)).map(([k, v]) => `${k.replaceAll("_", " ")}: ${v}`);
    const rows: string[] = [
      publicBits.join("; ") || "No details recorded.",
      ...(reg.fields.cert_number ? [`Certificate: ${reg.fields.cert_number}`] : []),
      ...(reg.fields.serial_number ? [`Serial number: ${reg.fields.serial_number}`] : []),
      ...(picked ? [] : [`Kept at: ${typeof reg.fields.location === "string" ? places.get(reg.fields.location) ?? "unknown" : "not recorded"}`,
      `Insured for: ${money(reg.fields.insured_value)}    Current value: ${money(reg.fields.current_value)}`]),
      ...(reg.fields.purchase_price !== undefined ? [`Purchased for: ${money(reg.fields.purchase_price)}`] : []),
      ...(reg.provenance.length ? [`Provenance: ${reg.provenance.map((p) => [p.date, p.counterparty, p.price !== undefined ? money(p.price) : ""].filter(Boolean).join(" ")).join("; ")}`] : []),
      ...(reg.condition.length ? [`Condition (${reg.condition.at(-1)!.date}): ${reg.condition.at(-1)!.note}`] : []),
    ].flatMap((r) => wrap(r, 9, W - 2 * M - 110));
    const block = Math.max(100, 22 + rows.length * 12);
    room(block + 8);
    const top = y;
    let at = 0;
    const photo = it.media?.[0];
    if (photo && /\.jpe?g$/i.test(photo) && existsSync(join(dir, photo))) {
      const file = readFileSync(join(dir, photo));
      const raw = new Uint8Array(isSealed(file) ? openMedia(dir, key, file) : file);
      const bytes = isStrippable("jpg") ? stripMetadata(raw, "jpg") : raw;
      const info = jpegInfo(bytes);
      if (info) {
        const name = `Im${cur().imgs.length + 1}`;
        cur().imgs.push({ name, bytes, ...info });
        const s = Math.min(90 / info.w, 90 / info.h);
        cur().ops.push(`q ${(info.w * s).toFixed(1)} 0 0 ${(info.h * s).toFixed(1)} ${M} ${top - info.h * s - 14} cm /${name} Do Q`);
        at = 1;
      }
    }
    void at;
    const x = M + 108;
    y = top - 12;
    text(`${type?.label ?? "Item"} ${picked ? n + 1 : it.id}${it.title && !/\.(jpe?g|png|webp)$/i.test(it.title) ? ` - ${it.title}` : ""}`, x, 11, true);
    y -= 15;
    for (const r of rows) {
      text(r, x, 9);
      y -= 12;
    }
    y = top - block;
    cur().ops.push(`0.8 g ${M} ${y + 4} ${W - 2 * M} 0.5 re f 0 g`);
    y -= 12;
    insured += typeof reg.fields.insured_value === "number" ? reg.fields.insured_value : 0;
    worth += typeof reg.fields.current_value === "number" ? reg.fields.current_value : 0;
  }
  room(40);
  y -= 6;
  if (!picked) line(`Total insured: ${money(insured)}    Total current value: ${money(worth)}`, 11, true);

  // Assemble the file.
  const objs: (string | Buffer)[] = [];
  const add = (o: string | Buffer) => (objs.push(o), objs.length);
  add("<< /Type /Catalog /Pages 2 0 R >>");
  add("");
  const f1 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>");
  const f2 = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>");
  const kids: number[] = [];
  pages.forEach((p, i) => {
    const imgIds = p.imgs.map((im) => add(Buffer.concat([Buffer.from(`<< /Type /XObject /Subtype /Image /Width ${im.w} /Height ${im.h} /ColorSpace /${im.comps === 1 ? "DeviceGray" : im.comps === 4 ? "DeviceCMYK" : "DeviceRGB"} /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.bytes.length} >>\nstream\n`), Buffer.from(im.bytes), Buffer.from("\nendstream")])));
    const foot = `BT /F1 8 Tf ${M} 28 Td (${esc(`Page ${i + 1} of ${pages.length}. ${picked ? "Chosen by the owner. Private values and places are left out." : "Confidential: contains private values."}`)}) Tj ET`;
    const content = [...p.ops, foot].join("\n");
    const c = add(`<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`);
    kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> /XObject << ${p.imgs.map((im, k) => `/${im.name} ${imgIds[k]} 0 R`).join(" ")} >> >> /Contents ${c} 0 R >>`));
  });
  objs[1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;
  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n")];
  const offsets: number[] = [];
  let pos = parts[0].length;
  objs.forEach((o, i) => {
    offsets.push(pos);
    const b = Buffer.concat([Buffer.from(`${i + 1} 0 obj\n`), Buffer.isBuffer(o) ? o : Buffer.from(o, "latin1"), Buffer.from("\nendobj\n")]);
    parts.push(b);
    pos += b.length;
  });
  const xref = `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`).join("")}trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${pos}\n%%EOF\n`;
  parts.push(Buffer.from(xref));
  return Buffer.concat(parts);
}
