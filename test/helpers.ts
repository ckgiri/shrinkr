/* eslint-disable @typescript-eslint/no-explicit-any */
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { deflateSync } from "node:zlib";
import jpeg from "jpeg-js";
import { PNG } from "pngjs";

const require = createRequire(import.meta.url);
// piexifjs has no types.
export const piexif = require("piexifjs") as {
  dump(obj: Record<string, Record<number, unknown>>): string;
  insert(exif: string, jpeg: string): string;
  load(jpeg: string): Record<string, Record<number, unknown>>;
  ImageIFD: Record<string, any>;
  ExifIFD: Record<string, any>;
  GPSIFD: Record<string, any>;
  GPSHelper: { degToDmsRational(deg: number): number[][] };
};

export const fixture = (name: string): Uint8Array => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)));

const latin1 = (b: Uint8Array) => Buffer.from(b).toString("latin1");
const fromLatin1 = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));
export const bytes = (s: string) => new Uint8Array(Buffer.from(s, "utf8"));
const NUL = String.fromCharCode(0);
export { NUL };

export function concat(...parts: (Uint8Array | number[])[]): Uint8Array {
  return new Uint8Array(Buffer.concat(parts.map((p) => Buffer.from(p))));
}

/** A real baseline JPEG with a gradient, made by jpeg-js. */
export function makeJpeg(width = 32, height = 24): Uint8Array {
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      data[i] = (x * 255) / width;
      data[i + 1] = (y * 255) / height;
      data[i + 2] = 128;
      data[i + 3] = 255;
    }
  }
  return new Uint8Array(jpeg.encode({ data, width, height }, 90).data);
}

export function decodeJpeg(b: Uint8Array): { width: number; height: number } {
  const img = jpeg.decode(Buffer.from(b), { useTArray: true });
  return { width: img.width, height: img.height };
}

export const GPS = { latitude: 37.7749, longitude: -122.4194, altitude: 15.5 };

/** EXIF with GPS, dates, camera, serial and orientation, inserted by piexifjs (big-endian TIFF). */
export function jpegWithPiexif(orientation = 6): Uint8Array {
  const zeroth: Record<number, unknown> = {
    [piexif.ImageIFD.Make]: "Apple",
    [piexif.ImageIFD.Model]: "iPhone 15 Pro",
    [piexif.ImageIFD.Orientation]: orientation,
    [piexif.ImageIFD.Software]: "17.4.1",
    [piexif.ImageIFD.DateTime]: "2024:05:01 13:45:10",
    [piexif.ImageIFD.Artist]: "Jane Doe",
    [piexif.ImageIFD.Copyright]: "(c) Jane Doe",
    [piexif.ImageIFD.XResolution]: [72, 1],
    [piexif.ImageIFD.YResolution]: [72, 1],
    [piexif.ImageIFD.ResolutionUnit]: 2,
  };
  const exif: Record<number, unknown> = {
    [piexif.ExifIFD.DateTimeOriginal]: "2024:05:01 13:45:10",
    [piexif.ExifIFD.BodySerialNumber]: "SN123456789",
    [piexif.ExifIFD.LensModel]: "iPhone 15 Pro back camera",
    [piexif.ExifIFD.FNumber]: [178, 100],
    [piexif.ExifIFD.ISOSpeedRatings]: 64,
    [piexif.ExifIFD.ExposureTime]: [1, 120],
  };
  const gps: Record<number, unknown> = {
    [piexif.GPSIFD.GPSVersionID]: [2, 3, 0, 0],
    [piexif.GPSIFD.GPSLatitudeRef]: "N",
    [piexif.GPSIFD.GPSLatitude]: piexif.GPSHelper.degToDmsRational(GPS.latitude),
    [piexif.GPSIFD.GPSLongitudeRef]: "W",
    [piexif.GPSIFD.GPSLongitude]: piexif.GPSHelper.degToDmsRational(Math.abs(GPS.longitude)),
    [piexif.GPSIFD.GPSAltitudeRef]: 0,
    [piexif.GPSIFD.GPSAltitude]: [155, 10],
  };
  const str = piexif.dump({ "0th": zeroth, Exif: exif, GPS: gps });
  return fromLatin1(piexif.insert(str, latin1(makeJpeg())));
}

// ---------------------------------------------------------------- hand-built little-endian TIFF

type Value = { type: number; count: number; data: number[] };
const le16 = (v: number) => [v & 255, (v >> 8) & 255];
const le32 = (v: number) => [v & 255, (v >>> 8) & 255, (v >>> 16) & 255, (v >>> 24) & 255];
const asciiValue = (s: string): Value => ({ type: 2, count: s.length + 1, data: [...Buffer.from(s + NUL, "latin1")] });
const shortValue = (v: number): Value => ({ type: 3, count: 1, data: le16(v) });
const rationals = (pairs: [number, number][]): Value => ({ type: 5, count: pairs.length, data: pairs.flatMap(([n, d]) => [...le32(n), ...le32(d)]) });

/** A little-endian ("II") EXIF block with IFD0, an EXIF IFD, a GPS IFD and an IFD1 thumbnail pointer. */
export function littleEndianExif(): Uint8Array {
  // Layout: header (8) | IFD0 | EXIF IFD | GPS IFD | IFD1 | data area
  const ifd0: [number, Value][] = [
    [0x010f, asciiValue("Google")],
    [0x0110, asciiValue("Pixel 8")],
    [0x0112, shortValue(3)],
    [0x0131, asciiValue("HDR+ 1.0")],
    [0x0132, asciiValue("2023:12:24 08:30:00")],
  ];
  const exif: [number, Value][] = [
    [0x9003, asciiValue("2023:12:24 08:30:00")],
    [0x9011, asciiValue("-05:00")],
    [0xa431, asciiValue("PX-998877")],
    [0x829d, rationals([[185, 100]])],
  ];
  const gps: [number, Value][] = [
    [1, asciiValue("S")],
    [2, rationals([[33, 1], [52, 1], [1234, 100]])],
    [3, asciiValue("E")],
    [4, rationals([[151, 1], [12, 1], [3456, 100]])],
    [5, { type: 1, count: 1, data: [1] }],
    [6, rationals([[25, 1]])],
  ];
  const ifd1: [number, Value][] = [[0x0103, shortValue(6)]];
  const ifdSize = (n: number) => 2 + n * 12 + 4;
  const ifd0At = 8;
  const exifAt = ifd0At + ifdSize(ifd0.length + 2);
  const gpsAt = exifAt + ifdSize(exif.length);
  const ifd1At = gpsAt + ifdSize(gps.length);
  let dataAt = ifd1At + ifdSize(ifd1.length);
  const out: number[] = [0x49, 0x49, ...le16(42), ...le32(ifd0At)];
  const extra: number[] = [];
  const writeIfd = (entries: [number, Value][], next: number) => {
    entries.sort((a, b) => a[0] - b[0]);
    out.push(...le16(entries.length));
    for (const [tag, v] of entries) {
      out.push(...le16(tag), ...le16(v.type), ...le32(v.count));
      if (v.data.length <= 4) out.push(...v.data, ...new Array(4 - v.data.length).fill(0));
      else {
        out.push(...le32(dataAt));
        extra.push(...v.data);
        if (v.data.length % 2) extra.push(0);
        dataAt += v.data.length + (v.data.length % 2);
      }
    }
    out.push(...le32(next));
  };
  writeIfd([...ifd0, [0x8769, { type: 4, count: 1, data: le32(exifAt) }], [0x8825, { type: 4, count: 1, data: le32(gpsAt) }]], ifd1At);
  writeIfd(exif, 0);
  writeIfd(gps, 0);
  writeIfd(ifd1, 0);
  return new Uint8Array([...out, ...extra]);
}

/** A JPEG segment: FF marker, length, payload. */
export function segment(marker: number, payload: Uint8Array | number[]): Uint8Array {
  const p = Buffer.from(payload);
  return concat([0xff, marker, (p.length + 2) >> 8, (p.length + 2) & 255], p);
}

/** Inserts segments right after SOI and APP0 (if any). */
export function insertSegments(jpg: Uint8Array, ...segments: Uint8Array[]): Uint8Array {
  let at = 2;
  if (jpg[2] === 0xff && jpg[3] === 0xe0) at = 4 + ((jpg[4]! << 8) | jpg[5]!);
  return concat(jpg.subarray(0, at), ...segments, jpg.subarray(at));
}

export function exifSegment(tiff: Uint8Array): Uint8Array {
  return segment(0xe1, concat(bytes("Exif" + NUL + NUL), tiff));
}

export const XMP = `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>
<x:xmpmeta xmlns:x="adobe:ns:meta/">
 <rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">
  <rdf:Description rdf:about=""
    xmlns:exif="http://ns.adobe.com/exif/1.0/"
    xmlns:tiff="http://ns.adobe.com/tiff/1.0/"
    xmlns:xmp="http://ns.adobe.com/xap/1.0/"
    xmlns:aux="http://ns.adobe.com/exif/1.0/aux/"
    exif:GPSLatitude="48,51.5022N"
    exif:GPSLongitude="2,17.7348E"
    exif:GPSAltitude="350/10"
    exif:DateTimeOriginal="2022-07-14T21:15:00+02:00"
    tiff:Make="Canon"
    tiff:Model="Canon EOS R5"
    aux:SerialNumber="CN-0042"
    xmp:CreatorTool="Lightroom">
   <dc:creator xmlns:dc="http://purl.org/dc/elements/1.1/"><rdf:Seq><rdf:li>Ana Photographer</rdf:li></rdf:Seq></dc:creator>
  </rdf:Description>
 </rdf:RDF>
</x:xmpmeta>
<?xpacket end="w"?>`;

export function xmpSegment(xml = XMP): Uint8Array {
  return segment(0xe1, concat(bytes("http://ns.adobe.com/xap/1.0/" + NUL), bytes(xml)));
}

/** APP13 with a Photoshop IPTC block: by-line, city, copyright. */
export function iptcSegment(): Uint8Array {
  const ds = (n: number, v: string) => {
    const b = Buffer.from(v, "utf8");
    return [0x1c, 2, n, b.length >> 8, b.length & 255, ...b];
  };
  const iptc = [...ds(80, "John Reporter"), ...ds(90, "Springfield"), ...ds(116, "(c) News Co")];
  const resource = [...Buffer.from("8BIM"), 0x04, 0x04, 0, 0, ...[0, 0, iptc.length >> 8, iptc.length & 255], ...iptc];
  if (iptc.length % 2) resource.push(0);
  return segment(0xed, concat(bytes("Photoshop 3.0" + NUL), resource));
}

export function comSegment(text: string): Uint8Array {
  return segment(0xfe, bytes(text));
}

/** A small, structurally valid ICC profile header (128 bytes + empty tag table). */
export function fakeIcc(): Uint8Array {
  const p = new Uint8Array(132);
  p.set([0, 0, 0, 132], 0);
  p.set(Buffer.from("mntr"), 12);
  p.set(Buffer.from("RGB "), 16);
  p.set(Buffer.from("XYZ "), 20);
  p.set(Buffer.from("acsp"), 36);
  return p;
}

export function iccSegment(): Uint8Array {
  return segment(0xe2, concat(bytes("ICC_PROFILE" + NUL), [1, 1], fakeIcc()));
}

// ---------------------------------------------------------------- PNG

let crcTable: number[] | undefined;
export function crc(b: Uint8Array): number {
  crcTable ??= Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  let c = 0xffffffff;
  for (const v of b) c = crcTable[(c ^ v) & 255]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

export function pngChunk(type: string, data: Uint8Array | number[]): Uint8Array {
  const d = Buffer.from(data);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(d.length, 0);
  head.write(type, 4, "latin1");
  const body = Buffer.concat([head.subarray(4), d]);
  const tail = Buffer.alloc(4);
  tail.writeUInt32BE(crc(body), 0);
  return concat(head, d, tail);
}

export function makePng(width = 16, height = 12): Uint8Array {
  const png = new PNG({ width, height });
  for (let i = 0; i < width * height; i++) {
    png.data[i * 4] = i % 256;
    png.data[i * 4 + 1] = 100;
    png.data[i * 4 + 2] = 200;
    png.data[i * 4 + 3] = 255;
  }
  return new Uint8Array(PNG.sync.write(png));
}

/** Inserts chunks right after IHDR. */
export function insertPngChunks(png: Uint8Array, ...chunks: Uint8Array[]): Uint8Array {
  const at = 8 + 12 + 13;
  return concat(png.subarray(0, at), ...chunks, png.subarray(at));
}

export function decodePng(b: Uint8Array): { width: number; height: number } {
  const png = PNG.sync.read(Buffer.from(b));
  return { width: png.width, height: png.height };
}

export const zlib = (s: string | Uint8Array) => new Uint8Array(deflateSync(typeof s === "string" ? Buffer.from(s, "latin1") : Buffer.from(s)));

// ---------------------------------------------------------------- WebP

export function riffChunk(fourcc: string, data: Uint8Array | number[]): Uint8Array {
  const d = Buffer.from(data);
  const head = Buffer.alloc(8);
  head.write(fourcc, 0, "latin1");
  head.writeUInt32LE(d.length, 4);
  return concat(head, d, d.length % 2 ? [0] : []);
}

export function webpChunks(b: Uint8Array): { fourcc: string; data: Uint8Array }[] {
  const out: { fourcc: string; data: Uint8Array }[] = [];
  let p = 12;
  while (p + 8 <= b.length) {
    const fourcc = Buffer.from(b.subarray(p, p + 4)).toString("latin1");
    const size = Buffer.from(b.subarray(p + 4, p + 8)).readUInt32LE(0);
    out.push({ fourcc, data: b.subarray(p + 8, p + 8 + size) });
    p += 8 + size + (size & 1);
  }
  return out;
}

/** Rebuilds a WebP from chunks, fixing the RIFF size and the VP8X flags. */
export function buildWebp(chunks: { fourcc: string; data: Uint8Array }[]): Uint8Array {
  const vp8x = chunks.find((c) => c.fourcc === "VP8X");
  if (vp8x) {
    const d = new Uint8Array(vp8x.data);
    let flags = d[0]! & ~(0x20 | 0x08 | 0x04);
    if (chunks.some((c) => c.fourcc === "ICCP")) flags |= 0x20;
    if (chunks.some((c) => c.fourcc === "EXIF")) flags |= 0x08;
    if (chunks.some((c) => c.fourcc === "XMP ")) flags |= 0x04;
    d[0] = flags;
    vp8x.data = d;
  }
  const body = concat(...chunks.map((c) => riffChunk(c.fourcc, c.data)));
  const head = Buffer.alloc(12);
  head.write("RIFF", 0, "latin1");
  head.writeUInt32LE(body.length + 4, 4);
  head.write("WEBP", 8, "latin1");
  return concat(head, body);
}

/** Adds EXIF and XMP chunks to a WebP fixture. */
export function webpWithMetadata(name: string, exif: Uint8Array, xmp = XMP): Uint8Array {
  const chunks = webpChunks(fixture(name));
  chunks.push({ fourcc: "EXIF", data: exif }, { fourcc: "XMP ", data: bytes(xmp) });
  return buildWebp(chunks);
}

// ---------------------------------------------------------------- HEIC (synthetic container)

const be32 = (v: number) => [(v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255];
const be16 = (v: number) => [(v >> 8) & 255, v & 255];
function box(type: string, ...content: (Uint8Array | number[])[]): Uint8Array {
  const body = concat(...content);
  return concat(be32(body.length + 8), [...Buffer.from(type, "latin1")], body);
}
const full = (version: number, flags = 0) => [version, (flags >> 16) & 255, (flags >> 8) & 255, flags & 255];

/**
 * A HEIC-shaped file: ftyp, meta (iinf, iloc, iprp with ispe) and mdat holding a fake
 * image item, an Exif item and an XMP item. Not decodable, but laid out like iPhone files.
 */
export function makeHeic(tiff: Uint8Array, xmp = XMP, brand = "heic"): Uint8Array {
  const exifPayload = concat(be32(6), bytes("Exif" + NUL + NUL), tiff);
  const xmpPayload = bytes(xmp);
  const image = new Uint8Array(64).fill(0xaa);
  const ftyp = box("ftyp", [...Buffer.from(brand)], be32(0), [...Buffer.from("mif1"), ...Buffer.from(brand)]);
  const metaFor = (offsets: number[]) => {
    const infe = (id: number, type: string, ct?: string) =>
      box("infe", full(2), be16(id), be16(0), [...Buffer.from(type)], bytes(NUL), ct ? bytes(ct + NUL) : []);
    const iinf = box("iinf", full(0), be16(3), infe(1, "hvc1"), infe(2, "Exif"), infe(3, "mime", "application/rdf+xml"));
    const lengths = [image.length, exifPayload.length, xmpPayload.length];
    const items = [1, 2, 3].flatMap((id, i) => [...be16(id), ...be16(0), ...be16(1), ...be32(offsets[i]!), ...be32(lengths[i]!)]);
    const iloc = box("iloc", full(0), [0x44, 0x00], be16(3), items);
    const ispe = box("ispe", full(0), be32(4032), be32(3024));
    const ipco = box("ipco", ispe);
    const ipma = box("ipma", full(0), be32(1), be16(1), [1], [0x81]);
    const iprp = box("iprp", ipco, ipma);
    const hdlr = box("hdlr", full(0), be32(0), [...Buffer.from("pict")], new Array(12).fill(0), [0]);
    const pitm = box("pitm", full(0), be16(1));
    return box("meta", full(0), hdlr, pitm, iinf, iloc, iprp);
  };
  const metaSize = metaFor([0, 0, 0]).length;
  const mdatData = ftyp.length + metaSize + 8;
  const offsets = [mdatData, mdatData + image.length, mdatData + image.length + exifPayload.length];
  const meta = metaFor(offsets);
  const mdat = box("mdat", image, exifPayload, xmpPayload);
  return concat(ftyp, meta, mdat);
}
