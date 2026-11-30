// Turns EXIF, XMP and IPTC blocks into the fields of ImageMetadata.

import { ascii, u16be, u32be } from "./bytes.js";
import { parseTiff, readNumber, readNumbers, readString, TAG, type Tiff } from "./tiff.js";
import type { ImageFormat, ImageMetadata, MetadataSegment, PrivateDataKind, SegmentKind } from "./types.js";

export class Collector {
  readonly meta: ImageMetadata;
  private readonly found = new Set<PrivateDataKind>();

  constructor(format: ImageFormat, mimeType: string) {
    this.meta = { format, mimeType, hasPrivateData: false, privateData: [], segments: [] };
  }

  segment(kind: SegmentKind, name: string, offset: number, size: number): void {
    const s: MetadataSegment = { kind, name, offset, size };
    this.meta.segments.push(s);
  }

  flag(kind: PrivateDataKind): void {
    this.found.add(kind);
  }

  finish(): ImageMetadata {
    const order: PrivateDataKind[] = [
      "gps",
      "date",
      "serial",
      "unique-id",
      "author",
      "software",
      "comment",
      "description",
      "thumbnail",
      "maker-notes",
      "xmp",
      "iptc",
      "text",
      "other",
    ];
    this.meta.privateData = order.filter((k) => this.found.has(k));
    this.meta.hasPrivateData = this.meta.privateData.length > 0;
    const cam = this.meta.camera;
    if (cam && !cam.make && !cam.model && !cam.serial && !cam.lens) delete this.meta.camera;
    return this.meta;
  }

  camera(): NonNullable<ImageMetadata["camera"]> {
    return (this.meta.camera ??= {});
  }

  /** Reads an EXIF (TIFF) block. Accepts data with or without the "Exif\0\0" prefix. */
  exif(data: Uint8Array): Tiff | undefined {
    const tiff = parseTiff(stripExifHeader(data));
    if (!tiff) return undefined;
    const m = this.meta;
    const { ifd0, exif, gps } = tiff;
    const str = (ifd: typeof ifd0 | undefined, tag: number) => readString(tiff, ifd?.get(tag));

    const orientation = readNumber(tiff, ifd0.get(TAG.Orientation));
    if (orientation && orientation >= 1 && orientation <= 8 && m.orientation === undefined) m.orientation = orientation;

    const make = str(ifd0, TAG.Make);
    const model = str(ifd0, TAG.Model);
    if (make) this.camera().make ??= make;
    if (model) this.camera().model ??= model;
    const lens = str(exif, TAG.LensModel);
    if (lens) this.camera().lens ??= lens;
    const serial = str(exif, TAG.BodySerialNumber);
    if (serial) this.camera().serial ??= serial;
    if (exif?.has(TAG.BodySerialNumber) || exif?.has(TAG.LensSerialNumber)) this.flag("serial");
    if (exif?.has(TAG.ImageUniqueID)) this.flag("unique-id");

    const software = str(ifd0, TAG.Software);
    if (software) m.software ??= software;
    if (ifd0.has(TAG.Software) || ifd0.has(TAG.HostComputer)) this.flag("software");

    const author = str(ifd0, TAG.Artist) ?? str(exif, TAG.CameraOwnerName) ?? str(ifd0, TAG.XPAuthor);
    if (author) m.author ??= author;
    if (ifd0.has(TAG.Artist) || ifd0.has(TAG.XPAuthor) || exif?.has(TAG.CameraOwnerName)) this.flag("author");

    const copyright = str(ifd0, TAG.Copyright);
    if (copyright) m.copyright ??= copyright;

    const comment = str(exif, TAG.UserComment) ?? str(ifd0, TAG.XPComment);
    if (comment) m.comment ??= comment;
    if (exif?.has(TAG.UserComment) || ifd0.has(TAG.XPComment)) this.flag("comment");
    if ([TAG.ImageDescription, TAG.DocumentName, TAG.XPTitle, TAG.XPSubject, TAG.XPKeywords].some((t) => ifd0.has(t))) {
      this.flag("description");
    }
    if (exif?.has(TAG.MakerNote)) this.flag("maker-notes");
    if (tiff.ifd1 && tiff.ifd1.size > 0) this.flag("thumbnail");

    if (ifd0.has(TAG.DateTime) || exif?.has(TAG.DateTimeOriginal) || exif?.has(TAG.DateTimeDigitized)) this.flag("date");
    if (!m.takenAt) {
      const date =
        parseExifDate(str(exif, TAG.DateTimeOriginal), str(exif, TAG.OffsetTimeOriginal)) ??
        parseExifDate(str(exif, TAG.DateTimeDigitized), str(exif, TAG.OffsetTimeDigitized)) ??
        parseExifDate(str(ifd0, TAG.DateTime), str(exif, TAG.OffsetTime));
      if (date) m.takenAt = date;
    }

    if (!m.width) {
      const w = readNumber(tiff, exif?.get(TAG.PixelXDimension));
      const h = readNumber(tiff, exif?.get(TAG.PixelYDimension));
      if (w && h) {
        m.width = w;
        m.height = h;
      }
    }

    if (gps && [...gps.keys()].some((k) => k !== 0)) {
      this.flag("gps");
      if (!m.gps) {
        const lat = dms(readNumbers(tiff, gps.get(2), 3));
        const lon = dms(readNumbers(tiff, gps.get(4), 3));
        if (lat !== undefined && lon !== undefined) {
          const latRef = str(gps, 1)?.toUpperCase();
          const lonRef = str(gps, 3)?.toUpperCase();
          m.gps = {
            latitude: latRef === "S" ? -Math.abs(lat) : lat,
            longitude: lonRef === "W" ? -Math.abs(lon) : lon,
          };
          const alt = readNumber(tiff, gps.get(6));
          if (alt !== undefined && Number.isFinite(alt)) {
            const below = readNumbers(tiff, gps.get(5), 1)[0] === 1;
            m.gps.altitude = below ? -alt : alt;
          }
        }
      }
    }
    return tiff;
  }

  /** Reads an XMP packet. */
  xmp(xml: string): void {
    // An empty packet (no RDF inside) holds nothing.
    if (!xml.includes("rdf:RDF") && !xml.includes("rdf:Description")) return;
    this.flag("xmp");
    const m = this.meta;
    if (!m.gps) {
      const lat = xmpCoord(xmpValue(xml, "exif:GPSLatitude"));
      const lon = xmpCoord(xmpValue(xml, "exif:GPSLongitude"));
      if (lat !== undefined && lon !== undefined) {
        m.gps = { latitude: lat, longitude: lon };
        const alt = rational(xmpValue(xml, "exif:GPSAltitude"));
        if (alt !== undefined) m.gps.altitude = xmpValue(xml, "exif:GPSAltitudeRef") === "1" ? -alt : alt;
      }
    }
    if (!m.takenAt) {
      const d =
        xmpValue(xml, "exif:DateTimeOriginal") ??
        xmpValue(xml, "photoshop:DateCreated") ??
        xmpValue(xml, "xmp:CreateDate");
      const date = d ? parseIsoDate(d) : undefined;
      if (date) m.takenAt = date;
    }
    const make = xmpValue(xml, "tiff:Make");
    const model = xmpValue(xml, "tiff:Model");
    const serial = xmpValue(xml, "exifEX:BodySerialNumber") ?? xmpValue(xml, "aux:SerialNumber");
    const lens = xmpValue(xml, "exifEX:LensModel") ?? xmpValue(xml, "aux:Lens");
    if (make) this.camera().make ??= make;
    if (model) this.camera().model ??= model;
    if (serial) this.camera().serial ??= serial;
    if (lens) this.camera().lens ??= lens;
    const tool = xmpValue(xml, "xmp:CreatorTool");
    if (tool) m.software ??= tool;
    const creator = xmpValue(xml, "dc:creator");
    if (creator) m.author ??= creator;
    const rights = xmpValue(xml, "dc:rights");
    if (rights) m.copyright ??= rights;
  }

  /** Reads Photoshop image resources (JPEG APP13), with the IPTC block inside. */
  photoshop(data: Uint8Array): void {
    let at = 0;
    for (let guard = 0; guard < 10_000 && at + 12 <= data.length; guard++) {
      if (ascii(data, at, 4) !== "8BIM") break;
      const id = u16be(data, at + 4);
      const nameLength = data[at + 6]!;
      let p = at + 6 + 1 + nameLength;
      if (p % 2) p++;
      if (p + 4 > data.length) break;
      const size = u32be(data, p);
      const start = p + 4;
      if (start + size > data.length) break;
      if (id === 0x0404) this.iptc(data.subarray(start, start + size));
      if (id === 0x0409 || id === 0x040c) this.flag("thumbnail");
      at = start + size + (size % 2);
    }
  }

  iptc(data: Uint8Array): void {
    if (data.length === 0) return;
    this.flag("iptc");
    const m = this.meta;
    let at = 0;
    for (let guard = 0; guard < 10_000 && at + 5 <= data.length; guard++) {
      if (data[at] !== 0x1c) break;
      const record = data[at + 1]!;
      const dataset = data[at + 2]!;
      const size = u16be(data, at + 3);
      if (size & 0x8000) break; // extended sizes: not used for text fields
      const value = data.subarray(at + 5, at + 5 + size);
      at += 5 + size;
      if (record !== 2) continue;
      const v = new TextDecoder("utf-8").decode(value).trim();
      if (!v) continue;
      if (dataset === 80) m.author ??= v;
      else if (dataset === 116) m.copyright ??= v;
      else if (dataset === 120) m.comment ??= v;
      else if (dataset === 55 && !m.takenAt && /^\d{8}$/.test(v)) {
        const d = new Date(Number(v.slice(0, 4)), Number(v.slice(4, 6)) - 1, Number(v.slice(6, 8)));
        if (!Number.isNaN(d.getTime())) m.takenAt = d;
      }
    }
  }
}

export function stripExifHeader(data: Uint8Array): Uint8Array {
  if (data.length >= 6 && ascii(data, 0, 4) === "Exif" && data[4] === 0 && (data[5] === 0 || data[5] === 0xff)) {
    return data.subarray(6);
  }
  return data;
}

function dms(parts: number[]): number | undefined {
  if (parts.length === 0 || parts.some((p) => !Number.isFinite(p))) return undefined;
  const [d = 0, m = 0, s = 0] = parts;
  return d + m / 60 + s / 3600;
}

/** "2024:05:01 13:45:10" with an optional "+05:30" offset. Read as local time without an offset. */
export function parseExifDate(value: string | undefined, offset?: string): Date | undefined {
  if (!value) return undefined;
  const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(value);
  if (!m) return undefined;
  const [, y, mo, d, h, mi, s] = m.map(Number) as [number, number, number, number, number, number, number];
  if (!y || !mo || !d) return undefined;
  let date: Date;
  const off = offset ? /^([+-])(\d{2}):(\d{2})$/.exec(offset.trim()) : null;
  if (off) {
    const sign = off[1] === "-" ? -1 : 1;
    const minutes = sign * (Number(off[2]) * 60 + Number(off[3]));
    date = new Date(Date.UTC(y, mo - 1, d, h, mi, s) - minutes * 60_000);
  } else {
    date = new Date(y, mo - 1, d, h, mi, s);
  }
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function parseIsoDate(value: string): Date | undefined {
  const v = value.trim();
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2})(?::(\d{2}))?(\.\d+)?(Z|[+-]\d{2}:?\d{2})?)?$/.exec(v);
  if (!m) return undefined;
  const date = m[8]
    ? new Date(v)
    : new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4] ?? 0), Number(m[5] ?? 0), Number(m[6] ?? 0));
  return Number.isNaN(date.getTime()) ? undefined : date;
}

function rational(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const [a, b] = value.split("/");
  const n = Number(a);
  const d = b === undefined ? 1 : Number(b);
  const r = n / d;
  return Number.isFinite(r) ? r : undefined;
}

/** XMP GPS coordinates: "37,46.494N" or "37,46,29.64N". */
function xmpCoord(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const v = value.trim();
  const ref = v.slice(-1).toUpperCase();
  const body = "NSEW".includes(ref) ? v.slice(0, -1) : v;
  const parts = body.split(",").map((p) => Number(p.trim()));
  if (parts.length === 0 || parts.length > 3 || parts.some((p) => !Number.isFinite(p))) return undefined;
  const [d = 0, m = 0, s = 0] = parts;
  const deg = d + m / 60 + s / 3600;
  return ref === "S" || ref === "W" ? -deg : deg;
}

/**
 * Finds a property in an XMP packet, as an attribute (`name="v"`) or an element
 * (`<name>v</name>`, or the first `rdf:li` inside it). Plain string scanning, no regex backtracking.
 */
export function xmpValue(xml: string, name: string): string | undefined {
  let from = 0;
  for (let guard = 0; guard < 1000; guard++) {
    const at = xml.indexOf(name, from);
    if (at < 0) return undefined;
    from = at + name.length;
    const before = xml.charCodeAt(at - 1);
    const after = xml.charCodeAt(from);
    // Attribute form: preceded by whitespace, followed by optional spaces and "=".
    if (before === 32 || before === 9 || before === 10 || before === 13) {
      let p = from;
      while (xml.charCodeAt(p) === 32) p++;
      if (xml.charCodeAt(p) !== 61) continue; // "="
      p++;
      while (xml.charCodeAt(p) === 32) p++;
      const quote = xml[p];
      if (quote !== '"' && quote !== "'") continue;
      const end = xml.indexOf(quote, p + 1);
      if (end < 0) return undefined;
      return decodeEntities(xml.slice(p + 1, end)).trim() || undefined;
    }
    // Element form.
    if (before === 60 && (after === 62 || after === 32 || after === 10 || after === 13 || after === 9)) {
      const open = xml.indexOf(">", from);
      if (open < 0) return undefined;
      if (xml.charCodeAt(open - 1) === 47) continue; // self-closing
      const close = xml.indexOf("</" + name, open);
      if (close < 0) return undefined;
      let inner = xml.slice(open + 1, close);
      const li = inner.indexOf("<rdf:li");
      if (li >= 0) {
        const s = inner.indexOf(">", li);
        const e = inner.indexOf("</rdf:li", s);
        if (s >= 0 && e > s) inner = inner.slice(s + 1, e);
      }
      if (inner.includes("<")) continue;
      return decodeEntities(inner).trim() || undefined;
    }
  }
  return undefined;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Math.min(Number(n), 0x10ffff)))
    .replace(/&amp;/g, "&");
}
