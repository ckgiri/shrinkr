import { describe, expect, it } from "vitest";
import { readMetadata, ShrinkrError, stripMetadata } from "../src/index.js";
import { jpegImageData } from "../src/jpeg.js";
import { parseTiff } from "../src/tiff.js";
import {
  bytes,
  comSegment,
  concat,
  exifSegment,
  insertPngChunks,
  insertSegments,
  iptcSegment,
  jpegWithPiexif,
  littleEndianExif,
  makeHeic,
  makePng,
  NUL,
  pngChunk,
  segment,
  webpWithMetadata,
  xmpSegment,
} from "./helpers.js";

/** Small deterministic PRNG, so failures can be reproduced. */
function prng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Runs read and strip; each must resolve, or reject with a ShrinkrError. */
async function survives(input: Uint8Array): Promise<void> {
  for (const run of [() => readMetadata(input), () => stripMetadata(input), () => stripMetadata(input, { remove: "all", keep: [] })]) {
    let out: unknown;
    try {
      out = await run();
    } catch (err) {
      if (!(err instanceof ShrinkrError)) throw err;
      continue;
    }
    if (out instanceof Uint8Array && out !== input) {
      // Whatever comes out must itself be readable, and clean.
      const meta = await readMetadata(out);
      expect(meta.gps).toBeUndefined();
      expect(meta.privateData).toEqual([]);
    }
  }
}

const samples: Record<string, () => Uint8Array> = {
  jpeg: () => insertSegments(jpegWithPiexif(), xmpSegment(), iptcSegment(), comSegment("hi")),
  "jpeg little-endian": () => insertSegments(jpegWithPiexif(), exifSegment(littleEndianExif())),
  png: () => insertPngChunks(makePng(), pngChunk("eXIf", littleEndianExif()), pngChunk("tEXt", bytes("Author" + NUL + "x"))),
  webp: () => webpWithMetadata("alpha.webp", littleEndianExif()),
  heic: () => makeHeic(littleEndianExif()),
};

describe("hostile input", () => {
  for (const [name, make] of Object.entries(samples)) {
    it(`${name}: every truncation throws ShrinkrError or gives a clean result`, async () => {
      const full = make();
      const step = Math.max(1, Math.floor(full.length / 400));
      for (let cut = 0; cut < full.length; cut += step) await survives(full.subarray(0, cut));
    });

    it(`${name}: random byte corruption throws ShrinkrError or gives a clean result`, async () => {
      const rand = prng(name.length * 7919);
      const full = make();
      for (let i = 0; i < 300; i++) {
        const copy = full.slice();
        const flips = 1 + Math.floor(rand() * 8);
        for (let f = 0; f < flips; f++) copy[Math.floor(rand() * copy.length)] = Math.floor(rand() * 256);
        await survives(copy);
      }
    });
  }

  it("JPEG segment length past the end of the file", async () => {
    const bad = concat([0xff, 0xd8, 0xff, 0xe1, 0xff, 0xff], bytes("Exif" + NUL + NUL));
    await expect(readMetadata(bad)).rejects.toMatchObject({ code: "ERR_CORRUPT" });
    await expect(stripMetadata(bad)).rejects.toMatchObject({ code: "ERR_CORRUPT" });
  });

  it("JPEG segment length below 2", async () => {
    await expect(stripMetadata(new Uint8Array([0xff, 0xd8, 0xff, 0xe1, 0, 1, 0, 0]))).rejects.toBeInstanceOf(ShrinkrError);
  });

  it("TIFF with a looping IFD chain and a huge entry count stays bounded", () => {
    const tiff = new Uint8Array(64);
    tiff.set([0x49, 0x49, 42, 0, 8, 0, 0, 0]); // IFD0 at 8
    tiff.set([1, 0], 8); // one entry
    tiff.set([0x12, 0x01, 3, 0, 1, 0, 0, 0, 6, 0, 0, 0], 10); // Orientation 6
    tiff.set([8, 0, 0, 0], 22); // next IFD: itself
    const parsed = parseTiff(tiff);
    expect(parsed?.ifd0.size).toBe(1);
    expect(parsed?.ifd1).toBeUndefined();

    const huge = tiff.slice();
    huge.set([0xff, 0xff], 8); // 65535 entries in a 64-byte block
    expect(parseTiff(huge)).toBeUndefined();
  });

  it("TIFF entries whose values point outside the block are skipped", () => {
    const tiff = new Uint8Array(32);
    tiff.set([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1]);
    tiff.set([0x01, 0x0f, 0, 2, 0x7f, 0xff, 0xff, 0xff, 0, 0, 0, 20], 10); // Make: 2 GB of ASCII
    expect(parseTiff(tiff)?.ifd0.size).toBe(0);
  });

  it("PNG chunk length of 2 GB", async () => {
    const png = makePng();
    const bad = concat(png.subarray(0, 33), [0x7f, 0xff, 0xff, 0xff], bytes("tEXt"));
    await expect(stripMetadata(bad)).rejects.toMatchObject({ code: "ERR_CORRUPT" });
  });

  it("PNG without IEND", async () => {
    const png = makePng();
    await expect(stripMetadata(png.subarray(0, png.length - 12))).rejects.toMatchObject({ code: "ERR_CORRUPT" });
  });

  it("WebP chunk size past the end, and a RIFF size larger than the file", async () => {
    const webp = webpWithMetadata("lossy.webp", littleEndianExif());
    const bigRiff = webp.slice();
    new DataView(bigRiff.buffer).setUint32(4, 0xfffffff0, true);
    await expect(stripMetadata(bigRiff)).rejects.toMatchObject({ code: "ERR_CORRUPT" });
    const bigChunk = webp.slice();
    new DataView(bigChunk.buffer).setUint32(16, 0x7ffffff0, true);
    await expect(stripMetadata(bigChunk)).rejects.toMatchObject({ code: "ERR_CORRUPT" });
  });

  it("HEIC item extents past the end of the file", async () => {
    const heic = makeHeic(littleEndianExif());
    await expect(stripMetadata(heic.subarray(0, heic.length - 100))).rejects.toMatchObject({ code: "ERR_CORRUPT" });
  });

  it("a 5 MB JPEG made of tiny segments is walked quickly", async () => {
    const com = comSegment("x");
    const many = new Uint8Array(com.length * 1_000_000);
    for (let i = 0; i < 1_000_000; i++) many.set(com, i * com.length);
    const big = insertSegments(jpegWithPiexif(), many);
    const start = performance.now();
    const out = await stripMetadata(big);
    expect(performance.now() - start).toBeLessThan(5000);
    expect((await readMetadata(out)).privateData).toEqual([]);
  });

  it("keeps stuffed bytes and restart markers in scan data, and drops a COM between scans", async () => {
    const sos = segment(0xda, [1, 1, 0, 0, 63, 0]);
    const scan = [0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56, 0xff, 0xff, 0xd1, 0x78];
    const jpg = concat([0xff, 0xd8], comSegment("first"), sos, scan, comSegment("between scans"), sos, [0x9a], [0xff, 0xd9]);
    const out = await stripMetadata(jpg);
    expect(Array.from(out)).toEqual(Array.from(concat([0xff, 0xd8], sos, scan, sos, [0x9a], [0xff, 0xd9])));
    expect(jpegImageData(out)).toEqual(jpegImageData(jpg));
  });
});
