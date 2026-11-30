// PNG: a signature, then chunks (length, type, data, CRC). Metadata lives in
// eXIf, tEXt, zTXt, iTXt and tIME chunks.

import { ascii, concat, crc32, inflate, sameBytes, text, u32be, writeU32be } from "./bytes.js";
import type { Collector } from "./collect.js";
import { corrupt } from "./errors.js";
import { rebuildExif, type Policy } from "./policy.js";

const SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** Chunks kept by stripMetadata: everything needed to show the image as it was. */
const KEEP = new Set([
  "IHDR",
  "PLTE",
  "IDAT",
  "IEND",
  "tRNS",
  "gAMA",
  "cHRM",
  "sRGB",
  "cICP",
  "mDCV",
  "cLLI",
  "sBIT",
  "bKGD",
  "hIST",
  "pHYs",
  "sPLT",
  "acTL",
  "fcTL",
  "fdAT",
]);

interface Chunk {
  type: string;
  start: number;
  data: Uint8Array;
  end: number;
}

export function isPng(b: Uint8Array): boolean {
  return b.length >= 8 && SIGNATURE.every((v, i) => b[i] === v);
}

function walk(b: Uint8Array): { chunks: Chunk[]; trailer?: number } {
  if (!isPng(b)) corrupt("Not a PNG: bad signature.");
  const chunks: Chunk[] = [];
  let pos = 8;
  let ended = false;
  while (pos < b.length) {
    if (pos + 12 > b.length) corrupt("PNG is truncated inside a chunk header.");
    const length = u32be(b, pos);
    if (length > 0x7fffffff) corrupt(`PNG chunk at byte ${pos} has an invalid length.`);
    const end = pos + 12 + length;
    if (end > b.length) corrupt(`PNG chunk at byte ${pos} runs past the end of the file.`);
    const type = ascii(b, pos + 4, 4);
    if (!/^[A-Za-z]{4}$/.test(type)) corrupt(`Invalid PNG chunk type at byte ${pos}.`);
    chunks.push({ type, start: pos, data: b.subarray(pos + 8, pos + 8 + length), end });
    pos = end;
    if (type === "IEND") {
      ended = true;
      break;
    }
  }
  if (!ended) corrupt("PNG has no IEND chunk: the file is truncated.");
  if (chunks[0]?.type !== "IHDR") corrupt("PNG does not start with IHDR.");
  return pos < b.length ? { chunks, trailer: pos } : { chunks };
}

interface TextChunk {
  key: string;
  value?: string;
  /** Still compressed, and the runtime can't inflate it. */
  compressed: boolean;
}

async function readText(chunk: Chunk): Promise<TextChunk | undefined> {
  const d = chunk.data;
  const nul = d.indexOf(0);
  if (nul < 1) return undefined;
  const key = ascii(d, 0, nul);
  if (chunk.type === "tEXt") return { key, value: text(d.subarray(nul + 1), true), compressed: false };
  if (chunk.type === "zTXt") {
    const raw = await inflate(d.subarray(nul + 2));
    return raw ? { key, value: text(raw, true), compressed: false } : { key, compressed: true };
  }
  // iTXt: key, compression flag, method, language tag, translated key, text.
  const flag = d[nul + 1];
  let p = nul + 3;
  const lang = d.indexOf(0, p);
  if (lang < 0) return { key, compressed: false };
  const translated = d.indexOf(0, lang + 1);
  if (translated < 0) return { key, compressed: false };
  p = translated + 1;
  if (flag === 1) {
    const raw = await inflate(d.subarray(p));
    return raw ? { key, value: text(raw), compressed: false } : { key, compressed: true };
  }
  return { key, value: text(d.subarray(p)), compressed: false };
}

/** ImageMagick's "Raw profile type exif": a name line, a length line, then hex. */
function rawProfile(value: string): Uint8Array | undefined {
  const lines = value.split("\n").filter((l) => l.trim() !== "");
  if (lines.length < 3) return undefined;
  const hex = lines.slice(2).join("").replace(/\s+/g, "");
  if (hex.length % 2 || !/^[0-9a-fA-F]*$/.test(hex)) return undefined;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return out;
}

export async function readPng(b: Uint8Array, c: Collector): Promise<void> {
  const { chunks, trailer } = walk(b);
  for (const chunk of chunks) {
    const size = chunk.end - chunk.start;
    switch (chunk.type) {
      case "IHDR":
        if (chunk.data.length >= 8) {
          c.meta.width = u32be(chunk.data, 0);
          c.meta.height = u32be(chunk.data, 4);
        }
        break;
      case "eXIf":
        c.segment("exif", "eXIf", chunk.start, size);
        c.exif(chunk.data);
        break;
      case "iCCP":
        c.segment("icc", "iCCP", chunk.start, size);
        break;
      case "tIME":
        c.segment("time", "tIME", chunk.start, size);
        c.flag("date");
        break;
      case "tEXt":
      case "zTXt":
      case "iTXt": {
        const t = await readText(chunk);
        const key = t?.key.toLowerCase() ?? "";
        if (key === "xml:com.adobe.xmp" || key === "raw profile type xmp") {
          c.segment("xmp", chunk.type, chunk.start, size);
          if (t?.value) c.xmp(key === "xml:com.adobe.xmp" ? t.value : new TextDecoder().decode(rawProfile(t.value)));
          else c.flag("xmp");
          break;
        }
        if (key === "raw profile type exif" || key === "raw profile type app1") {
          c.segment("exif", chunk.type, chunk.start, size);
          const data = t?.value ? rawProfile(t.value) : undefined;
          if (data) c.exif(data);
          else c.flag("other");
          break;
        }
        if (key === "raw profile type iptc" || key === "raw profile type 8bim") {
          c.segment("iptc", chunk.type, chunk.start, size);
          c.flag("iptc");
          break;
        }
        c.segment("text", chunk.type, chunk.start, size);
        const value = t?.value?.trim();
        if (key === "author") {
          c.flag("author");
          if (value) c.meta.author ??= value;
        } else if (key === "software") {
          c.flag("software");
          if (value) c.meta.software ??= value;
        } else if (key === "creation time" || key.startsWith("date:")) {
          c.flag("date");
        } else if (key === "comment") {
          c.flag("comment");
          if (value) c.meta.comment ??= value;
        } else if (key === "copyright") {
          if (value) c.meta.copyright ??= value;
        } else if (key === "title" || key === "description") {
          c.flag("description");
        } else {
          c.flag("text");
          if (key.includes("gps")) c.flag("gps");
        }
        break;
      }
      default:
        if (!KEEP.has(chunk.type) && chunk.type !== "iCCP" && (chunk.type.charCodeAt(0) & 0x20) !== 0) {
          c.segment("other", chunk.type, chunk.start, size);
          c.flag("other");
        }
    }
  }
  if (trailer !== undefined) {
    c.segment("trailer", "trailer", trailer, b.length - trailer);
    c.flag("other");
  }
}

function makeChunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  writeU32be(out, 0, data.length);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
  out.set(data, 8);
  writeU32be(out, 8 + data.length, crc32(out, 4, 8 + data.length));
  return out;
}

export function stripPng(b: Uint8Array, policy: Policy): Uint8Array | undefined {
  const { chunks, trailer } = walk(b);
  const out: Uint8Array[] = [b.subarray(0, 8)];
  let changed = trailer !== undefined;
  let exifDone = false;
  for (const chunk of chunks) {
    const original = b.subarray(chunk.start, chunk.end);
    const critical = (chunk.type.charCodeAt(0) & 0x20) === 0;
    let keep = KEEP.has(chunk.type) || critical;
    if (chunk.type === "iCCP") keep = policy.icc;
    if (chunk.type === "tEXt" && policy.copyright && ascii(chunk.data, 0, 10) === "Copyright\0") keep = true;
    if (chunk.type === "eXIf") {
      keep = false;
      if (!exifDone) {
        exifDone = true;
        const tiff = rebuildExif(chunk.data, policy);
        const rebuilt = tiff && makeChunk("eXIf", tiff);
        if (rebuilt && sameBytes(rebuilt, original)) keep = true;
        else if (rebuilt) out.push(rebuilt);
      }
    }
    if (keep) out.push(original);
    else changed = true;
  }
  return changed ? concat(out) : undefined;
}

/** The compressed pixel data (all IDAT and fdAT chunk data), for tests. */
export function pngImageData(b: Uint8Array): Uint8Array {
  return concat(
    walk(b)
      .chunks.filter((c) => c.type === "IDAT" || c.type === "fdAT")
      .map((c) => c.data),
  );
}
