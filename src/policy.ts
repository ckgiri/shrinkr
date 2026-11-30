import { ShrinkrError } from "./errors.js";
import {
  BASIC_EXIF_TAGS,
  BASIC_IFD0_TAGS,
  buildTiff,
  CAMERA_EXIF_TAGS,
  CAMERA_IFD0_TAGS,
  copyEntry,
  DATE_EXIF_TAGS,
  DATE_IFD0_TAGS,
  parseTiff,
  readNumber,
  TAG,
  type RawEntry,
} from "./tiff.js";
import { stripExifHeader } from "./collect.js";

/** Things `stripMetadata` can keep. */
export type KeepItem = "icc" | "orientation" | "copyright" | "camera" | "date";

export interface StripOptions {
  /**
   * `"private"` (default) removes GPS location, dates, serial numbers, names, software,
   * comments, thumbnails, maker notes, XMP and IPTC, and keeps camera make, model and
   * exposure settings. `"all"` removes everything except what `keep` lists.
   */
  remove?: "private" | "all";
  /** Keep these. Default `["icc", "orientation"]`, so colours and rotation stay as they were. */
  keep?: KeepItem[];
}

export interface Policy {
  icc: boolean;
  orientation: boolean;
  copyright: boolean;
  camera: boolean;
  date: boolean;
}

const KEEP_ITEMS: readonly KeepItem[] = ["icc", "orientation", "copyright", "camera", "date"];

export function toPolicy(options: StripOptions | undefined): Policy {
  const remove = options?.remove ?? "private";
  if (remove !== "private" && remove !== "all") {
    throw new ShrinkrError("ERR_INVALID_INPUT", `Unknown remove preset "${String(remove)}". Use "private" or "all".`);
  }
  const keepList = options?.keep ?? ["icc", "orientation"];
  if (!Array.isArray(keepList)) throw new ShrinkrError("ERR_INVALID_INPUT", "`keep` must be an array.");
  for (const item of keepList) {
    if (!KEEP_ITEMS.includes(item)) {
      throw new ShrinkrError("ERR_INVALID_INPUT", `Unknown keep item "${String(item)}". Use ${KEEP_ITEMS.join(", ")}.`);
    }
  }
  const keep = new Set(keepList);
  return {
    icc: keep.has("icc"),
    orientation: keep.has("orientation"),
    copyright: keep.has("copyright"),
    date: keep.has("date"),
    camera: remove === "private" || keep.has("camera"),
  };
}

/**
 * Rebuilds an EXIF block with only the allowed tags. Returns raw TIFF data, or undefined
 * when nothing worth keeping is left (the block should then be dropped).
 * GPS, thumbnails, maker notes, serials and every unknown tag are always dropped.
 */
export function rebuildExif(data: Uint8Array, policy: Policy): Uint8Array | undefined {
  const tiff = parseTiff(stripExifHeader(data));
  if (!tiff) return undefined;
  const ifd0: RawEntry[] = [];
  const exif: RawEntry[] = [];
  let meaningful = false;

  const orientation = tiff.ifd0.get(TAG.Orientation);
  if (policy.orientation && orientation && orientation.type === 3) {
    const value = readNumber(tiff, orientation);
    if (value && value >= 2 && value <= 8) {
      ifd0.push(copyEntry(tiff, orientation));
      meaningful = true;
    }
  }
  for (const entry of tiff.ifd0.values()) {
    if (
      (policy.camera && CAMERA_IFD0_TAGS.has(entry.tag)) ||
      (policy.date && DATE_IFD0_TAGS.has(entry.tag)) ||
      (policy.copyright && entry.tag === TAG.Copyright)
    ) {
      ifd0.push(copyEntry(tiff, entry));
      meaningful = true;
    }
  }
  for (const entry of tiff.exif?.values() ?? []) {
    if ((policy.camera && CAMERA_EXIF_TAGS.has(entry.tag)) || (policy.date && DATE_EXIF_TAGS.has(entry.tag))) {
      exif.push(copyEntry(tiff, entry));
      meaningful = true;
    }
  }
  if (!meaningful) return undefined;
  for (const entry of tiff.ifd0.values()) if (BASIC_IFD0_TAGS.has(entry.tag)) ifd0.push(copyEntry(tiff, entry));
  if (exif.length > 0) {
    for (const entry of tiff.exif?.values() ?? []) if (BASIC_EXIF_TAGS.has(entry.tag)) exif.push(copyEntry(tiff, entry));
  }
  return buildTiff(tiff.little, ifd0, exif);
}
