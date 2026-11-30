export { readMetadata, stripMetadata, hasPrivateData, detectFormat } from "./metadata.js";
export { ShrinkrError, type ShrinkrErrorCode } from "./errors.js";
export type { ImageInput } from "./bytes.js";
export type { StripOptions, KeepItem } from "./policy.js";
export type {
  ImageFormat,
  ImageMetadata,
  MetadataSegment,
  SegmentKind,
  PrivateDataKind,
  RemovedKind,
  GpsLocation,
  CameraInfo,
} from "./types.js";
