/**
 * Public images carry no metadata when the museum asks: strip is byte-exact
 * apart from what it removes, keeps a JPEG's orientation, and `mw add` keeps
 * the original in private/ while the public file is clean. The check refuses
 * a public image that still carries GPS.
 */
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { stripMetadata } from "../src/media.ts";
import { metadataIn } from "../structure/scripts/lib/media-check.ts";
import { freshMuseum, mw, run, tmp, claimedIds } from "./helpers.ts";

const PLATE = new Uint8Array(readFileSync(new URL("./fixtures/angie/plate-01.jpg", import.meta.url)));
const cat = (...p: Uint8Array[]) => {
  const out = new Uint8Array(p.reduce((n, x) => n + x.length, 0));
  let at = 0;
  for (const x of p) (out.set(x, at), (at += x.length));
  return out;
};
const seg = (marker: number, body: Uint8Array) => cat(Uint8Array.from([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff]), body);
const text = (s: string) => new TextEncoder().encode(s);

/** The plate with a phone's EXIF: orientation 6 and a GPS block, plus an XMP packet and a comment. */
function geotagged(): Uint8Array {
  // big-endian TIFF: IFD0 with Orientation(6) and GPSInfo pointer, then a GPS IFD with one entry
  const tiff = Uint8Array.from([
    0x4d, 0x4d, 0, 0x2a, 0, 0, 0, 8,
    0, 2,
    0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6, 0, 0,
    0x88, 0x25, 0, 4, 0, 0, 0, 1, 0, 0, 0, 38,
    0, 0, 0, 0,
    0, 1, 0, 1, 0, 2, 0, 0, 0, 2, 0x4e, 0, 0, 0, 0, 0,
  ]);
  const exif = seg(0xe1, cat(text("Exif\0\0"), tiff));
  const xmp = seg(0xe1, text("http://ns.adobe.com/xap/1.0/\0<x/>"));
  const comment = seg(0xfe, text("shot at home"));
  return cat(PLATE.subarray(0, 2), exif, xmp, comment, PLATE.subarray(2));
}

describe("stripping metadata", () => {
  it("removes GPS, XMP and comments from a JPEG, keeps its orientation, and leaves the picture alone", () => {
    const before = geotagged();
    assert.deepEqual(metadataIn(before, "jpg").sort(), ["EXIF", "GPS", "XMP", "comment"].sort());
    const after = stripMetadata(before, "jpg");
    assert.deepEqual(metadataIn(after, "jpg"), []);
    assert.ok(after.length < before.length);
    // the orientation survives, in an EXIF of its own
    const exif = after.findIndex((_, i) => after[i] === 0xff && after[i + 1] === 0xe1);
    assert.ok(exif >= 0);
    assert.ok(Buffer.from(after).includes(Buffer.from([0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, 6])));
    // everything else is the original, byte for byte: the plate's own bytes after SOI are all still there
    assert.ok(Buffer.from(after).includes(Buffer.from(PLATE.subarray(2))));
  });

  it("leaves a clean JPEG as it was", () => {
    assert.deepEqual(stripMetadata(PLATE, "jpg"), PLATE);
  });

  it("removes PNG text and EXIF chunks, and WebP EXIF and XMP", () => {
    const chunk = (type: string, body: Uint8Array) => cat(Uint8Array.from([0, 0, 0, body.length]), text(type), body, new Uint8Array(4));
    const png = cat(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", new Uint8Array(13)), chunk("tEXt", text("GPS\0here")), chunk("eXIf", new Uint8Array(4)), chunk("IEND", new Uint8Array(0)));
    assert.deepEqual(metadataIn(png, "png").sort(), ["eXIf", "tEXt"]);
    const clean = stripMetadata(png, "png");
    assert.deepEqual(metadataIn(clean, "png"), []);
    const riff = (type: string, body: Uint8Array) => cat(text(type), Uint8Array.from([body.length, 0, 0, 0]), body);
    const inner = cat(text("WEBP"), riff("VP8 ", new Uint8Array(4)), riff("EXIF", new Uint8Array(4)), riff("XMP ", new Uint8Array(4)));
    const webp = cat(text("RIFF"), Uint8Array.from([inner.length, 0, 0, 0]), inner);
    assert.deepEqual(metadataIn(webp, "webp").sort(), ["EXIF", "XMP"]);
    assert.deepEqual(metadataIn(stripMetadata(webp, "webp"), "webp"), []);
  });

  it("does not touch a file that isn't a public image", () => {
    const pdf = text("%PDF-1.4 …");
    assert.equal(stripMetadata(pdf, "pdf"), pdf);
  });
});

describe("mw add with media_policy strip", () => {
  const intake = (name: string) => {
    const dir = join(tmp(name), "in");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "card.jpg"), geotagged());
    return dir;
  };
  const policy = (museum: string, p: string) => {
    const f = join(museum, "src/model/museum.json");
    writeFileSync(f, JSON.stringify({ ...JSON.parse(readFileSync(f, "utf8")), media_policy: p }, null, 2) + "\n");
  };

  it("keeps the original in private/originals and publishes a clean file, and the check holds", async () => {
    const dir = freshMuseum("strip");
    policy(dir, "strip");
    const r = await mw(["add", intake("strip-in"), "--no-propose"], {}, dir);
    assert.equal(r.code, 0, r.out);
    const id = claimedIds(dir)[0]; // the one record added
    const pub = readFileSync(join(dir, `media/uploads/${id}.jpg`));
    const orig = readFileSync(join(dir, `private/originals/${id}.jpg`));
    assert.deepEqual(metadataIn(pub, "jpg"), []);
    assert.ok(metadataIn(orig, "jpg").includes("GPS"));
    assert.equal(run(dir, "scripts/check-model.ts").code, 0);
  });

  it("the check refuses a public image that still carries GPS", async () => {
    const dir = freshMuseum("strip-bad");
    await mw(["add", intake("strip-bad-in"), "--no-propose"], {}, dir);
    policy(dir, "strip"); // the file went in verbatim, then the museum asked for strip
    const r = run(dir, "scripts/check-model.ts");
    assert.notEqual(r.code, 0);
    const id = claimedIds(dir)[0];
    assert.match(r.out, new RegExp(`${id}: media/uploads/${id}\\.jpg carries .*GPS`));
  });

  it("without the policy, files are held as received", async () => {
    const dir = freshMuseum("verbatim");
    await mw(["add", intake("verbatim-in"), "--no-propose"], {}, dir);
    assert.ok(metadataIn(readFileSync(join(dir, `media/uploads/${claimedIds(dir)[0]}.jpg`)), "jpg").includes("GPS"));
    assert.equal(existsSync(join(dir, "private")), false);
  });
});
