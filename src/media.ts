/**
 * Metadata off a public image. A phone photograph carries where it was taken
 * (GPS), when, and on what; a collection's public site must not. `stripMetadata`
 * removes EXIF, XMP, IPTC and text chunks from a JPEG, PNG or WebP, byte
 * for byte otherwise: the picture is not re-encoded. A JPEG's orientation is
 * the one thing kept, as a minimal EXIF of its own, or a phone's portrait
 * photograph would show on its side. Anything else (a PDF, a TIFF) is
 * returned unchanged: it is not a public image.
 */
const u16 = (b: Uint8Array, at: number) => (b[at] << 8) | b[at + 1];
const u32 = (b: Uint8Array, at: number) => ((b[at] << 24) | (b[at + 1] << 16) | (b[at + 2] << 8) | b[at + 3]) >>> 0;
const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const cat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) (out.set(p, at), (at += p.length));
  return out;
};

/** The orientation (1 to 8) in an EXIF block's TIFF part, if it has one. */
function orientationOf(tiff: Uint8Array): number | undefined {
  if (tiff.length < 8) return undefined;
  const le = tiff[0] === 0x49;
  const r16 = (at: number) => (le ? tiff[at] | (tiff[at + 1] << 8) : u16(tiff, at));
  const r32 = (at: number) => (le ? (tiff[at] | (tiff[at + 1] << 8) | (tiff[at + 2] << 16) | (tiff[at + 3] << 24)) >>> 0 : u32(tiff, at));
  const ifd = r32(4);
  if (ifd + 2 > tiff.length) return undefined;
  const n = r16(ifd);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 12 > tiff.length) break;
    if (r16(e) === 0x0112) {
      const v = r16(e + 8);
      return v >= 1 && v <= 8 ? v : undefined;
    }
  }
  return undefined;
}

/** A whole APP1 segment holding only the orientation. */
function orientationSegment(orientation: number): Uint8Array {
  const tiff = Uint8Array.from([0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0]);
  const body = cat([new TextEncoder().encode("Exif\0\0"), tiff]);
  return cat([Uint8Array.from([0xff, 0xe1, (body.length + 2) >> 8, (body.length + 2) & 0xff]), body]);
}

function stripJpeg(b: Uint8Array): Uint8Array {
  if (b[0] !== 0xff || b[1] !== 0xd8) return b;
  const keep: Uint8Array[] = [b.subarray(0, 2)];
  let orientation: number | undefined;
  let at = 2;
  while (at + 4 <= b.length) {
    if (b[at] !== 0xff) break;
    const marker = b[at + 1];
    if (marker === 0xda || marker === 0xd9) break; // scan data (or end): the rest is picture
    const len = u16(b, at + 2);
    const seg = b.subarray(at, at + 2 + len);
    const head = ascii(b, at + 4, 6);
    const exif = marker === 0xe1 && head === "Exif\0\0";
    const xmp = marker === 0xe1 && ascii(b, at + 4, 4) === "http";
    const iptc = marker === 0xed; // Photoshop IRB, where IPTC lives
    const comment = marker === 0xfe;
    if (exif) orientation ??= orientationOf(b.subarray(at + 10, at + 2 + len));
    if (!exif && !xmp && !iptc && !comment) keep.push(seg);
    at += 2 + len;
  }
  keep.push(b.subarray(at));
  if (orientation && orientation !== 1) keep.splice(1, 0, orientationSegment(orientation));
  return cat(keep);
}

const PNG_DROP = new Set(["eXIf", "tEXt", "iTXt", "zTXt", "tIME"]);
function stripPng(b: Uint8Array): Uint8Array {
  if (ascii(b, 1, 3) !== "PNG") return b;
  const keep: Uint8Array[] = [b.subarray(0, 8)];
  let at = 8;
  while (at + 12 <= b.length) {
    const len = u32(b, at);
    const type = ascii(b, at + 4, 4);
    const end = at + 12 + len;
    if (!PNG_DROP.has(type)) keep.push(b.subarray(at, end));
    at = end;
  }
  return cat(keep);
}

function stripWebp(b: Uint8Array): Uint8Array {
  if (ascii(b, 0, 4) !== "RIFF" || ascii(b, 8, 4) !== "WEBP") return b;
  const keep: Uint8Array[] = [];
  let at = 12;
  while (at + 8 <= b.length) {
    const type = ascii(b, at, 4);
    const len = b[at + 4] | (b[at + 5] << 8) | (b[at + 6] << 16) | (b[at + 7] << 24);
    const end = at + 8 + len + (len & 1);
    if (type !== "EXIF" && type !== "XMP ") keep.push(b.subarray(at, Math.min(end, b.length)));
    at = end;
  }
  const body = cat(keep);
  const head = new Uint8Array(12);
  head.set(b.subarray(0, 4));
  const size = body.length + 4;
  head.set([size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, (size >> 24) & 0xff], 4);
  head.set(b.subarray(8, 12), 8);
  return cat([head, body]);
}

export function stripMetadata(bytes: Uint8Array, ext: string): Uint8Array {
  switch (ext.toLowerCase().replace(/^\./, "")) {
    case "jpg":
    case "jpeg":
      return stripJpeg(bytes);
    case "png":
      return stripPng(bytes);
    case "webp":
      return stripWebp(bytes);
    default:
      return bytes;
  }
}

export const isStrippable = (ext: string) => ["jpg", "jpeg", "png", "webp"].includes(ext.toLowerCase().replace(/^\./, ""));

/**
 * The picture alone: no details, no chunk or segment this doesn't know, and nothing after its end. Undefined if it can't be followed to its
 * end, or is of a kind that can't be cleaned.
 */
export function onlyPicture(bytes: Uint8Array, ext: string): Uint8Array | undefined {
  const b = stripMetadata(bytes, ext), kind = ext.toLowerCase().replace(/^\./, "");
  if (kind === "jpg" || kind === "jpeg") {
    if (b[0] !== 0xff || b[1] !== 0xd8) return undefined;
    const keep: Uint8Array[] = [b.subarray(0, 2)];
    for (let at = 2, seen = false; at + 2 <= b.length; ) {
      if (b[at] !== 0xff) return undefined;
      const marker = b[at + 1];
      if (marker === 0xff) { at++; continue; } // padding
      if (marker === 0xd9) return seen ? cat([...keep, b.subarray(at, at + 2)]) : undefined;
      if (marker >= 0xf0 || marker < 0xc0 || marker === 0xc8) return undefined; // kept for later use, or no part of a picture: nothing draws it
      if (at + 4 > b.length) return undefined;
      let end = at + 2 + u16(b, at + 2);
      if (marker === 0xda) { // the picture itself runs to the next marker
        seen = true;
        // One cut off before its end is still a picture, as far as it goes: it is given an end.
        while (end + 1 < b.length && !(b[end] === 0xff && b[end + 1] !== 0 && !(b[end + 1] >= 0xd0 && b[end + 1] <= 0xd7))) end++;
      }
      if (marker === 0xda && end + 1 >= b.length) return cat([...keep, b.subarray(at), Uint8Array.from([0xff, 0xd9])]);
      if (end > b.length) return undefined;
      // Of what programs add, only what the picture is drawn with stays, at its proper size: the density (its small picture left out), a colour
      // profile, the colour transform, and which way up it is.
      const adds = marker >= 0xe0 && marker <= 0xef, is = (name: string) => ascii(b, at + 4, name.length) === name;
      if (marker === 0xe0) { if (is("JFIF\0") && end - at >= 18) keep.push(Uint8Array.from([0xff, 0xe0, 0, 16, ...b.subarray(at + 4, at + 16), 0, 0])); }
      else if (!(adds || marker === 0xfe) || (marker === 0xe2 && is("ICC_PROFILE\0")) || (marker === 0xee && is("Adobe") && end - at === 16) || (marker === 0xe1 && is("Exif\0\0") && end - at <= 40)) keep.push(b.subarray(at, end));
      at = end;
    }
    return undefined;
  }
  if (kind === "png") {
    if (ascii(b, 1, 3) !== "PNG") return undefined;
    const keep: Uint8Array[] = [b.subarray(0, 8)];
    for (let at = 8; at + 12 <= b.length; ) {
      const type = ascii(b, at + 4, 4), end = at + 12 + u32(b, at);
      if (end > b.length) return undefined;
      if (["IHDR", "PLTE", "IDAT", "IEND", "tRNS", "gAMA", "cHRM", "sRGB", "iCCP", "bKGD", "pHYs", "sBIT", "acTL", "fcTL", "fdAT", "cICP"].includes(type)) keep.push(b.subarray(at, end));
      if (type === "IEND") return cat(keep);
      at = end;
    }
    return undefined;
  }
  if (kind === "gif") {
    if (!/^GIF8[79]a$/.test(ascii(b, 0, 6)) || b.length < 14) return undefined;
    const table = (flags: number) => (flags & 0x80 ? 3 << ((flags & 7) + 1) : 0);
    const blocks = (at: number) => { while (at < b.length && b[at]) at += 1 + b[at]; return at + 1; };
    let at = 13 + table(b[10]);
    const keep: Uint8Array[] = [b.subarray(0, at)];
    for (let seen = false; at < b.length; ) {
      const from = at;
      if (b[at] === 0x3b) return seen ? cat([...keep, b.subarray(at, at + 1)]) : undefined;
      if (b[at] === 0x2c) { at = blocks(at + 11 + table(b[at + 9])); seen = true; }
      else if (b[at] === 0x21) at = blocks(at + 2);
      else return undefined;
      if (at > b.length) return undefined;
      // How each picture follows the last, and how often it all repeats, stay; a comment, a caption or a program's own words don't.
      if (b[from] === 0x2c || (b[from + 1] === 0xf9 && at - from === 8) || (b[from + 1] === 0xff && ascii(b, from + 3, 11) === "NETSCAPE2.0" && at - from === 19)) keep.push(b.subarray(from, at));
    }
    return undefined;
  }
  if (kind === "webp") {
    if (ascii(b, 0, 4) !== "RIFF" || ascii(b, 8, 4) !== "WEBP") return undefined;
    const keep: Uint8Array[] = [];
    const told = Math.min(b.length, 8 + (bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24)));
    for (let at = 12; at + 8 <= told; ) {
      const end = at + 8 + (b[at + 4] | (b[at + 5] << 8) | (b[at + 6] << 16) | (b[at + 7] << 24));
      if (end > b.length || end < at) return undefined;
      if (["VP8 ", "VP8L", "VP8X", "ALPH", "ANIM", "ANMF", "ICCP"].includes(ascii(b, at, 4))) keep.push(b.subarray(at, end), new Uint8Array((end - at) & 1));
      at = end + ((end - at) & 1);
    }
    const body = cat(keep), size = body.length + 4;
    return body.length ? cat([b.subarray(0, 4), Uint8Array.from([size & 0xff, (size >> 8) & 0xff, (size >> 16) & 0xff, (size >> 24) & 0xff]), b.subarray(8, 12), body]) : undefined;
  }
  return undefined;
}
