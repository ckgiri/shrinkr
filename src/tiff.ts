// TIFF / EXIF reader and a small writer. EXIF data is a TIFF structure: a header,
// then IFDs (image file directories) of 12-byte entries. Both byte orders are handled.

import { ascii, text } from "./bytes.js";

const TYPE_SIZE = [0, 1, 1, 2, 4, 8, 1, 1, 2, 4, 8, 4, 8, 4];
const MAX_ENTRIES = 1000;

export const TAG = {
  ImageDescription: 0x010e,
  Make: 0x010f,
  Model: 0x0110,
  Orientation: 0x0112,
  XResolution: 0x011a,
  YResolution: 0x011b,
  ResolutionUnit: 0x0128,
  Software: 0x0131,
  DateTime: 0x0132,
  Artist: 0x013b,
  HostComputer: 0x013c,
  DocumentName: 0x010d,
  YCbCrPositioning: 0x0213,
  Copyright: 0x8298,
  ExifIFD: 0x8769,
  GPSIFD: 0x8825,
  InteropIFD: 0xa005,
  DateTimeOriginal: 0x9003,
  DateTimeDigitized: 0x9004,
  OffsetTime: 0x9010,
  OffsetTimeOriginal: 0x9011,
  OffsetTimeDigitized: 0x9012,
  SubSecTime: 0x9290,
  SubSecTimeOriginal: 0x9291,
  SubSecTimeDigitized: 0x9292,
  MakerNote: 0x927c,
  UserComment: 0x9286,
  ImageUniqueID: 0xa420,
  CameraOwnerName: 0xa430,
  BodySerialNumber: 0xa431,
  LensMake: 0xa433,
  LensModel: 0xa434,
  LensSerialNumber: 0xa435,
  PixelXDimension: 0xa002,
  PixelYDimension: 0xa003,
  XPTitle: 0x9c9b,
  XPComment: 0x9c9c,
  XPAuthor: 0x9c9d,
  XPKeywords: 0x9c9e,
  XPSubject: 0x9c9f,
  JPEGInterchangeFormat: 0x0201,
} as const;

/** Exposure and lens settings: not private, kept by the "private" preset (and by `keep: ["camera"]`). */
export const CAMERA_IFD0_TAGS = new Set<number>([TAG.Make, TAG.Model]);
export const CAMERA_EXIF_TAGS = new Set<number>([
  0x829a, // ExposureTime
  0x829d, // FNumber
  0x8822, // ExposureProgram
  0x8827, // ISO
  0x8830, // SensitivityType
  0x9201, // ShutterSpeedValue
  0x9202, // ApertureValue
  0x9203, // BrightnessValue
  0x9204, // ExposureBiasValue
  0x9205, // MaxApertureValue
  0x9206, // SubjectDistance
  0x9207, // MeteringMode
  0x9208, // LightSource
  0x9209, // Flash
  0x920a, // FocalLength
  0xa402, // ExposureMode
  0xa403, // WhiteBalance
  0xa404, // DigitalZoomRatio
  0xa405, // FocalLengthIn35mmFilm
  0xa406, // SceneCaptureType
  0x9214, // SubjectArea
  0xa215, // ExposureIndex
  0xa217, // SensingMethod
  0xa300, // FileSource
  0xa301, // SceneType
  0xa401, // CustomRendered
  0xa407, // GainControl
  0xa408, // Contrast
  0xa409, // Saturation
  0xa40a, // Sharpness
  0xa40c, // SubjectDistanceRange
  0xa460, // CompositeImage
  0xa432, // LensSpecification
  TAG.LensMake,
  TAG.LensModel,
]);
/** Harmless image description tags, kept whenever an EXIF block is kept. */
export const BASIC_IFD0_TAGS = new Set<number>([TAG.XResolution, TAG.YResolution, TAG.ResolutionUnit, TAG.YCbCrPositioning]);
export const BASIC_EXIF_TAGS = new Set<number>([
  0x9000, // ExifVersion
  0x9101, // ComponentsConfiguration
  0xa000, // FlashpixVersion
  0xa001, // ColorSpace
  TAG.PixelXDimension,
  TAG.PixelYDimension,
]);
export const DATE_IFD0_TAGS = new Set<number>([TAG.DateTime]);
export const DATE_EXIF_TAGS = new Set<number>([
  TAG.DateTimeOriginal,
  TAG.DateTimeDigitized,
  TAG.OffsetTime,
  TAG.OffsetTimeOriginal,
  TAG.OffsetTimeDigitized,
  TAG.SubSecTime,
  TAG.SubSecTimeOriginal,
  TAG.SubSecTimeDigitized,
]);

export interface TiffEntry {
  tag: number;
  type: number;
  count: number;
  /** Offset of the value bytes inside the TIFF data. */
  at: number;
  size: number;
}

export type Ifd = Map<number, TiffEntry>;

export interface Tiff {
  data: Uint8Array;
  little: boolean;
  ifd0: Ifd;
  exif?: Ifd;
  gps?: Ifd;
  interop?: Ifd;
  ifd1?: Ifd;
}

class Reader {
  constructor(
    readonly data: Uint8Array,
    readonly little: boolean,
  ) {}
  u16(o: number): number {
    const b = this.data;
    return this.little ? b[o]! | (b[o + 1]! << 8) : (b[o]! << 8) | b[o + 1]!;
  }
  u32(o: number): number {
    const b = this.data;
    return this.little
      ? ((b[o + 3]! << 24) >>> 0) + ((b[o + 2]! << 16) | (b[o + 1]! << 8) | b[o]!)
      : ((b[o]! << 24) >>> 0) + ((b[o + 1]! << 16) | (b[o + 2]! << 8) | b[o + 3]!);
  }
  i32(o: number): number {
    return this.u32(o) | 0;
  }
}

/** Parses TIFF data (starting at the "II" or "MM" header). Returns undefined when it isn't valid TIFF. */
export function parseTiff(data: Uint8Array): Tiff | undefined {
  if (data.length < 8) return undefined;
  let little: boolean;
  if (data[0] === 0x49 && data[1] === 0x49) little = true;
  else if (data[0] === 0x4d && data[1] === 0x4d) little = false;
  else return undefined;
  const r = new Reader(data, little);
  if (r.u16(2) !== 42) return undefined;
  const seen = new Set<number>();

  const readIfd = (offset: number): { ifd: Ifd; next: number } | undefined => {
    if (offset < 8 || offset + 2 > data.length || seen.has(offset)) return undefined;
    seen.add(offset);
    const count = r.u16(offset);
    if (count > MAX_ENTRIES || offset + 2 + count * 12 > data.length) return undefined;
    const ifd: Ifd = new Map();
    for (let i = 0; i < count; i++) {
      const e = offset + 2 + i * 12;
      const tag = r.u16(e);
      const type = r.u16(e + 2);
      const n = r.u32(e + 4);
      const unit = TYPE_SIZE[type];
      if (!unit) continue;
      const size = unit * n;
      if (!Number.isSafeInteger(size)) continue;
      const at = size <= 4 ? e + 8 : r.u32(e + 8);
      if (at + size > data.length) continue;
      if (!ifd.has(tag)) ifd.set(tag, { tag, type, count: n, at, size });
    }
    const nextAt = offset + 2 + count * 12;
    const next = nextAt + 4 <= data.length ? r.u32(nextAt) : 0;
    return { ifd, next };
  };

  const first = readIfd(r.u32(4));
  if (!first) return undefined;
  const tiff: Tiff = { data, little, ifd0: first.ifd };
  const sub = (ifd: Ifd | undefined, tag: number): Ifd | undefined => {
    const entry = ifd?.get(tag);
    if (!entry || entry.size < 4) return undefined;
    return readIfd(r.u32(entry.at))?.ifd;
  };
  tiff.exif = sub(tiff.ifd0, TAG.ExifIFD);
  tiff.gps = sub(tiff.ifd0, TAG.GPSIFD);
  tiff.interop = sub(tiff.exif, TAG.InteropIFD);
  if (first.next) tiff.ifd1 = readIfd(first.next)?.ifd;
  return tiff;
}

export function readString(tiff: Tiff, entry: TiffEntry | undefined): string | undefined {
  if (!entry) return undefined;
  const bytes = tiff.data.subarray(entry.at, entry.at + entry.size);
  let value: string;
  if (entry.type === 2) {
    try {
      value = new TextDecoder("utf-8", { fatal: true }).decode(trimNul(bytes));
    } catch {
      value = ascii(trimNul(bytes), 0, bytes.length);
    }
  } else if (entry.type === 1 && entry.tag >= 0x9c9b && entry.tag <= 0x9c9f) {
    // Windows XP* tags: UTF-16LE in BYTE arrays.
    value = new TextDecoder("utf-16le").decode(bytes);
  } else if (entry.type === 7 && entry.tag === TAG.UserComment && bytes.length >= 8) {
    const code = ascii(bytes, 0, 8);
    const body = bytes.subarray(8);
    if (code.startsWith("UNICODE")) value = new TextDecoder(tiff.little ? "utf-16le" : "utf-16be").decode(body);
    else value = text(body);
  } else if (entry.type === 7) {
    value = text(bytes);
  } else {
    return undefined;
  }
  value = dropNuls(value).trim();
  return value || undefined;
}

function dropNuls(value: string): string {
  let end = value.length;
  while (end > 0 && value.charCodeAt(end - 1) === 0) end--;
  return value.slice(0, end);
}

function trimNul(bytes: Uint8Array): Uint8Array {
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return bytes.subarray(0, end);
}

/** Reads numeric values: integers, rationals (as numbers) and floats. */
export function readNumbers(tiff: Tiff, entry: TiffEntry | undefined, max = 16): number[] {
  if (!entry) return [];
  const r = new Reader(tiff.data, tiff.little);
  const view = new DataView(tiff.data.buffer, tiff.data.byteOffset, tiff.data.byteLength);
  const out: number[] = [];
  const n = Math.min(entry.count, max);
  for (let i = 0; i < n; i++) {
    switch (entry.type) {
      case 1:
      case 7:
        out.push(tiff.data[entry.at + i]!);
        break;
      case 6:
        out.push((tiff.data[entry.at + i]! << 24) >> 24);
        break;
      case 3:
        out.push(r.u16(entry.at + i * 2));
        break;
      case 8:
        out.push((r.u16(entry.at + i * 2) << 16) >> 16);
        break;
      case 4:
      case 13:
        out.push(r.u32(entry.at + i * 4));
        break;
      case 9:
        out.push(r.i32(entry.at + i * 4));
        break;
      case 5: {
        const den = r.u32(entry.at + i * 8 + 4);
        out.push(den === 0 ? NaN : r.u32(entry.at + i * 8) / den);
        break;
      }
      case 10: {
        const den = r.i32(entry.at + i * 8 + 4);
        out.push(den === 0 ? NaN : r.i32(entry.at + i * 8) / den);
        break;
      }
      case 11:
        out.push(view.getFloat32(entry.at + i * 4, tiff.little));
        break;
      case 12:
        out.push(view.getFloat64(entry.at + i * 8, tiff.little));
        break;
      default:
        return out;
    }
  }
  return out;
}

export function readNumber(tiff: Tiff, entry: TiffEntry | undefined): number | undefined {
  const value = readNumbers(tiff, entry, 1)[0];
  return value === undefined || Number.isNaN(value) ? undefined : value;
}

// ---------------------------------------------------------------- writing

/** An entry to write: the value bytes are already in the target byte order. */
export interface RawEntry {
  tag: number;
  type: number;
  count: number;
  value: Uint8Array;
}

export function copyEntry(tiff: Tiff, entry: TiffEntry): RawEntry {
  return { tag: entry.tag, type: entry.type, count: entry.count, value: tiff.data.slice(entry.at, entry.at + entry.size) };
}

export function shortEntry(tag: number, value: number, little: boolean): RawEntry {
  const bytes = little ? [value & 255, value >> 8] : [value >> 8, value & 255];
  return { tag, type: 3, count: 1, value: new Uint8Array(bytes) };
}

/** Builds TIFF data with IFD0 and, when given, an EXIF sub-IFD. No GPS IFD, no thumbnail. */
export function buildTiff(little: boolean, ifd0: RawEntry[], exif: RawEntry[]): Uint8Array {
  const entries0 = ifd0.filter((e) => e.tag !== TAG.ExifIFD);
  const hasExif = exif.length > 0;
  const placeholder: RawEntry = { tag: TAG.ExifIFD, type: 4, count: 1, value: new Uint8Array(4) };
  if (hasExif) entries0.push(placeholder);
  entries0.sort((a, b) => a.tag - b.tag);
  const sortedExif = [...exif].sort((a, b) => a.tag - b.tag);

  const ifdSize = (list: RawEntry[]): number => {
    let size = 2 + list.length * 12 + 4;
    for (const e of list) if (e.value.length > 4) size += e.value.length + (e.value.length & 1);
    return size;
  };
  const size0 = ifdSize(entries0);
  const exifAt = 8 + size0;
  const total = exifAt + (hasExif ? ifdSize(sortedExif) : 0);
  const out = new Uint8Array(total);
  const u16 = (o: number, v: number) => {
    if (little) {
      out[o] = v & 255;
      out[o + 1] = (v >> 8) & 255;
    } else {
      out[o] = (v >> 8) & 255;
      out[o + 1] = v & 255;
    }
  };
  const u32 = (o: number, v: number) => {
    if (little) {
      out[o] = v & 255;
      out[o + 1] = (v >>> 8) & 255;
      out[o + 2] = (v >>> 16) & 255;
      out[o + 3] = (v >>> 24) & 255;
    } else {
      out[o] = (v >>> 24) & 255;
      out[o + 1] = (v >>> 16) & 255;
      out[o + 2] = (v >>> 8) & 255;
      out[o + 3] = v & 255;
    }
  };
  out[0] = out[1] = little ? 0x49 : 0x4d;
  u16(2, 42);
  u32(4, 8);

  const writeIfd = (at: number, list: RawEntry[]) => {
    u16(at, list.length);
    let data = at + 2 + list.length * 12 + 4;
    list.forEach((e, i) => {
      const p = at + 2 + i * 12;
      u16(p, e.tag);
      u16(p + 2, e.type);
      u32(p + 4, e.count);
      if (e === placeholder) {
        u32(p + 8, exifAt);
      } else if (e.value.length <= 4) {
        out.set(e.value, p + 8);
      } else {
        u32(p + 8, data);
        out.set(e.value, data);
        data += e.value.length + (e.value.length & 1);
      }
    });
    u32(at + 2 + list.length * 12, 0);
  };
  writeIfd(8, entries0);
  if (hasExif) writeIfd(exifAt, sortedExif);
  return out;
}

/** The smallest valid TIFF: a header and an empty IFD0. Used to blank EXIF in place. */
export function emptyTiff(little: boolean, length: number): Uint8Array {
  const out = new Uint8Array(Math.max(length, 14));
  out[0] = out[1] = little ? 0x49 : 0x4d;
  if (little) {
    out[2] = 42;
    out[4] = 8;
  } else {
    out[3] = 42;
    out[7] = 8;
  }
  return out.subarray(0, Math.max(length, 14));
}
