import { fromBytes, toBytes, type ImageInput } from "./bytes.js";
import { Collector } from "./collect.js";
import { ShrinkrError } from "./errors.js";
import { heifFormat, readHeif, stripHeif } from "./heif.js";
import { readJpeg, stripJpeg } from "./jpeg.js";
import { toPolicy, type StripOptions } from "./policy.js";
import { isPng, readPng, stripPng } from "./png.js";
import type { ImageFormat, ImageMetadata, RemovedKind } from "./types.js";
import { isWebp, readWebp, stripWebp } from "./webp.js";

const MIME: Record<ImageFormat, string> = {
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  heic: "image/heic",
  avif: "image/avif",
  gif: "image/gif",
};

function detect(b: Uint8Array): ImageFormat | undefined {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "jpeg";
  if (isPng(b)) return "png";
  if (isWebp(b)) return "webp";
  if (b.length >= 6 && b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return "gif";
  return heifFormat(b);
}

/** Detects the image format from the first bytes. Returns undefined for anything else. */
export async function detectFormat(input: ImageInput): Promise<ImageFormat | undefined> {
  const bytes = typeof Blob !== "undefined" && input instanceof Blob ? new Uint8Array(await input.slice(0, 4096).arrayBuffer()) : await toBytes(input);
  return detect(bytes);
}

function unsupported(): never {
  throw new ShrinkrError("ERR_UNSUPPORTED_FORMAT", "Unsupported image format. shrinkr reads JPEG, PNG, WebP, HEIC and AVIF.");
}

/** Runs a parser, turning unexpected exceptions on hostile input into ShrinkrError. */
async function guard<T>(run: () => T | Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof ShrinkrError) throw err;
    throw new ShrinkrError("ERR_CORRUPT", "The image file is damaged.", { cause: err });
  }
}

/**
 * Reads an image's metadata: size, orientation, GPS location, date taken, camera, and
 * every metadata block in the file. Never decodes pixels.
 */
export async function readMetadata(input: ImageInput): Promise<ImageMetadata> {
  const b = await toBytes(input);
  const format = detect(b) ?? unsupported();
  const c = new Collector(format, MIME[format]);
  await guard(async () => {
    switch (format) {
      case "jpeg":
        readJpeg(b, c);
        break;
      case "png":
        await readPng(b, c);
        break;
      case "webp":
        readWebp(b, c);
        break;
      case "heic":
      case "avif":
        readHeif(b, c);
        break;
      case "gif":
        c.meta.width = b[6]! | (b[7]! << 8);
        c.meta.height = b[8]! | (b[9]! << 8);
        break;
    }
  });
  return c.finish();
}

/** True when the image holds private data: GPS location, dates, serial numbers, names, XMP, IPTC... */
export async function hasPrivateData(input: ImageInput): Promise<boolean> {
  return (await readMetadata(input)).hasPrivateData;
}

/**
 * Removes metadata without re-encoding: the image data stays byte-for-byte the same.
 * Returns the same kind of value it was given (a File in, a File out). When there is
 * nothing to remove, it returns the input itself.
 */
export async function stripMetadata<T extends ImageInput>(input: T, options?: StripOptions): Promise<T> {
  const policy = toPolicy(options);
  const b = await toBytes(input);
  const format = detect(b) ?? unsupported();
  const out = await guard(() => {
    switch (format) {
      case "jpeg":
        return stripJpeg(b, policy);
      case "png":
        return stripPng(b, policy);
      case "webp":
        return stripWebp(b, policy);
      case "heic":
      case "avif":
        return stripHeif(b, policy);
      default:
        throw new ShrinkrError("ERR_UNSUPPORTED_FORMAT", `Stripping ${format.toUpperCase()} files isn't supported.`);
    }
  });
  return out ? fromBytes(out, input) : input;
}

export { MIME as MIME_TYPES };

/** What `before` had that `after` doesn't. */
export function removedBetween(before: ImageMetadata, after: ImageMetadata): RemovedKind[] {
  const out: RemovedKind[] = before.privateData.filter((k) => !after.privateData.includes(k));
  if ((before.camera?.make || before.camera?.model) && !(after.camera?.make || after.camera?.model)) out.push("camera");
  const icc = (m: ImageMetadata) => m.segments.some((s) => s.kind === "icc");
  if (icc(before) && !icc(after)) out.push("icc");
  if (before.copyright && !after.copyright) out.push("copyright");
  return out;
}
