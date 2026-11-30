import { randomBytes } from "node:crypto";
import { readFile, rename, unlink, writeFile } from "node:fs/promises";
import { readMetadata, removedBetween, stripMetadata } from "./metadata.js";
import type { StripOptions } from "./policy.js";
import type { ImageMetadata, RemovedKind } from "./types.js";

export * from "./index.js";

export interface StripFileOptions extends StripOptions {
  /** Where to write the cleaned file. Default: overwrite the input file. */
  output?: string;
}

export interface StripFileResult {
  /** The file that was written (or that would have been, when nothing changed). */
  path: string;
  /** False when the file had nothing to remove; then nothing is written. */
  changed: boolean;
  bytesBefore: number;
  bytesAfter: number;
  /** What was taken out: "gps", "date", "serial"... */
  removed: RemovedKind[];
  /** Metadata found in the original file. */
  before: ImageMetadata;
}

function toBuffer(bytes: Uint8Array): Buffer {
  return Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

/** `stripMetadata` for a Buffer. Returns a Buffer (the same one when there is nothing to remove). */
export async function stripBuffer(input: Uint8Array, options?: StripOptions): Promise<Buffer> {
  return toBuffer(await stripMetadata(input, options));
}

/** Reads a file's metadata. */
export async function readFileMetadata(path: string): Promise<ImageMetadata> {
  return readMetadata(await readFile(path));
}

/**
 * Removes metadata from an image file, without re-encoding. Overwrites the file
 * (safely, through a temporary file and a rename) unless `output` is given.
 */
export async function stripFile(path: string, options: StripFileOptions = {}): Promise<StripFileResult> {
  const { output = path, ...stripOptions } = options;
  const original = await readFile(path);
  const before = await readMetadata(original);
  const cleaned = await stripMetadata(original, stripOptions);
  const changed = cleaned !== original;
  const after = changed ? await readMetadata(cleaned) : before;
  if (changed || output !== path) {
    const temp = `${output}.${randomBytes(6).toString("hex")}.tmp`;
    try {
      await writeFile(temp, cleaned);
      await rename(temp, output);
    } catch (err) {
      await unlink(temp).catch(() => {});
      throw err;
    }
  }
  return {
    path: output,
    changed,
    bytesBefore: original.length,
    bytesAfter: cleaned.length,
    removed: changed ? removedBetween(before, after) : [],
    before,
  };
}
