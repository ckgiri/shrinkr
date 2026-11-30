export type ImageFormat = "jpeg" | "png" | "webp" | "heic" | "avif" | "gif";

/** What a metadata block holds. */
export type SegmentKind =
  | "exif"
  | "xmp"
  | "iptc"
  | "icc"
  | "comment"
  | "text"
  | "time"
  | "jfif"
  | "adobe"
  | "mpf"
  | "thumbnail"
  | "trailer"
  | "other";

/** One metadata block found in the file. */
export interface MetadataSegment {
  kind: SegmentKind;
  /** The format's own name: "APP1", "APP13", "COM", "eXIf", "tEXt", "EXIF", "XMP ", "Exif item"... */
  name: string;
  /** Byte offset of the block in the file. */
  offset: number;
  /** Size in bytes, headers included. */
  size: number;
}

/** Kinds of private data `stripMetadata` removes by default. */
export type PrivateDataKind =
  | "gps"
  | "date"
  | "serial"
  | "unique-id"
  | "author"
  | "software"
  | "comment"
  | "description"
  | "thumbnail"
  | "maker-notes"
  | "xmp"
  | "iptc"
  | "text"
  | "other";

export interface GpsLocation {
  /** Decimal degrees, negative for south. */
  latitude: number;
  /** Decimal degrees, negative for west. */
  longitude: number;
  /** Metres, negative below sea level. */
  altitude?: number;
}

export interface CameraInfo {
  make?: string;
  model?: string;
  serial?: string;
  lens?: string;
}

export interface ImageMetadata {
  format: ImageFormat;
  mimeType: string;
  width?: number;
  height?: number;
  /** EXIF orientation, 1 to 8. 1 is upright. */
  orientation?: number;
  gps?: GpsLocation;
  /** When the photo was taken. Without a time zone in the file, it's read as local time. */
  takenAt?: Date;
  camera?: CameraInfo;
  software?: string;
  author?: string;
  copyright?: string;
  comment?: string;
  /** True when the file has any of the private data in `privateData`. */
  hasPrivateData: boolean;
  /** What private data was found. */
  privateData: PrivateDataKind[];
  /** Every metadata block found, in file order. */
  segments: MetadataSegment[];
}

/** What a shrink or strip took out of the file. */
export type RemovedKind = PrivateDataKind | "camera" | "icc" | "copyright";
