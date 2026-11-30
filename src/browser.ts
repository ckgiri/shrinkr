import { ShrinkrError, type ShrinkrErrorCode } from "./errors.js";
import { readMetadata, removedBetween, stripMetadata } from "./metadata.js";
import { outputName } from "./names.js";
import { fitSize, render, workerSource, type RenderOptions, type RenderResult } from "./render.js";
import type { ImageMetadata, RemovedKind } from "./types.js";

export * from "./index.js";

/** Output formats. `"keep"` keeps JPEG, PNG and WebP as they are and turns anything else into WebP. */
export type OutputFormat = "webp" | "jpeg" | "png" | "avif" | "keep";

/** What a `decode` hook can return: a Blob the browser can decode (such as a JPEG), or decoded pixels. */
export type DecodedImage = Blob | ImageBitmap | HTMLImageElement | HTMLCanvasElement | OffscreenCanvas | ImageData;

export interface ShrinkOptions {
  /** Largest width in pixels. Default 2048. */
  maxWidth?: number;
  /** Largest height in pixels. Default 2048. */
  maxHeight?: number;
  /** Largest number of pixels (width × height). No limit by default. */
  maxPixels?: number;
  /** Output format. Default: WebP where the browser can encode it, JPEG elsewhere. */
  format?: OutputFormat;
  /** Quality for JPEG, WebP and AVIF, from 0 to 1. Default 0.82. */
  quality?: number;
  /** Target size in bytes. Lowers the quality, then the size, until the file fits. */
  maxBytes?: number;
  /** The lowest quality `maxBytes` may use before making the image smaller. Default 0.5. */
  minQuality?: number;
  /** Background for transparent pixels when the output is JPEG. Default "#fff". */
  background?: string;
  /** Run in a Web Worker when the browser supports OffscreenCanvas. Default true. */
  worker?: boolean;
  /** Re-encode even when the file is already small and clean. Default false. */
  force?: boolean;
  /** Files at or under this size (bytes) that fit the limits and have no private data are returned as they are. Default 100000. */
  skipBelow?: number;
  /** Decoder for formats the browser can't open, such as HEIC outside Safari. Called only when the browser fails. */
  decode?: (file: Blob) => Promise<DecodedImage>;
}

export interface ImageSummary {
  bytes: number;
  width?: number;
  height?: number;
  type: string;
  metadata?: ImageMetadata;
}

export interface ShrinkReport {
  file: File;
  /** True when the original file was returned (already small, or re-encoding didn't help). */
  skipped: boolean;
  before: ImageSummary;
  after: ImageSummary;
  /** What was removed: "gps", "date", "serial", "camera"... */
  removed: RemovedKind[];
  /** The quality used for lossy output. */
  quality?: number;
  /** True when the work ran in a Web Worker. */
  worker: boolean;
}

const TYPES: Record<Exclude<OutputFormat, "keep">, string[]> = {
  webp: ["image/webp", "image/jpeg"],
  jpeg: ["image/jpeg"],
  png: ["image/png"],
  avif: ["image/avif", "image/webp", "image/jpeg"],
};

const RECODABLE = new Set(["image/jpeg", "image/png", "image/webp"]);

function typesFor(format: OutputFormat | undefined, inputType: string): string[] {
  if (format === undefined) return TYPES.webp;
  if (format === "keep") {
    if (inputType === "image/jpeg") return TYPES.jpeg;
    if (inputType === "image/png") return TYPES.png;
    if (inputType === "image/avif") return TYPES.avif;
    return TYPES.webp;
  }
  const types = TYPES[format];
  if (!types) throw new ShrinkrError("ERR_INVALID_INPUT", `Unknown format "${String(format)}".`);
  return types;
}

function checkNumber(name: string, value: number | undefined, min: number, max = Infinity): void {
  if (value === undefined) return;
  if (typeof value !== "number" || !(value >= min && value <= max)) {
    throw new ShrinkrError("ERR_INVALID_INPUT", `\`${name}\` must be a number from ${min} to ${max}.`);
  }
}

class WorkerUnavailable extends Error {}

let workerUrl: string | undefined;

function runInWorker(input: Blob, opts: RenderOptions): Promise<RenderResult> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      workerUrl ??= URL.createObjectURL(new Blob([workerSource()], { type: "text/javascript" }));
      worker = new Worker(workerUrl);
    } catch (err) {
      reject(new WorkerUnavailable(String(err)));
      return;
    }
    worker.onmessage = (event: MessageEvent) => {
      worker.terminate();
      const data = event.data as { ok: boolean; result?: RenderResult; code?: string; message?: string };
      if (data.ok && data.result) resolve(data.result);
      else if (data.code && data.code !== "ERR_DECODE" && data.code !== "ERR_NOT_BROWSER") {
        reject(new ShrinkrError(data.code as ShrinkrErrorCode, data.message ?? "Shrinking failed."));
      } else reject(new WorkerUnavailable(data.message));
    };
    worker.onerror = (event: ErrorEvent) => {
      event.preventDefault?.();
      worker.terminate();
      reject(new WorkerUnavailable(event.message || "Worker failed to start."));
    };
    worker.onmessageerror = () => {
      worker.terminate();
      reject(new WorkerUnavailable("Worker message error."));
    };
    worker.postMessage({ input, opts });
  });
}

async function renderOnMain(input: unknown, opts: RenderOptions): Promise<RenderResult> {
  try {
    return await render(input, { ...opts, dom: true });
  } catch (err) {
    const e = err as { code?: string; message?: string };
    if (e && typeof e.code === "string" && e.code.startsWith("ERR_")) {
      throw new ShrinkrError(e.code as ShrinkrErrorCode, e.message ?? "Shrinking failed.", { cause: err });
    }
    throw new ShrinkrError("ERR_ENCODE", String(e?.message ?? err), { cause: err });
  }
}

async function renderAnywhere(input: unknown, opts: RenderOptions, useWorker: boolean): Promise<{ result: RenderResult; worker: boolean }> {
  const canWork =
    useWorker &&
    input instanceof Blob &&
    typeof Worker !== "undefined" &&
    typeof OffscreenCanvas !== "undefined" &&
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function";
  if (canWork) {
    try {
      return { result: await runInWorker(input as Blob, opts), worker: true };
    } catch (err) {
      if (!(err instanceof WorkerUnavailable)) throw err;
      // Blocked by a Content Security Policy, or the worker couldn't decode: use the main thread.
    }
  }
  return { result: await renderOnMain(input, opts), worker: false };
}

function displaySize(meta: ImageMetadata | undefined): { width?: number; height?: number } {
  if (!meta?.width || !meta.height) return {};
  const swap = (meta.orientation ?? 1) >= 5;
  return swap ? { width: meta.height, height: meta.width } : { width: meta.width, height: meta.height };
}

/**
 * Shrinks an image file and removes its metadata, and says what it did: the size and
 * metadata before and after, and what private data was removed.
 */
export async function shrinkWithReport(file: Blob, options: ShrinkOptions = {}): Promise<ShrinkReport> {
  if (typeof Blob === "undefined" || !(file instanceof Blob)) {
    throw new ShrinkrError("ERR_INVALID_INPUT", "shrink() expects a File or Blob.");
  }
  checkNumber("quality", options.quality, 0, 1);
  checkNumber("minQuality", options.minQuality, 0, 1);
  checkNumber("maxWidth", options.maxWidth, 1);
  checkNumber("maxHeight", options.maxHeight, 1);
  checkNumber("maxPixels", options.maxPixels, 1);
  checkNumber("maxBytes", options.maxBytes, 1);
  checkNumber("skipBelow", options.skipBelow, 0);

  const name = (file as File).name ?? "image";
  const bytes = new Uint8Array(await file.arrayBuffer());
  let meta: ImageMetadata | undefined;
  try {
    meta = await readMetadata(bytes);
  } catch {
    meta = undefined; // not a format shrinkr parses (BMP, ICO...) or damaged: the browser may still decode it
  }
  const inputType = meta?.mimeType ?? file.type;
  const types = typesFor(options.format, inputType);
  const quality = options.quality ?? 0.82;
  const opts: RenderOptions = {
    maxWidth: options.maxWidth ?? 2048,
    maxHeight: options.maxHeight ?? 2048,
    ...(options.maxPixels ? { maxPixels: options.maxPixels } : {}),
    ...(options.maxBytes ? { maxBytes: options.maxBytes } : {}),
    types,
    quality,
    minQuality: Math.min(options.minQuality ?? 0.5, quality),
    background: options.background ?? "#fff",
    dom: false,
  };

  const before: ImageSummary = { bytes: file.size, type: inputType, ...displaySize(meta), ...(meta ? { metadata: meta } : {}) };
  const shown = displaySize(meta);
  const fits =
    shown.width !== undefined &&
    shown.height !== undefined &&
    fitSize(shown.width, shown.height, opts.maxWidth, opts.maxHeight, opts.maxPixels).width === shown.width;
  const formatOk = options.format === undefined || options.format === "keep" || types[0] === inputType;
  const reusable = meta !== undefined && RECODABLE.has(inputType) && fits && formatOk;

  const original = (): ShrinkReport => ({
    file: file instanceof File ? file : new File([file], outputName(name, inputType, inputType), { type: inputType }),
    skipped: true,
    before,
    after: { ...before },
    removed: [],
    worker: false,
  });

  if (
    !options.force &&
    reusable &&
    !meta!.hasPrivateData &&
    file.size <= (options.skipBelow ?? 100_000) &&
    (!options.maxBytes || file.size <= options.maxBytes)
  ) {
    return original();
  }

  if (typeof createImageBitmap !== "function" && typeof document === "undefined") {
    throw new ShrinkrError("ERR_NOT_BROWSER", "shrink() needs a browser. On a server, use stripFile or stripMetadata.");
  }

  let run: { result: RenderResult; worker: boolean };
  try {
    run = await renderAnywhere(file, opts, options.worker !== false);
  } catch (err) {
    if (!(err instanceof ShrinkrError) || err.code !== "ERR_DECODE") throw err;
    if (options.decode) {
      const decoded = await options.decode(file);
      run = await renderAnywhere(decoded, opts, options.worker !== false);
    } else if (meta?.format === "heic") {
      throw new ShrinkrError(
        "ERR_HEIC_UNSUPPORTED",
        "This browser can't decode HEIC images. Safari can; elsewhere, pass a `decode` function (for example one using a HEIC decoder library).",
        { cause: err },
      );
    } else {
      throw err;
    }
  }

  const { result } = run;
  let output: Blob = result.blob;
  let outType = output.type;
  let skipped = false;

  // Re-encoding made it bigger? For a JPEG, PNG or WebP that needed no resize, strip the
  // original losslessly instead: same privacy, smaller file.
  if (!options.force && reusable && output.size >= file.size) {
    const stripped = await stripMetadata(bytes, { remove: "all", keep: ["icc", "orientation"] });
    if (!options.maxBytes || stripped.length <= options.maxBytes) {
      output = new Blob([stripped as BlobPart], { type: inputType });
      outType = inputType;
      skipped = stripped === bytes;
    }
  }

  const outFile = new File([output], outputName(name, inputType, outType), { type: outType });
  let afterMeta: ImageMetadata | undefined;
  try {
    afterMeta = await readMetadata(outFile);
  } catch {
    afterMeta = undefined;
  }
  const reused = outType === inputType && output !== result.blob;
  return {
    file: outFile,
    skipped,
    before,
    after: {
      bytes: outFile.size,
      type: outType,
      ...(reused ? displaySize(afterMeta) : { width: result.width, height: result.height }),
      ...(afterMeta ? { metadata: afterMeta } : {}),
    },
    removed: meta && afterMeta ? removedBetween(meta, afterMeta) : [],
    ...(result.quality !== undefined && !reused ? { quality: result.quality } : {}),
    worker: run.worker,
  };
}

/** Shrinks an image file and removes its metadata. Resolves to the new File. */
export async function shrink(file: Blob, options?: ShrinkOptions): Promise<File> {
  return (await shrinkWithReport(file, options)).file;
}
