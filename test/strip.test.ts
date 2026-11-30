import exifr from "exifr";
import { describe, expect, it } from "vitest";
import { readMetadata, ShrinkrError, stripMetadata } from "../src/index.js";
import { jpegImageData } from "../src/jpeg.js";
import { pngImageData } from "../src/png.js";
import { webpImageData } from "../src/webp.js";
import {
  bytes,
  comSegment,
  concat,
  decodeJpeg,
  decodePng,
  exifSegment,
  fixture,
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
  segment,
  webpChunks,
  webpWithMetadata,
  XMP,
  xmpSegment,
  zlib,
} from "./helpers.js";

async function noGps(b: Uint8Array): Promise<void> {
  const gps = await exifr.gps(Buffer.from(b)).catch(() => undefined);
  expect(gps?.latitude).toBeUndefined();
  const all = await exifr.parse(Buffer.from(b), { xmp: true, iptc: true, gps: true }).catch(() => undefined);
  expect(all?.latitude).toBeUndefined();
  expect(all?.GPSLatitude).toBeUndefined();
}

/** Every kind of JPEG metadata at once. */
function loadedJpeg(): Uint8Array {
  return concat(
    insertSegments(
      jpegWithPiexif(6),
      xmpSegment(),
      segment(0xe1, concat(bytes("http://ns.adobe.com/xmp/extension/" + NUL), new Uint8Array(40))),
      iptcSegment(),
      comSegment("Secret comment"),
      iccSegment(),
      segment(0xe2, concat(bytes("MPF" + NUL), new Uint8Array(16))),
      segment(0xec, bytes("Ducky....")),
      segment(0xee, concat(bytes("Adobe"), [0, 100, 0, 0, 0, 0, 1])),
    ),
    jpegWithPiexif(1), // an appended image, as phones do for depth maps and gain maps
  );
}

describe("stripMetadata: JPEG", () => {
  it("removes GPS, XMP, IPTC, comments and appended data by default; keeps ICC, Adobe, orientation, camera", async () => {
    const input = loadedJpeg();
    const out = await stripMetadata(input);
    await noGps(out);
    const meta = await readMetadata(out);
    expect(meta.gps).toBeUndefined();
    expect(meta.takenAt).toBeUndefined();
    expect(meta.hasPrivateData).toBe(false);
    expect(meta.orientation).toBe(6);
    expect(meta.camera).toEqual({ make: "Apple", model: "iPhone 15 Pro", lens: "iPhone 15 Pro back camera" });
    expect(meta.copyright).toBeUndefined();
    expect(meta.segments.map((s) => s.kind)).toEqual(["icc", "adobe", "exif", "jfif"]);

    const ref = await exifr.parse(Buffer.from(out), { translateValues: false, icc: false, jfif: false });
    expect(ref.Orientation).toBe(6);
    expect(ref.FNumber).toBeCloseTo(1.78, 5);
    expect(ref.ISO).toBe(64);
    expect(ref.SerialNumber).toBeUndefined();
    expect(ref.Software).toBeUndefined();
    expect(ref.Artist).toBeUndefined();
    expect(ref.DateTimeOriginal).toBeUndefined();

    // The image itself is untouched and still decodes.
    expect(jpegImageData(out)).toEqual(jpegImageData(input.subarray(0, input.length - jpegWithPiexif(1).length)));
    expect(decodeJpeg(out)).toEqual({ width: 32, height: 24 });
    expect(out.length).toBeLessThan(input.length);
  });

  it('remove: "all" keeps only ICC and orientation', async () => {
    const out = await stripMetadata(loadedJpeg(), { remove: "all" });
    const meta = await readMetadata(out);
    expect(meta.orientation).toBe(6);
    expect(meta.camera).toBeUndefined();
    const ref = await exifr.parse(Buffer.from(out), { tiff: true, xmp: true, iptc: true, icc: false, jfif: false });
    // Orientation, plus the harmless resolution tags.
    expect(Object.keys(ref).sort()).toEqual(["Orientation", "ResolutionUnit", "XResolution", "YResolution"]);
    expect(decodeJpeg(out).width).toBe(32);
  });

  it("keep: [] removes ICC and orientation too; nothing EXIF is left for an upright photo", async () => {
    const out = await stripMetadata(loadedJpeg(), { remove: "all", keep: [] });
    const meta = await readMetadata(out);
    expect(meta.segments.map((s) => s.kind)).toEqual(["adobe", "jfif"]);
    expect(meta.orientation).toBeUndefined();
  });

  it("an upright photo (orientation 1) loses its EXIF block entirely with remove: all", async () => {
    const out = await stripMetadata(jpegWithPiexif(1), { remove: "all" });
    expect((await readMetadata(out)).segments.map((s) => s.kind)).toEqual(["jfif"]);
  });

  it("keep: copyright and date", async () => {
    const out = await stripMetadata(jpegWithPiexif(), { keep: ["orientation", "copyright", "date"] });
    const meta = await readMetadata(out);
    expect(meta.copyright).toBe("(c) Jane Doe");
    expect(meta.takenAt).toBeDefined();
    expect(meta.gps).toBeUndefined();
    expect(meta.author).toBeUndefined();
    expect(meta.privateData).toEqual(["date"]);
  });

  it("strips little-endian EXIF and its thumbnail IFD, keeping the byte order", async () => {
    const input = insertSegments(makeJpeg(), exifSegment(littleEndianExif()));
    const out = await stripMetadata(input);
    await noGps(out);
    const meta = await readMetadata(out);
    expect(meta.orientation).toBe(3);
    expect(meta.privateData).toEqual([]);
    const exif = meta.segments.find((s) => s.kind === "exif")!;
    expect(out[exif.offset + 10]).toBe(0x49); // "II"
    expect(decodeJpeg(out).width).toBe(32);
  });

  it("returns the input itself when there is nothing to remove", async () => {
    const clean = makeJpeg();
    expect(await stripMetadata(clean)).toBe(clean);
    const blob = new Blob([clean as BlobPart], { type: "image/jpeg" });
    expect(await stripMetadata(blob)).toBe(blob);
  });

  it("is idempotent", async () => {
    const once = await stripMetadata(loadedJpeg());
    expect(await stripMetadata(once)).toBe(once);
  });

  it("returns the same kind of value: ArrayBuffer, Blob, File", async () => {
    const jpg = jpegWithPiexif();
    const ab = await stripMetadata(jpg.slice().buffer);
    expect(ab).toBeInstanceOf(ArrayBuffer);
    const blob = await stripMetadata(new Blob([jpg as BlobPart], { type: "image/jpeg" }));
    expect(blob).toBeInstanceOf(Blob);
    expect(blob.type).toBe("image/jpeg");
    if (typeof File === "undefined") return; // File is global from Node 20
    const file = await stripMetadata(new File([jpg as BlobPart], "holiday.jpg", { type: "image/jpeg", lastModified: 1234 }));
    expect(file).toBeInstanceOf(File);
    expect(file.name).toBe("holiday.jpg");
    expect(file.type).toBe("image/jpeg");
    expect(file.lastModified).toBe(1234);
    await noGps(new Uint8Array(await file.arrayBuffer()));
  });

  it("keeps the image data of a larger JPEG byte-for-byte", async () => {
    const jpg = makeJpeg(64, 64);
    const out = await stripMetadata(insertSegments(jpg, comSegment("x")));
    expect(jpegImageData(out)).toEqual(jpegImageData(jpg));
    expect(decodeJpeg(out)).toEqual({ width: 64, height: 64 });
  });

  it("rejects bad options", async () => {
    await expect(stripMetadata(makeJpeg(), { remove: "some" as never })).rejects.toBeInstanceOf(ShrinkrError);
    await expect(stripMetadata(makeJpeg(), { keep: ["gps" as never] })).rejects.toMatchObject({ code: "ERR_INVALID_INPUT" });
  });
});

describe("stripMetadata: PNG", () => {
  const loaded = () =>
    concat(
      insertPngChunks(
        makePng(),
        pngChunk("iCCP", concat(bytes("sRGB" + NUL), [0], zlib("profile"))),
        pngChunk("eXIf", littleEndianExif()),
        pngChunk("tEXt", bytes("Author" + NUL + "Jane Doe")),
        pngChunk("tEXt", bytes("Copyright" + NUL + "(c) Jane")),
        pngChunk("zTXt", concat(bytes("Comment" + NUL), [0], zlib("hello"))),
        pngChunk("iTXt", concat(bytes("XML:com.adobe.xmp" + NUL), [0, 0], bytes(NUL + NUL), bytes(XMP))),
        pngChunk("tIME", [7, 232, 5, 1, 12, 0, 0]),
        pngChunk("prVt", bytes("private chunk")),
        pngChunk("pHYs", [0, 0, 11, 19, 0, 0, 11, 19, 1]),
      ),
      bytes("trailing data"),
    );

  it("removes eXIf GPS, text, XMP, tIME and unknown chunks; keeps iCCP, pHYs and pixels", async () => {
    const input = loaded();
    const out = await stripMetadata(input);
    await noGps(out);
    const meta = await readMetadata(out);
    expect(meta.hasPrivateData).toBe(false);
    expect(meta.orientation).toBe(3);
    expect(meta.segments.map((s) => s.name)).toEqual(["iCCP", "eXIf"]);
    expect(pngImageData(out)).toEqual(pngImageData(input));
    expect(decodePng(out)).toEqual({ width: 16, height: 12 });
    expect(Buffer.from(out).includes(Buffer.from("pHYs"))).toBe(true);
  });

  it('remove: "all", keep: [] leaves only the image chunks', async () => {
    const out = await stripMetadata(loaded(), { remove: "all", keep: [] });
    expect((await readMetadata(out)).segments).toEqual([]);
    expect(decodePng(out).width).toBe(16);
  });

  it("keep: copyright keeps the Copyright text chunk", async () => {
    const out = await stripMetadata(loaded(), { keep: ["copyright"] });
    expect((await readMetadata(out)).copyright).toBe("(c) Jane");
  });

  it("returns a clean PNG as it is", async () => {
    const png = makePng();
    expect(await stripMetadata(png)).toBe(png);
  });
});

describe("stripMetadata: WebP", () => {
  for (const name of ["lossy.webp", "alpha.webp", "lossless.webp"]) {
    it(`removes EXIF and XMP from ${name} and fixes the VP8X flags and RIFF size`, async () => {
      const input = webpWithMetadata(name, littleEndianExif());
      const out = await stripMetadata(input);
      const meta = await readMetadata(out);
      expect(meta.gps).toBeUndefined();
      expect(meta.hasPrivateData).toBe(false);
      expect(meta.orientation).toBe(3); // kept, in a minimal EXIF chunk
      expect(webpChunks(out).map((c) => c.fourcc)).toEqual(webpChunks(fixture(name)).map((c) => c.fourcc).concat("EXIF"));
      const flags = out[20]!;
      expect(flags & 0x08).toBe(0x08); // EXIF
      expect(flags & 0x04).toBe(0); // no XMP
      expect(flags & 0x20).toBe(0x20); // ICC kept
      expect(Buffer.from(out).readUInt32LE(4)).toBe(out.length - 8);
      expect(webpImageData(out)).toEqual(webpImageData(input));
    });
  }

  it('remove: "all", keep: [] gives back exactly the original WebP minus its ICC profile', async () => {
    const out = await stripMetadata(webpWithMetadata("alpha.webp", littleEndianExif()), { remove: "all", keep: [] });
    expect(webpChunks(out).map((c) => c.fourcc)).toEqual(["VP8X", "ALPH", "VP8 "]);
    expect(out[20]! & (0x20 | 0x08 | 0x04)).toBe(0);
    expect(out[20]! & 0x10).toBe(0x10); // alpha flag untouched
    expect(Buffer.from(out).readUInt32LE(4)).toBe(out.length - 8);
  });

  it("returns a clean WebP as it is", async () => {
    const webp = fixture("lossy.webp");
    expect(await stripMetadata(webp)).toBe(webp);
  });
});

describe("stripMetadata: HEIC and AVIF", () => {
  it("blanks the Exif and XMP items in place: same size, nothing else changes", async () => {
    const input = makeHeic(littleEndianExif());
    const out = await stripMetadata(input);
    expect(out.length).toBe(input.length);
    await noGps(out);
    const meta = await readMetadata(out);
    expect(meta.gps).toBeUndefined();
    expect(meta.camera).toEqual({ make: "Google", model: "Pixel 8" });
    expect(meta.privateData).toEqual([]);
    // Only bytes inside the two items changed.
    const before = await readMetadata(input);
    const items = before.segments.map((s) => [s.offset, s.offset + s.size] as const);
    for (let i = 0; i < input.length; i++) {
      if (input[i] !== out[i]) expect(items.some(([a, b]) => i >= a && i < b)).toBe(true);
    }
    // exifr still parses the blanked file.
    const ref = await exifr.parse(Buffer.from(out), true);
    expect(ref?.latitude).toBeUndefined();
  });

  it('remove: "all" leaves an empty EXIF structure', async () => {
    const out = await stripMetadata(makeHeic(littleEndianExif(), XMP, "avif"), { remove: "all", keep: [] });
    const meta = await readMetadata(out);
    expect(meta.camera).toBeUndefined();
    expect(meta.orientation).toBeUndefined();
    expect(meta.hasPrivateData).toBe(false);
  });
});

describe("stripMetadata: unsupported", () => {
  it("throws for GIF and unknown data", async () => {
    await expect(stripMetadata(bytes("GIF89a" + NUL.repeat(20)))).rejects.toMatchObject({ code: "ERR_UNSUPPORTED_FORMAT" });
    await expect(stripMetadata(bytes("hello"))).rejects.toMatchObject({ code: "ERR_UNSUPPORTED_FORMAT" });
  });
});
