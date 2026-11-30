/** Stable error codes. */
export type ShrinkrErrorCode =
  | "ERR_INVALID_INPUT"
  | "ERR_UNSUPPORTED_FORMAT"
  | "ERR_CORRUPT"
  | "ERR_HEIC_UNSUPPORTED"
  | "ERR_DECODE"
  | "ERR_ENCODE"
  | "ERR_MAX_BYTES"
  | "ERR_FORMAT_UNSUPPORTED"
  | "ERR_ABORTED"
  | "ERR_NOT_BROWSER";

/** Thrown for input shrinkr can't read, decode or encode. Check `err.code`. */
export class ShrinkrError extends Error {
  override name = "ShrinkrError";
  readonly code: ShrinkrErrorCode;

  constructor(code: ShrinkrErrorCode, message: string, options?: { cause?: unknown }) {
    super(message);
    this.code = code;
    if (options && "cause" in options) (this as { cause?: unknown }).cause = options.cause;
  }
}

/** Throws ERR_CORRUPT. Used by the parsers when a structure points outside the file. */
export function corrupt(message: string): never {
  throw new ShrinkrError("ERR_CORRUPT", message);
}
