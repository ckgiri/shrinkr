// HEIC, HEIF and AVIF: ISO base media files (boxes). Metadata is stored as items
// ("Exif", and "mime" items holding XMP) whose bytes the iloc box points to.
// Stripping overwrites those bytes in place, so no offset in the file changes.

import { ascii, startsWith, text, u16be, u32be } from "./bytes.js";
import type { Collector } from "./collect.js";
import { stripExifHeader } from "./collect.js";
import { corrupt } from "./errors.js";
import { rebuildExif, type Policy } from "./policy.js";
import { emptyTiff } from "./tiff.js";
import type { ImageFormat } from "./types.js";

interface Box {
  type: string;
  start: number;
  content: number;
  end: number;
}

const HEIC_BRANDS = new Set(["heic", "heix", "hevc", "hevx", "heim", "heis", "hevm", "hevs", "mif1", "msf1", "mif2"]);
const AVIF_BRANDS = new Set(["avif", "avis"]);

/** Reads the ftyp box. Returns "heic" or "avif", or undefined for other files. */
export function heifFormat(b: Uint8Array): ImageFormat | undefined {
  if (b.length < 16 || ascii(b, 4, 4) !== "ftyp") return undefined;
  const size = u32be(b, 0);
  if (size < 16 || size > Math.min(b.length, 4096)) return undefined;
  const brands = [ascii(b, 8, 4)];
  for (let p = 16; p + 4 <= size; p += 4) brands.push(ascii(b, p, 4));
  if (AVIF_BRANDS.has(brands[0]!)) return "avif";
  if (HEIC_BRANDS.has(brands[0]!) && brands[0] !== "mif1" && brands[0] !== "msf1") return "heic";
  if (brands.some((x) => AVIF_BRANDS.has(x))) return "avif";
  if (brands.some((x) => HEIC_BRANDS.has(x))) return "heic";
  return undefined;
}

function boxes(b: Uint8Array, from: number, to: number): Box[] {
  const out: Box[] = [];
  let pos = from;
  while (pos + 8 <= to) {
    if (out.length > 10_000) corrupt("Too many boxes.");
    let size = u32be(b, pos);
    const type = ascii(b, pos + 4, 4);
    let header = 8;
    if (size === 1) {
      if (pos + 16 > to) corrupt("HEIF box header is truncated.");
      size = u32be(b, pos + 8) * 2 ** 32 + u32be(b, pos + 12);
      header = 16;
    } else if (size === 0) {
      size = to - pos;
    }
    if (size < header || pos + size > to) corrupt(`HEIF box "${type}" at byte ${pos} runs past its parent.`);
    out.push({ type, start: pos, content: pos + header, end: pos + size });
    pos += size;
  }
  return out;
}

interface Extent {
  offset: number;
  length: number;
}

interface Item {
  id: number;
  type: string;
  contentType?: string;
  extents: Extent[];
}

interface HeifInfo {
  items: Item[];
  width?: number;
  height?: number;
}

function readUint(b: Uint8Array, at: number, size: number): number {
  if (size === 0) return 0;
  if (size === 4) return u32be(b, at);
  if (size === 8) return u32be(b, at) * 2 ** 32 + u32be(b, at + 4);
  if (size === 2) return u16be(b, at);
  return corrupt(`Unsupported HEIF field size ${size}.`);
}

function parse(b: Uint8Array): HeifInfo {
  const top = boxes(b, 0, b.length);
  const meta = top.find((x) => x.type === "meta");
  if (!meta) return { items: [] };
  const children = boxes(b, meta.content + 4, meta.end);
  const items = new Map<number, Item>();
  let idatStart = -1;
  let primary = -1;
  let ipco: Box | undefined;
  let ipma: Box | undefined;

  for (const box of children) {
    if (box.type === "idat") idatStart = box.content;
    if (box.type === "pitm") primary = b[box.content] === 0 ? u16be(b, box.content + 4) : u32be(b, box.content + 4);
    if (box.type === "iprp") {
      for (const child of boxes(b, box.content, box.end)) {
        if (child.type === "ipco") ipco = child;
        if (child.type === "ipma") ipma ??= child;
      }
    }
    if (box.type === "iinf") {
      const v = b[box.content]!;
      const first = box.content + 4 + (v === 0 ? 2 : 4);
      for (const infe of boxes(b, first, box.end)) {
        if (infe.type !== "infe") continue;
        const iv = b[infe.content]!;
        if (iv < 2) continue;
        let p = infe.content + 4;
        const id = iv === 2 ? u16be(b, p) : u32be(b, p);
        p += (iv === 2 ? 2 : 4) + 2;
        const type = ascii(b, p, 4);
        p += 4;
        const nameEnd = b.indexOf(0, p);
        const item: Item = items.get(id) ?? { id, type, extents: [] };
        item.type = type;
        if (type === "mime" && nameEnd >= 0 && nameEnd < infe.end) {
          const ctEnd = b.indexOf(0, nameEnd + 1);
          item.contentType = ascii(b, nameEnd + 1, (ctEnd < 0 || ctEnd > infe.end ? infe.end : ctEnd) - nameEnd - 1);
        }
        items.set(id, item);
      }
    }
  }

  const iloc = children.find((x) => x.type === "iloc");
  if (iloc) {
    const v = b[iloc.content]!;
    let p = iloc.content + 4;
    const offsetSize = b[p]! >> 4;
    const lengthSize = b[p]! & 15;
    const baseSize = b[p + 1]! >> 4;
    const indexSize = v === 1 || v === 2 ? b[p + 1]! & 15 : 0;
    p += 2;
    const count = v < 2 ? u16be(b, p) : u32be(b, p);
    p += v < 2 ? 2 : 4;
    for (let i = 0; i < count; i++) {
      if (p >= iloc.end) corrupt("HEIF iloc box is truncated.");
      const id = v < 2 ? u16be(b, p) : u32be(b, p);
      p += v < 2 ? 2 : 4;
      let method = 0;
      if (v === 1 || v === 2) {
        method = u16be(b, p) & 15;
        p += 2;
      }
      p += 2; // data_reference_index
      const base = readUint(b, p, baseSize);
      p += baseSize;
      const extentCount = u16be(b, p);
      p += 2;
      const extents: Extent[] = [];
      for (let e = 0; e < extentCount; e++) {
        p += indexSize;
        const offset = readUint(b, p, offsetSize);
        p += offsetSize;
        const length = readUint(b, p, lengthSize);
        p += lengthSize;
        if (p > iloc.end) corrupt("HEIF iloc box is truncated.");
        const origin = method === 1 ? idatStart : 0;
        if (method > 1 || origin < 0) continue;
        extents.push({ offset: origin + base + offset, length });
      }
      const item = items.get(id);
      if (item) item.extents = extents;
    }
  }

  const info: HeifInfo = { items: [...items.values()] };
  // Size of the primary image: its ispe property.
  if (ipco && ipma) {
    const props = boxes(b, ipco.content, ipco.end);
    const v = b[ipma.content]!;
    const flags = b[ipma.content + 3]! & 1;
    let p = ipma.content + 4;
    const count = u32be(b, p);
    p += 4;
    for (let i = 0; i < count && p < ipma.end; i++) {
      const id = v < 1 ? u16be(b, p) : u32be(b, p);
      p += v < 1 ? 2 : 4;
      const n = b[p++]!;
      for (let j = 0; j < n; j++) {
        const index = flags ? u16be(b, p) & 0x7fff : b[p]! & 0x7f;
        p += flags ? 2 : 1;
        const prop = props[index - 1];
        if (id === primary && prop?.type === "ispe" && prop.end - prop.content >= 12) {
          info.width = u32be(b, prop.content + 4);
          info.height = u32be(b, prop.content + 8);
        }
      }
    }
  }
  return info;
}

function isXmp(item: Item): boolean {
  return item.type === "mime" && (item.contentType ?? "").toLowerCase().includes("rdf+xml");
}

function payload(b: Uint8Array, item: Item): Uint8Array | undefined {
  let total = 0;
  for (const e of item.extents) {
    if (e.offset + e.length > b.length) corrupt(`HEIF item ${item.id} points past the end of the file.`);
    total += e.length;
  }
  if (total === 0 || total > 64 * 1024 * 1024) return undefined;
  const out = new Uint8Array(total);
  let at = 0;
  for (const e of item.extents) {
    out.set(b.subarray(e.offset, e.offset + e.length), at);
    at += e.length;
  }
  return out;
}

/** The TIFF data inside an Exif item: a 4-byte offset, then usually "Exif\0\0", then TIFF. */
function exifTiff(data: Uint8Array): Uint8Array {
  if (data.length < 4) return new Uint8Array(0);
  const skip = u32be(data, 0);
  if (4 + skip < data.length && (startsWith(data, 4 + skip, "MM") || startsWith(data, 4 + skip, "II"))) {
    return data.subarray(4 + skip);
  }
  return stripExifHeader(data.subarray(4));
}

export function readHeif(b: Uint8Array, c: Collector): void {
  const info = parse(b);
  if (info.width && info.height) {
    c.meta.width = info.width;
    c.meta.height = info.height;
  }
  for (const item of info.items) {
    const xmp = isXmp(item);
    if (item.type !== "Exif" && !xmp) continue;
    const data = payload(b, item);
    if (!data) continue;
    if (xmp) {
      c.segment("xmp", "XMP item", item.extents[0]!.offset, data.length);
      c.xmp(text(data));
    } else {
      c.segment("exif", "Exif item", item.extents[0]!.offset, data.length);
      c.exif(exifTiff(data));
    }
  }
}

const XMP_EMPTY_HEAD = '<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"></x:xmpmeta>';
const XMP_EMPTY_TAIL = '<?xpacket end="w"?>';

function blankXmp(length: number): Uint8Array {
  const out = new Uint8Array(length).fill(0x20);
  if (length >= XMP_EMPTY_HEAD.length + XMP_EMPTY_TAIL.length) {
    for (let i = 0; i < XMP_EMPTY_HEAD.length; i++) out[i] = XMP_EMPTY_HEAD.charCodeAt(i);
    const t = length - XMP_EMPTY_TAIL.length;
    for (let i = 0; i < XMP_EMPTY_TAIL.length; i++) out[t + i] = XMP_EMPTY_TAIL.charCodeAt(i);
  }
  return out;
}

function blankExif(data: Uint8Array, policy: Policy): Uint8Array {
  const out = new Uint8Array(data.length);
  const tiff = exifTiff(data);
  const little = tiff[0] === 0x49;
  const header = [0, 0, 0, 6, 0x45, 0x78, 0x69, 0x66, 0, 0]; // offset 6, "Exif\0\0"
  const rebuilt = tiff.length ? rebuildExif(tiff, policy) : undefined;
  if (rebuilt && header.length + rebuilt.length <= data.length) {
    out.set(header);
    out.set(rebuilt, header.length);
  } else if (data.length >= header.length + 14) {
    out.set(header);
    out.set(emptyTiff(little, 14), header.length);
  }
  return out;
}

export function stripHeif(b: Uint8Array, policy: Policy): Uint8Array | undefined {
  const info = parse(b);
  let result: Uint8Array | undefined;
  for (const item of info.items) {
    const xmp = isXmp(item);
    if (item.type !== "Exif" && !xmp) continue;
    const data = payload(b, item);
    if (!data) continue;
    const replacement = xmp ? blankXmp(data.length) : blankExif(data, policy);
    if (replacement.every((v, i) => v === data[i])) continue;
    result ??= b.slice();
    let at = 0;
    for (const e of item.extents) {
      result.set(replacement.subarray(at, at + e.length), e.offset);
      at += e.length;
    }
  }
  return result;
}
