// WebP: a RIFF container. Metadata lives in EXIF and XMP chunks, which only the
// extended format (VP8X) can have. VP8X flags say which optional chunks exist.

import { ascii, concat, sameBytes, text, u32le, writeU32le } from "./bytes.js";
import type { Collector } from "./collect.js";
import { corrupt } from "./errors.js";
import { rebuildExif, type Policy } from "./policy.js";

const KEEP = new Set(["VP8X", "VP8 ", "VP8L", "ALPH", "ANIM", "ANMF"]);
const FLAG_ICC = 0x20;
const FLAG_EXIF = 0x08;
const FLAG_XMP = 0x04;

interface Chunk {
  fourcc: string;
  start: number;
  data: Uint8Array;
  end: number;
}

export function isWebp(b: Uint8Array): boolean {
  return b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 4) === "WEBP";
}

function walk(b: Uint8Array): { chunks: Chunk[]; riffEnd: number } {
  if (!isWebp(b)) corrupt("Not a WebP file.");
  const riffEnd = Math.min(b.length, 8 + u32le(b, 4));
  if (8 + u32le(b, 4) > b.length) corrupt("WebP is truncated: the RIFF size is larger than the file.");
  const chunks: Chunk[] = [];
  let pos = 12;
  while (pos + 8 <= riffEnd) {
    const fourcc = ascii(b, pos, 4);
    const size = u32le(b, pos + 4);
    const dataEnd = pos + 8 + size;
    if (dataEnd > riffEnd) corrupt(`WebP chunk "${fourcc}" runs past the end of the file.`);
    const end = Math.min(riffEnd, dataEnd + (size & 1));
    chunks.push({ fourcc, start: pos, data: b.subarray(pos + 8, dataEnd), end });
    pos = end;
  }
  if (chunks.length === 0) corrupt("WebP has no chunks.");
  return { chunks, riffEnd };
}

function exifPayload(data: Uint8Array): Uint8Array {
  return ascii(data, 0, 6) === "Exif\0\0" ? data.subarray(6) : data;
}

export function readWebp(b: Uint8Array, c: Collector): void {
  const { chunks, riffEnd } = walk(b);
  for (const chunk of chunks) {
    const d = chunk.data;
    const size = chunk.end - chunk.start;
    switch (chunk.fourcc) {
      case "VP8X":
        if (d.length >= 10) {
          c.meta.width = 1 + (d[4]! | (d[5]! << 8) | (d[6]! << 16));
          c.meta.height = 1 + (d[7]! | (d[8]! << 8) | (d[9]! << 16));
        }
        break;
      case "VP8 ":
        if (!c.meta.width && d.length >= 10) {
          c.meta.width = u16le(d, 6) & 0x3fff;
          c.meta.height = u16le(d, 8) & 0x3fff;
        }
        break;
      case "VP8L":
        if (!c.meta.width && d.length >= 5 && d[0] === 0x2f) {
          const bits = d[1]! | (d[2]! << 8) | (d[3]! << 16) | (d[4]! << 24);
          c.meta.width = (bits & 0x3fff) + 1;
          c.meta.height = ((bits >>> 14) & 0x3fff) + 1;
        }
        break;
      case "ICCP":
        c.segment("icc", "ICCP", chunk.start, size);
        break;
      case "EXIF":
        c.segment("exif", "EXIF", chunk.start, size);
        c.exif(exifPayload(d));
        break;
      case "XMP ":
        c.segment("xmp", "XMP ", chunk.start, size);
        c.xmp(text(d));
        break;
      default:
        if (!KEEP.has(chunk.fourcc)) {
          c.segment("other", chunk.fourcc, chunk.start, size);
          c.flag("other");
        }
    }
  }
  if (riffEnd < b.length) {
    c.segment("trailer", "trailer", riffEnd, b.length - riffEnd);
    c.flag("other");
  }
}

function u16le(b: Uint8Array, o: number): number {
  return b[o]! | (b[o + 1]! << 8);
}

export function stripWebp(b: Uint8Array, policy: Policy): Uint8Array | undefined {
  const { chunks, riffEnd } = walk(b);
  const out: Uint8Array[] = [];
  let changed = riffEnd < b.length;
  let hasIcc = false;
  let hasExif = false;
  let exifDone = false;
  let vp8x: Uint8Array | undefined;
  for (const chunk of chunks) {
    const original = b.subarray(chunk.start, chunk.end);
    let keep = KEEP.has(chunk.fourcc);
    if (chunk.fourcc === "ICCP") {
      keep = policy.icc;
      hasIcc ||= keep;
    }
    if (chunk.fourcc === "EXIF") {
      keep = false;
      if (!exifDone) {
        exifDone = true;
        const tiff = rebuildExif(exifPayload(chunk.data), policy);
        if (tiff) {
          const piece = new Uint8Array(8 + tiff.length + (tiff.length & 1));
          piece.set([0x45, 0x58, 0x49, 0x46]); // "EXIF"
          writeU32le(piece, 4, tiff.length);
          piece.set(tiff, 8);
          hasExif = true;
          if (sameBytes(piece, original)) keep = true;
          else out.push(piece);
        }
      }
    }
    if (chunk.fourcc === "VP8X" && !vp8x) {
      vp8x = original.slice();
      out.push(vp8x);
      continue;
    }
    if (keep) out.push(original);
    else changed = true;
  }
  if (!changed) return undefined;
  if (vp8x && vp8x.length >= 9) {
    let flags = vp8x[8]! & ~(FLAG_ICC | FLAG_EXIF | FLAG_XMP);
    if (hasIcc) flags |= FLAG_ICC;
    if (hasExif) flags |= FLAG_EXIF;
    vp8x[8] = flags;
  }
  const body = concat(out);
  const result = new Uint8Array(12 + body.length);
  result.set(b.subarray(0, 12));
  writeU32le(result, 4, 4 + body.length);
  result.set(body, 12);
  return result;
}

/** The image bitstreams (VP8, VP8L, ALPH, ANMF), for tests. */
export function webpImageData(b: Uint8Array): Uint8Array {
  return concat(
    walk(b)
      .chunks.filter((c) => ["VP8 ", "VP8L", "ALPH", "ANMF"].includes(c.fourcc))
      .map((c) => c.data),
  );
}

