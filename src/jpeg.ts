// JPEG: a list of marker segments. Metadata lives in APPn and COM segments before
// the image data; some phones also append extra images after the end marker.

import { concat, sameBytes, startsWith, text, u16be } from "./bytes.js";
import { Collector } from "./collect.js";
import { corrupt } from "./errors.js";
import { rebuildExif, type Policy } from "./policy.js";
import type { SegmentKind } from "./types.js";

const SOS = 0xda;
const EOI = 0xd9;
const COM = 0xfe;
const ENTROPY = -1;
const TRAILER = -2;

interface Part {
  marker: number;
  start: number;
  end: number;
}

const XMP_ID = "http://ns.adobe.com/xap/1.0/\0";
const XMP_EXT_ID = "http://ns.adobe.com/xmp/extension/\0";

function walk(b: Uint8Array): Part[] {
  const len = b.length;
  if (len < 4 || b[0] !== 0xff || b[1] !== 0xd8) corrupt("Not a JPEG: missing start marker.");
  const parts: Part[] = [{ marker: 0xd8, start: 0, end: 2 }];
  let pos = 2;
  let ended = false;
  while (pos < len) {
    if (b[pos] !== 0xff) corrupt(`JPEG marker expected at byte ${pos}.`);
    let m = pos + 1;
    while (m < len && b[m] === 0xff) m++; // fill bytes
    if (m >= len) break;
    const marker = b[m]!;
    if (marker === 0) corrupt(`Invalid JPEG marker at byte ${m}.`);
    if (marker === EOI) {
      parts.push({ marker, start: pos, end: m + 1 });
      pos = m + 1;
      ended = true;
      break;
    }
    if ((marker >= 0xd0 && marker <= 0xd7) || marker === 0x01 || marker === 0xd8) {
      parts.push({ marker, start: pos, end: m + 1 });
      pos = m + 1;
      continue;
    }
    if (m + 3 > len) corrupt("JPEG is truncated inside a segment header.");
    const length = u16be(b, m + 1);
    if (length < 2) corrupt(`JPEG segment at byte ${pos} has an invalid length.`);
    const end = m + 1 + length;
    if (end > len) corrupt(`JPEG segment at byte ${pos} runs past the end of the file.`);
    parts.push({ marker, start: pos, end });
    pos = end;
    if (marker === SOS) {
      // Entropy-coded data runs until a marker that isn't stuffing (FF00), a restart marker or fill.
      let p = pos;
      for (;;) {
        const i = b.indexOf(0xff, p);
        if (i < 0 || i + 1 >= len) {
          p = len;
          break;
        }
        const n = b[i + 1]!;
        if (n === 0 || (n >= 0xd0 && n <= 0xd7)) p = i + 2;
        else if (n === 0xff) p = i + 1;
        else {
          p = i;
          break;
        }
      }
      parts.push({ marker: ENTROPY, start: pos, end: p });
      pos = p;
    }
  }
  if (ended && pos < len) parts.push({ marker: TRAILER, start: pos, end: len });
  return parts;
}

type Kind = SegmentKind | "xmp-extended";

function classify(b: Uint8Array, part: Part): Kind | undefined {
  const { marker } = part;
  const d = part.start + 4;
  if (marker === COM) return "comment";
  if (marker === TRAILER) return "trailer";
  if (marker < 0xe0 || marker > 0xef) return undefined;
  if (marker === 0xe0) {
    if (startsWith(b, d, "JFIF\0")) return "jfif";
    if (startsWith(b, d, "JFXX\0")) return "thumbnail";
    return "other";
  }
  if (marker === 0xe1) {
    if (startsWith(b, d, "Exif\0")) return "exif";
    if (startsWith(b, d, XMP_ID)) return "xmp";
    if (startsWith(b, d, XMP_EXT_ID)) return "xmp-extended";
    return "other";
  }
  if (marker === 0xe2) {
    if (startsWith(b, d, "ICC_PROFILE\0")) return "icc";
    if (startsWith(b, d, "MPF\0")) return "mpf";
    return "other";
  }
  if (marker === 0xed) return startsWith(b, d, "Photoshop 3.0\0") ? "iptc" : "other";
  if (marker === 0xee && startsWith(b, d, "Adobe")) return "adobe";
  return "other";
}

function segmentName(marker: number): string {
  if (marker === COM) return "COM";
  if (marker === TRAILER) return "trailer";
  return `APP${marker - 0xe0}`;
}

export function readJpeg(b: Uint8Array, c: Collector): void {
  for (const part of walk(b)) {
    const { marker } = part;
    if (
      !c.meta.width &&
      marker >= 0xc0 &&
      marker <= 0xcf &&
      marker !== 0xc4 &&
      marker !== 0xc8 &&
      marker !== 0xcc &&
      part.end - part.start >= 9
    ) {
      c.meta.height = u16be(b, part.start + 5);
      c.meta.width = u16be(b, part.start + 7);
    }
    const kind = classify(b, part);
    if (!kind) continue;
    const size = part.end - part.start;
    c.segment(kind === "xmp-extended" ? "xmp" : kind, segmentName(marker), part.start, size);
    const body = b.subarray(part.start + 4, part.end);
    switch (kind) {
      case "exif":
        c.exif(body.subarray(6));
        break;
      case "xmp":
        c.xmp(text(body.subarray(XMP_ID.length)));
        break;
      case "xmp-extended":
        c.flag("xmp");
        break;
      case "iptc":
        c.photoshop(body.subarray(14));
        break;
      case "comment": {
        c.flag("comment");
        const value = text(body).trim();
        if (value) c.meta.comment ??= value;
        break;
      }
      case "thumbnail":
        c.flag("thumbnail");
        break;
      case "trailer":
      case "other":
        c.flag("other");
        break;
      default:
        break;
    }
  }
}

/** Returns the stripped JPEG, or undefined when there is nothing to remove. */
export function stripJpeg(b: Uint8Array, policy: Policy): Uint8Array | undefined {
  const out: Uint8Array[] = [];
  let changed = false;
  let exifDone = false;
  const parts = walk(b);
  if (!parts.some((p) => p.marker === SOS)) corrupt("JPEG has no image data: the file is truncated.");
  for (const part of parts) {
    const kind = classify(b, part);
    const original = b.subarray(part.start, part.end);
    let keep = true;
    switch (kind) {
      case undefined:
      case "jfif":
      case "adobe":
        break;
      case "icc":
        keep = policy.icc;
        break;
      case "exif": {
        keep = false;
        if (exifDone) break;
        exifDone = true;
        const tiff = rebuildExif(b.subarray(part.start + 10, part.end), policy);
        if (tiff && tiff.length + 8 <= 0xffff) {
          const seg = new Uint8Array(10 + tiff.length);
          seg[0] = 0xff;
          seg[1] = 0xe1;
          seg[2] = ((tiff.length + 8) >> 8) & 255;
          seg[3] = (tiff.length + 8) & 255;
          seg.set([0x45, 0x78, 0x69, 0x66, 0, 0], 4); // "Exif\0\0"
          seg.set(tiff, 10);
          if (sameBytes(seg, original)) {
            keep = true; // already clean
            break;
          }
          out.push(seg);
        }
        break;
      }
      default:
        keep = false;
    }
    if (keep) out.push(original);
    else changed = true;
  }
  return changed ? concat(out) : undefined;
}

/** The entropy-coded image data, for tests and for checking that stripping never touched it. */
export function jpegImageData(b: Uint8Array): Uint8Array {
  return concat(
    walk(b)
      .filter((p) => p.marker === ENTROPY || (p.marker >= 0xc0 && p.marker <= 0xdf && p.marker !== EOI))
      .map((p) => b.subarray(p.start, p.end)),
  );
}

