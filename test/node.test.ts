import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import exifr from "exifr";
import { afterAll, describe, expect, it } from "vitest";
import { readFileMetadata, ShrinkrError, stripBuffer, stripFile } from "../src/node.js";
import { decodeJpeg, jpegWithPiexif, makeJpeg } from "./helpers.js";

const dir = mkdtempSync(join(tmpdir(), "shrinkr-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("shrinkr/node", () => {
  it("stripFile overwrites the file and reports what it removed", async () => {
    const path = join(dir, "photo.jpg");
    writeFileSync(path, jpegWithPiexif());
    const result = await stripFile(path);
    expect(result.changed).toBe(true);
    expect(result.path).toBe(path);
    expect(result.removed).toEqual(["gps", "date", "serial", "author", "software", "copyright"]);
    expect(result.bytesAfter).toBeLessThan(result.bytesBefore);
    expect(result.before.gps).toBeDefined();
    const written = readFileSync(path);
    expect(written.length).toBe(result.bytesAfter);
    expect(await exifr.gps(written).catch(() => undefined)).toBeUndefined();
    expect(decodeJpeg(written).width).toBe(32);
    expect(readdirSync(dir).filter((f) => f.endsWith(".tmp"))).toEqual([]);
  });

  it("stripFile writes to `output` and leaves the original alone", async () => {
    const path = join(dir, "in.jpg");
    const output = join(dir, "out.jpg");
    const original = jpegWithPiexif();
    writeFileSync(path, original);
    const result = await stripFile(path, { output, remove: "all", keep: [] });
    expect(result.path).toBe(output);
    expect(result.removed).toContain("camera");
    expect(new Uint8Array(readFileSync(path))).toEqual(original);
    expect((await readFileMetadata(output)).segments.map((s) => s.kind)).toEqual(["jfif"]);
  });

  it("stripFile doesn't rewrite a clean file", async () => {
    const path = join(dir, "clean.jpg");
    writeFileSync(path, makeJpeg());
    const result = await stripFile(path);
    expect(result.changed).toBe(false);
    expect(result.removed).toEqual([]);
  });

  it("stripFile rejects files that aren't images", async () => {
    const path = join(dir, "notes.txt");
    writeFileSync(path, "hello");
    await expect(stripFile(path)).rejects.toBeInstanceOf(ShrinkrError);
  });

  it("stripBuffer returns a Buffer", async () => {
    const out = await stripBuffer(Buffer.from(jpegWithPiexif()));
    expect(Buffer.isBuffer(out)).toBe(true);
    expect(await exifr.gps(out).catch(() => undefined)).toBeUndefined();
    const clean = Buffer.from(makeJpeg());
    expect(await stripBuffer(clean)).toBe(clean);
  });
});
