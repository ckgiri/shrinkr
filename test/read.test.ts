import exifr from "exifr";
import { describe, expect, it } from "vitest";
import { detectFormat, hasPrivateData, readMetadata, ShrinkrError } from "../src/index.js";
import {
  bytes,
  comSegment,
  concat,
  exifSegment,
  fixture,
  GPS,
  iccSegment,
  insertPngChunks,
  insertSegments,
  iptcSegment,
  jpegWithPiexif,
  littleEndianExif,
  makeHeic,
  makeJpeg,
  makePng,
  NUL,
  pngChunk,
  webpWithMetadata,
  XMP,
  xmpSegment,
  zlib,
} from "./helpers.js";

describe("readMetadata: JPEG", () => {
  it("reads big-endian EXIF with GPS, dates, camera and orientation, matching exifr", async () => {
    const jpg = jpegWithPiexif(6);
    const meta = await readMetadata(jpg);
    const ref = await exifr.parse(Buffer.from(jpg), { gps: true, translateValues: false });

    expect(meta.format).toBe("jpeg");
    expect(meta.mimeType).toBe("image/jpeg");
    expect(meta.width).toBe(32);
    expect(meta.height).toBe(24);
    expect(meta.orientation).toBe(6);
    expect(meta.orientation).toBe(ref.Orientation);
    expect(meta.gps?.latitude).toBeCloseTo(ref.latitude, 6);
    expect(meta.gps?.longitude).toBeCloseTo(ref.longitude, 6);
    expect(meta.gps?.latitude).toBeCloseTo(GPS.latitude, 3);
    expect(meta.gps?.longitude).toBeCloseTo(GPS.longitude, 3);
    expect(meta.gps?.altitude).toBeCloseTo(15.5, 5);
    expect(meta.gps?.altitude).toBeCloseTo(ref.GPSAltitude, 5);
    expect(meta.takenAt?.getTime()).toBe(ref.DateTimeOriginal.getTime());
    expect(meta.camera).toEqual({ make: "Apple", model: "iPhone 15 Pro", serial: "SN123456789", lens: "iPhone 15 Pro back camera" });
    expect(meta.camera?.make).toBe(ref.Make);
    expect(meta.camera?.serial).toBe(ref.SerialNumber);
    expect(meta.software).toBe("17.4.1");
    expect(meta.author).toBe("Jane Doe");
    expect(meta.copyright).toBe("(c) Jane Doe");
    expect(meta.hasPrivateData).toBe(true);
    expect(meta.privateData).toEqual(["gps", "date", "serial", "author", "software"]);
    expect(meta.segments.map((s) => s.kind)).toEqual(["exif", "jfif"]);
  });

  it("reads little-endian EXIF: southern and eastern hemispheres, altitude below sea level, time zone", async () => {
    const jpg = insertSegments(makeJpeg(), exifSegment(littleEndianExif()));
    const meta = await readMetadata(jpg);
    const ref = await exifr.parse(Buffer.from(jpg), { gps: true });

    expect(meta.gps?.latitude).toBeCloseTo(ref.latitude, 8);
    expect(meta.gps?.longitude).toBeCloseTo(ref.longitude, 8);
    expect(meta.gps!.latitude).toBeLessThan(0);
    expect(meta.gps!.longitude).toBeGreaterThan(0);
    expect(meta.gps?.latitude).toBeCloseTo(-(33 + 52 / 60 + 12.34 / 3600), 8);
    expect(meta.gps?.altitude).toBe(-25);
    expect(meta.orientation).toBe(3);
    expect(meta.camera).toEqual({ make: "Google", model: "Pixel 8", serial: "PX-998877" });
    // 08:30 at UTC-5 is 13:30 UTC.
    expect(meta.takenAt?.toISOString()).toBe("2023-12-24T13:30:00.000Z");
    expect(meta.privateData).toEqual(expect.arrayContaining(["gps", "date", "serial", "software", "thumbnail"]));
  });

  it("reads XMP: GPS, date, camera, serial, creator", async () => {
    const jpg = insertSegments(makeJpeg(), xmpSegment());
    const meta = await readMetadata(jpg);
    const ref = await exifr.parse(Buffer.from(jpg), { xmp: true, gps: true });
    expect(meta.gps?.latitude).toBeCloseTo(48 + 51.5022 / 60, 8);
    expect(meta.gps?.longitude).toBeCloseTo(2 + 17.7348 / 60, 8);
    expect(meta.gps?.altitude).toBe(35);
    if (ref?.latitude !== undefined) expect(meta.gps?.latitude).toBeCloseTo(ref.latitude, 6);
    expect(meta.takenAt?.toISOString()).toBe("2022-07-14T19:15:00.000Z");
    expect(meta.camera).toEqual({ make: "Canon", model: "Canon EOS R5", serial: "CN-0042" });
    expect(meta.software).toBe("Lightroom");
    expect(meta.author).toBe("Ana Photographer");
    expect(meta.privateData).toContain("xmp");
    expect(meta.segments.map((s) => s.kind)).toContain("xmp");
  });

  it("reads IPTC, comments and ICC profiles", async () => {
    const jpg = insertSegments(makeJpeg(), iptcSegment(), comSegment("Shot at 12 Elm Street"), iccSegment());
    const meta = await readMetadata(jpg);
    const ref = await exifr.parse(Buffer.from(jpg), { iptc: true });
    expect(meta.author).toBe("John Reporter");
    expect(meta.author).toBe(ref.Byline);
    expect(meta.copyright).toBe("(c) News Co");
    expect(meta.comment).toBe("Shot at 12 Elm Street");
    expect(meta.privateData).toEqual(["comment", "iptc"]);
    expect(meta.segments.map((s) => [s.kind, s.name])).toEqual([
      ["jfif", "APP0"],
      ["iptc", "APP13"],
      ["comment", "COM"],
      ["icc", "APP2"],
    ]);
  });

  it("flags data after the end of the image (appended images)", async () => {
    const jpg = concat(makeJpeg(), jpegWithPiexif());
    const meta = await readMetadata(jpg);
    expect(meta.segments.at(-1)?.kind).toBe("trailer");
    expect(meta.privateData).toContain("other");
  });

  it("a clean JPEG has no private data", async () => {
    const meta = await readMetadata(makeJpeg());
    expect(meta.hasPrivateData).toBe(false);
    expect(meta.privateData).toEqual([]);
    expect(await hasPrivateData(makeJpeg())).toBe(false);
    expect(await hasPrivateData(jpegWithPiexif())).toBe(true);
  });
});

describe("readMetadata: PNG", () => {
  it("reads eXIf, text chunks, XMP in iTXt and iCCP", async () => {
    const png = insertPngChunks(
      makePng(),
      pngChunk("iCCP", concat(bytes("sRGB" + NUL), [0], zlib("profile"))),
      pngChunk("eXIf", littleEndianExif()),
      pngChunk("tEXt", bytes("Author" + NUL + "Jane Doe")),
      pngChunk("tEXt", bytes("Software" + NUL + "GIMP 2.10")),
      pngChunk("iTXt", concat(bytes("XML:com.adobe.xmp" + NUL), [0, 0], bytes(NUL + NUL), bytes(XMP))),
      pngChunk("tIME", [7, 232, 5, 1, 12, 0, 0]),
    );
    const meta = await readMetadata(png);
    const ref = await exifr.parse(Buffer.from(png), { gps: true });
    expect(meta.format).toBe("png");
    expect(meta.width).toBe(16);
    expect(meta.height).toBe(12);
    expect(meta.gps?.latitude).toBeCloseTo(ref.latitude, 8);
    expect(meta.gps?.longitude).toBeCloseTo(ref.longitude, 8);
    expect(meta.author).toBe("Jane Doe");
    expect(meta.software).toBe("HDR+ 1.0");
    expect(meta.privateData).toEqual(expect.arrayContaining(["gps", "date", "author", "software", "xmp"]));
    expect(meta.segments.map((s) => s.name)).toEqual(["iCCP", "eXIf", "tEXt", "tEXt", "iTXt", "tIME"]);
  });

  it("reads compressed zTXt and the ImageMagick raw EXIF profile", async () => {
    const tiff = Buffer.from(littleEndianExif()).toString("hex");
    const raw = `\nexif\n${String(tiff.length / 2).padStart(8)}\n${tiff.match(/.{1,72}/g)!.join("\n")}\n`;
    const png = insertPngChunks(
      makePng(),
      pngChunk("zTXt", concat(bytes("Raw profile type exif" + NUL), [0], zlib(raw))),
      pngChunk("zTXt", concat(bytes("Comment" + NUL), [0], zlib("hello"))),
    );
    const meta = await readMetadata(png);
    expect(meta.gps?.latitude).toBeLessThan(-33);
    expect(meta.comment).toBe("hello");
  });

  it("a plain PNG has no private data", async () => {
    expect((await readMetadata(makePng())).hasPrivateData).toBe(false);
  });
});

describe("readMetadata: WebP", () => {
  it("reads EXIF and XMP chunks in an extended WebP", async () => {
    const webp = webpWithMetadata("lossy.webp", littleEndianExif());
    const meta = await readMetadata(webp);
    expect(meta.format).toBe("webp");
    expect(meta.width).toBe(64);
    expect(meta.height).toBe(48);
    expect(meta.gps?.latitude).toBeCloseTo(-(33 + 52 / 60 + 12.34 / 3600), 8);
    expect(meta.camera?.make).toBe("Google");
    expect(meta.segments.map((s) => s.name)).toEqual(["ICCP", "EXIF", "XMP "]);
    expect(meta.privateData).toEqual(expect.arrayContaining(["gps", "xmp", "serial"]));
  });

  it("accepts EXIF chunks that start with the JPEG-style Exif header", async () => {
    const webp = webpWithMetadata("lossless.webp", concat(bytes("Exif" + NUL + NUL), littleEndianExif()));
    expect((await readMetadata(webp)).gps).toBeDefined();
  });

  it("reads the size of plain WebP files", async () => {
    for (const name of ["lossy.webp", "alpha.webp", "lossless.webp"]) {
      const meta = await readMetadata(fixture(name));
      expect([meta.width, meta.height]).toEqual([64, 48]);
      expect(meta.hasPrivateData).toBe(false);
    }
  });
});

describe("readMetadata: HEIC and AVIF", () => {
  it("detects HEIC and reads the Exif and XMP items, matching exifr", async () => {
    const heic = makeHeic(littleEndianExif());
    const meta = await readMetadata(heic);
    const ref = await exifr.parse(Buffer.from(heic), { gps: true });
    expect(meta.format).toBe("heic");
    expect(meta.mimeType).toBe("image/heic");
    expect([meta.width, meta.height]).toEqual([4032, 3024]);
    expect(meta.gps?.latitude).toBeCloseTo(ref.latitude, 8);
    expect(meta.gps?.longitude).toBeCloseTo(ref.longitude, 8);
    expect(meta.segments.map((s) => s.name)).toEqual(["Exif item", "XMP item"]);
    expect(meta.privateData).toEqual(expect.arrayContaining(["gps", "serial", "xmp"]));
  });

  it("detects AVIF", async () => {
    const avif = makeHeic(littleEndianExif(), XMP, "avif");
    expect(await detectFormat(avif)).toBe("avif");
    expect((await readMetadata(avif)).mimeType).toBe("image/avif");
  });
});

describe("input types and errors", () => {
  it("accepts ArrayBuffer, Blob and File", async () => {
    const jpg = jpegWithPiexif();
    const ab = jpg.slice().buffer;
    expect((await readMetadata(ab)).gps).toBeDefined();
    expect((await readMetadata(new Blob([jpg as BlobPart]))).gps).toBeDefined();
    // File is global from Node 20.
    if (typeof File !== "undefined") expect((await readMetadata(new File([jpg as BlobPart], "a.jpg"))).gps).toBeDefined();
  });

  it("detects formats", async () => {
    expect(await detectFormat(makeJpeg())).toBe("jpeg");
    expect(await detectFormat(makePng())).toBe("png");
    expect(await detectFormat(fixture("lossy.webp"))).toBe("webp");
    expect(await detectFormat(bytes("GIF89a" + NUL.repeat(10)))).toBe("gif");
    expect(await detectFormat(bytes("hello world, not an image"))).toBeUndefined();
  });

  it("throws ShrinkrError for unknown formats and bad input", async () => {
    await expect(readMetadata(bytes("not an image at all"))).rejects.toMatchObject({ code: "ERR_UNSUPPORTED_FORMAT" });
    await expect(readMetadata("nope" as never)).rejects.toBeInstanceOf(ShrinkrError);
  });
});
