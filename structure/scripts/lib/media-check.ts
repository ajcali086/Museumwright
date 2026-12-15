/**
 * Does a public image still carry metadata? Read-only, no dependencies. A
 * JPEG may keep one thing, an EXIF block holding only its orientation (what
 * `mw` leaves when it strips a phone photograph); anything else it finds,
 * GPS above all, it reports.
 */
const u16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const u32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));

function exifTags(tiff: Uint8Array): number[] {
  if (tiff.length < 8) return [];
  const le = tiff[0] === 0x49;
  const r16 = (at: number) => (le ? tiff[at] | (tiff[at + 1] << 8) : u16(tiff, at));
  const r32 = (at: number) => (le ? (tiff[at] | (tiff[at + 1] << 8) | (tiff[at + 2] << 16) | (tiff[at + 3] << 24)) >>> 0 : u32(tiff, at));
  const ifd = r32(4);
  if (ifd + 2 > tiff.length) return [];
  const tags: number[] = [];
  for (let i = 0, n = r16(ifd); i < n && ifd + 2 + i * 12 + 12 <= tiff.length; i++) tags.push(r16(ifd + 2 + i * 12));
  return tags;
}

/** What metadata the image carries, as short names; empty when it is clean. */
export function metadataIn(b: Uint8Array, ext: string): string[] {
  const found: string[] = [];
  const e = ext.toLowerCase().replace(/^\./, "");
  if ((e === "jpg" || e === "jpeg") && b[0] === 0xff && b[1] === 0xd8) {
    let at = 2;
    while (at + 4 <= b.length && b[at] === 0xff) {
      const marker = b[at + 1];
      if (marker === 0xda || marker === 0xd9) break;
      const len = u16(b, at + 2);
      if (marker === 0xe1 && ascii(b, at + 4, 6) === "Exif\0\0") {
        const tags = exifTags(b.subarray(at + 10, at + 2 + len));
        if (tags.includes(0x8825)) found.push("GPS");
        if (tags.some((t) => t !== 0x0112)) found.push("EXIF");
      } else if (marker === 0xe1 && ascii(b, at + 4, 4) === "http") found.push("XMP");
      else if (marker === 0xed) found.push("IPTC");
      else if (marker === 0xfe) found.push("comment");
      at += 2 + len;
    }
  } else if (e === "png" && ascii(b, 1, 3) === "PNG") {
    for (let at = 8; at + 12 <= b.length; at += 12 + u32(b, at)) {
      const type = ascii(b, at + 4, 4);
      if (["eXIf", "tEXt", "iTXt", "zTXt"].includes(type)) found.push(type);
    }
  } else if (e === "webp" && ascii(b, 0, 4) === "RIFF") {
    for (let at = 12; at + 8 <= b.length; ) {
      const type = ascii(b, at, 4);
      const len = b[at + 4] | (b[at + 5] << 8) | (b[at + 6] << 16) | (b[at + 7] << 24);
      if (type === "EXIF" || type === "XMP ") found.push(type.trim());
      at += 8 + len + (len & 1);
    }
  }
  return [...new Set(found)];
}
