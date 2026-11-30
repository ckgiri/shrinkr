import { ShrinkrError, type ShrinkrErrorCode } from "./errors.js";
import { readMetadata, removedBetween, stripMetadata } from "./metadata.js";
import { outputName, sizedName } from "./names.js";
import { runPool } from "./pool.js";
import { computeLayout, render, workerSource, type Fit, type Position, type RenderOptions, type RenderResult, type Target } from "./render.js";
import type { ImageMetadata, RemovedKind } from "./types.js";

export * from "./index.js";
export type { Fit, Position } from "./render.js";

/** Output formats. `"keep"` keeps JPEG, PNG and WebP as they are and turns anything else into WebP. */
export type OutputFormat = "webp" | "jpeg" | "png" | "avif" | "keep";

/** Formats `convert` can produce. */
export type ConvertFormat = "webp" | "jpeg" | "png" | "avif";

/** What a `decode` hook can return: a Blob the browser can decode (such as a JPEG), or decoded pixels. */
export type DecodedImage = Blob | ImageBitmap | HTMLImageElement | HTMLCanvasElement | OffscreenCanvas | ImageData;

export interface ResizeOptions {
  /** Output width. With `height`, an exact size shaped by `fit`; alone, a width limit. */
  width?: number;
  /** Output height. With `width`, an exact size shaped by `fit`; alone, a height limit. */
  height?: number;
  /** How to fit into width × height: "inside" (default), "cover", "contain" or "fill". */
  fit?: Fit;
  /** Which part to keep with "cover", or where to place the image with "contain". Default "center". */
  position?: Position;
  /** Allow output bigger than the original. Default false. */
  enlarge?: boolean;
  /** Largest width in pixels. Default 2048 for `shrink` when no width or height is given. */
  maxWidth?: number;
  /** Largest height in pixels. Default 2048 for `shrink` when no width or height is given. */
  maxHeight?: number;
  /** Largest number of pixels (width × height). No limit by default. */
  maxPixels?: number;
}

export interface EncodeOptions {
  /** Quality for JPEG, WebP and AVIF, from 0 to 1. Default 0.82. */
  quality?: number;
  /** Target size in bytes. Lowers the quality, then the size, until the file fits. */
  maxBytes?: number;
  /** The lowest quality `maxBytes` may use before making the image smaller. Default 0.5. */
  minQuality?: number;
  /** Padding color for fit "contain", and the fill behind transparent pixels in JPEG. Default: transparent, and white for JPEG. */
  background?: string;
  /** Run in a Web Worker when the browser supports OffscreenCanvas. Default true. */
  worker?: boolean;
  /** Decoder for formats the browser can't open, such as HEIC outside Safari. Called only when the browser fails. */
  decode?: (file: Blob) => Promise<DecodedImage>;
  /** Cancels the work. The promise rejects with the signal's reason. */
  signal?: AbortSignal;
}

export interface ShrinkOptions extends ResizeOptions, EncodeOptions {
  /** Output format. Default: WebP where the browser can encode it, JPEG elsewhere. */
  format?: OutputFormat;
  /** Re-encode even when the file is already small and clean. Default false. */
  force?: boolean;
  /** Files at or under this size (bytes) that fit the limits and have no private data are returned as they are. Default 100000. */
  skipBelow?: number;
}

export type ConvertOptions = ResizeOptions & EncodeOptions;

export interface SizesOptions extends EncodeOptions {
  /** Output format. Default: WebP where the browser can encode it, JPEG elsewhere. */
  format?: OutputFormat;
  /** Make sizes wider than the original too. Default false: they are left out. */
  enlarge?: boolean;
}

export interface ShrinkAllOptions extends ShrinkOptions {
  /** How many files to work on at once. Default 2. */
  concurrency?: number;
  /** Called as each file finishes, in the order they finish. */
  onProgress?: (progress: ShrinkProgress) => void;
  /** Reject on the first error instead of carrying on. Default false. */
  stopOnError?: boolean;
}

export interface ShrinkProgress {
  /** Files finished so far, failed ones included. */
  done: number;
  total: number;
  /** The input file that just finished. */
  file: Blob;
  /** Its index in the input list. */
  index: number;
  result?: File;
  error?: unknown;
}

export interface ShrinkAllItem {
  /** The input file. */
  file: Blob;
  /** The shrunk file, when it worked. */
  result?: File;
  report?: ShrinkReport;
  /** Why it failed. */
  error?: unknown;
}

export interface SizedImage {
  width: number;
  height: number;
  file: File;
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

const STRICT: Record<ConvertFormat, string> = {
  webp: "image/webp",
  jpeg: "image/jpeg",
  png: "image/png",
  avif: "image/avif",
};

const RECODABLE = new Set(["image/jpeg", "image/png", "image/webp"]);
const FITS = new Set(["inside", "cover", "contain", "fill"]);
const POSITIONS = new Set(["center", "top", "bottom", "left", "right"]);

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

function checkOptions(options: ShrinkOptions): void {
  checkNumber("quality", options.quality, 0, 1);
  checkNumber("minQuality", options.minQuality, 0, 1);
  checkNumber("width", options.width, 1);
  checkNumber("height", options.height, 1);
  checkNumber("maxWidth", options.maxWidth, 1);
  checkNumber("maxHeight", options.maxHeight, 1);
  checkNumber("maxPixels", options.maxPixels, 1);
  checkNumber("maxBytes", options.maxBytes, 1);
  checkNumber("skipBelow", options.skipBelow, 0);
  if (options.fit !== undefined && !FITS.has(options.fit)) {
    throw new ShrinkrError("ERR_INVALID_INPUT", `Unknown fit "${String(options.fit)}". Use inside, cover, contain or fill.`);
  }
  if (options.position !== undefined && !POSITIONS.has(options.position)) {
    throw new ShrinkrError("ERR_INVALID_INPUT", `Unknown position "${String(options.position)}". Use center, top, bottom, left or right.`);
  }
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException("The operation was aborted.", "AbortError");
}

function throwIfAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortReason(signal);
}

class WorkerUnavailable extends Error {}

let workerUrl: string | undefined;

type Results = (RenderResult | null)[];

function runInWorker(input: Blob, opts: RenderOptions, targets: Target[], signal?: AbortSignal): Promise<Results> {
  return new Promise((resolve, reject) => {
    let worker: Worker;
    try {
      workerUrl ??= URL.createObjectURL(new Blob([workerSource()], { type: "text/javascript" }));
      worker = new Worker(workerUrl);
    } catch (err) {
      reject(new WorkerUnavailable(String(err)));
      return;
    }
    const onAbort = () => {
      worker.terminate();
      reject(abortReason(signal!));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const done = () => {
      worker.terminate();
      signal?.removeEventListener("abort", onAbort);
    };
    worker.onmessage = (event: MessageEvent) => {
      done();
      const data = event.data as { ok: boolean; results?: Results; code?: string; message?: string };
      if (data.ok && data.results) resolve(data.results);
      else if (data.code && data.code !== "ERR_DECODE" && data.code !== "ERR_NOT_BROWSER") {
        reject(new ShrinkrError(data.code as ShrinkrErrorCode, data.message ?? "Shrinking failed."));
      } else reject(new WorkerUnavailable(data.message));
    };
    worker.onerror = (event: ErrorEvent) => {
      event.preventDefault?.();
      done();
      reject(new WorkerUnavailable(event.message || "Worker failed to start."));
    };
    worker.onmessageerror = () => {
      done();
      reject(new WorkerUnavailable("Worker message error."));
    };
    worker.postMessage({ input, opts, targets });
  });
}

async function renderOnMain(input: unknown, opts: RenderOptions, targets: Target[], signal?: AbortSignal): Promise<Results> {
  try {
    return await render(input, { ...opts, dom: true }, targets, () => signal?.aborted === true);
  } catch (err) {
    if (signal?.aborted) throw abortReason(signal);
    const e = err as { code?: string; message?: string };
    if (e && typeof e.code === "string" && e.code.startsWith("ERR_")) {
      throw new ShrinkrError(e.code as ShrinkrErrorCode, e.message ?? "Shrinking failed.", { cause: err });
    }
    throw new ShrinkrError("ERR_ENCODE", String(e?.message ?? err), { cause: err });
  }
}

async function renderAnywhere(
  input: unknown,
  opts: RenderOptions,
  targets: Target[],
  useWorker: boolean,
  signal?: AbortSignal,
): Promise<{ results: Results; worker: boolean }> {
  throwIfAborted(signal);
  const canWork =
    useWorker &&
    input instanceof Blob &&
    typeof Worker !== "undefined" &&
    typeof OffscreenCanvas !== "undefined" &&
    typeof URL !== "undefined" &&
    typeof URL.createObjectURL === "function";
  if (canWork) {
    try {
      return { results: await runInWorker(input as Blob, opts, targets, signal), worker: true };
    } catch (err) {
      if (!(err instanceof WorkerUnavailable)) throw err;
      // Blocked by a Content Security Policy, or the worker couldn't decode: use the main thread.
    }
  }
  return { results: await renderOnMain(input, opts, targets, signal), worker: false };
}

function displaySize(meta: ImageMetadata | undefined): { width?: number; height?: number } {
  if (!meta?.width || !meta.height) return {};
  const swap = (meta.orientation ?? 1) >= 5;
  return swap ? { width: meta.height, height: meta.width } : { width: meta.width, height: meta.height };
}

interface Prepared {
  name: string;
  bytes: Uint8Array;
  meta: ImageMetadata | undefined;
  inputType: string;
}

async function prepare(file: Blob, options: ShrinkOptions): Promise<Prepared> {
  if (typeof Blob === "undefined" || !(file instanceof Blob)) {
    throw new ShrinkrError("ERR_INVALID_INPUT", "Expected a File or Blob.");
  }
  checkOptions(options);
  throwIfAborted(options.signal);
  const name = (file as File).name ?? "image";
  const bytes = new Uint8Array(await file.arrayBuffer());
  let meta: ImageMetadata | undefined;
  try {
    meta = await readMetadata(bytes);
  } catch {
    meta = undefined; // not a format shrinkr parses (BMP, ICO...) or damaged: the browser may still decode it
  }
  return { name, bytes, meta, inputType: meta?.mimeType ?? file.type };
}

function renderOptions(options: EncodeOptions, types: string[]): RenderOptions {
  const quality = options.quality ?? 0.82;
  return {
    ...(options.maxBytes ? { maxBytes: options.maxBytes } : {}),
    ...(options.background ? { background: options.background } : {}),
    types,
    quality,
    minQuality: Math.min(options.minQuality ?? 0.5, quality),
    dom: false,
  };
}

function targetFrom(options: ResizeOptions, defaultLimits: boolean): Target {
  const exact = options.width !== undefined || options.height !== undefined;
  const t: Target = {};
  if (options.width !== undefined) t.width = options.width;
  if (options.height !== undefined) t.height = options.height;
  if (options.fit !== undefined) t.fit = options.fit;
  if (options.position !== undefined) t.position = options.position;
  if (options.enlarge) t.enlarge = true;
  const maxWidth = options.maxWidth ?? (defaultLimits && !exact ? 2048 : undefined);
  const maxHeight = options.maxHeight ?? (defaultLimits && !exact ? 2048 : undefined);
  if (maxWidth !== undefined) t.maxWidth = maxWidth;
  if (maxHeight !== undefined) t.maxHeight = maxHeight;
  if (options.maxPixels !== undefined) t.maxPixels = options.maxPixels;
  return t;
}

/** Decodes and renders, with the HEIC message and the `decode` hook. */
async function renderFile(file: Blob, p: Prepared, opts: RenderOptions, targets: Target[], options: EncodeOptions) {
  if (typeof createImageBitmap !== "function" && typeof document === "undefined") {
    throw new ShrinkrError("ERR_NOT_BROWSER", "shrinkr/browser needs a browser. On a server, use stripFile or stripMetadata.");
  }
  const useWorker = options.worker !== false;
  try {
    return await renderAnywhere(file, opts, targets, useWorker, options.signal);
  } catch (err) {
    if (!(err instanceof ShrinkrError) || err.code !== "ERR_DECODE") throw err;
    if (options.decode) {
      const decoded = await options.decode(file);
      return renderAnywhere(decoded, opts, targets, useWorker, options.signal);
    }
    if (p.meta?.format === "heic") {
      throw new ShrinkrError(
        "ERR_HEIC_UNSUPPORTED",
        "This browser can't decode HEIC images. Safari can; elsewhere, pass a `decode` function (for example one using a HEIC decoder library).",
        { cause: err },
      );
    }
    throw err;
  }
}

async function metaOf(blob: Blob): Promise<ImageMetadata | undefined> {
  try {
    return await readMetadata(blob);
  } catch {
    return undefined;
  }
}

async function transform(file: Blob, options: ShrinkOptions, mode: "shrink" | "convert", typesOf: (inputType: string) => string[]): Promise<ShrinkReport> {
  const p = await prepare(file, options);
  const { name, bytes, meta, inputType } = p;
  const types = typesOf(inputType);
  const target = targetFrom(options, mode === "shrink");
  const opts = renderOptions(options, types);

  const before: ImageSummary = { bytes: file.size, type: inputType, ...displaySize(meta), ...(meta ? { metadata: meta } : {}) };
  const shown = displaySize(meta);
  let untouched = false;
  if (shown.width && shown.height) {
    const l = computeLayout(shown.width, shown.height, target);
    untouched = l.width === shown.width && l.height === shown.height && l.sw === shown.width && l.sh === shown.height && l.dx === 0 && l.dy === 0;
  }
  const formatOk = options.format === undefined || options.format === "keep" || types[0] === inputType;
  const reusable = mode === "shrink" && meta !== undefined && RECODABLE.has(inputType) && untouched && formatOk;

  if (
    !options.force &&
    reusable &&
    !meta!.hasPrivateData &&
    file.size <= (options.skipBelow ?? 100_000) &&
    (!options.maxBytes || file.size <= options.maxBytes)
  ) {
    return {
      file: file instanceof File ? file : new File([file], outputName(name, inputType, inputType), { type: inputType }),
      skipped: true,
      before,
      after: { ...before },
      removed: [],
      worker: false,
    };
  }

  const run = await renderFile(file, p, opts, [target], options);
  const result = run.results[0]!;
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
  const afterMeta = await metaOf(outFile);
  const reused = output !== result.blob;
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

/**
 * Shrinks an image file and removes its metadata, and says what it did: the size and
 * metadata before and after, and what private data was removed.
 */
export async function shrinkWithReport(file: Blob, options: ShrinkOptions = {}): Promise<ShrinkReport> {
  return transform(file, options, "shrink", (inputType) => typesFor(options.format, inputType));
}

/** Shrinks an image file and removes its metadata. Resolves to the new File. */
export async function shrink(file: Blob, options?: ShrinkOptions): Promise<File> {
  return (await shrinkWithReport(file, options)).file;
}

/**
 * Converts an image to another format at its original size (unless resize options are
 * given), upright and without metadata. Throws ERR_FORMAT_UNSUPPORTED when the browser
 * can't encode the format.
 */
export async function convert(file: Blob, format: ConvertFormat, options: ConvertOptions = {}): Promise<File> {
  const type = STRICT[format];
  if (!type) throw new ShrinkrError("ERR_INVALID_INPUT", `Unknown format "${String(format)}". Use webp, jpeg, png or avif.`);
  return (await transform(file, { ...options, force: true }, "convert", () => [type])).file;
}

/**
 * Makes several widths of one image for responsive `srcset`s, decoding it once.
 * Widths larger than the original are left out (unless `enlarge`); if all are, you get one
 * image at the original width. Results are sorted by width.
 */
export async function shrinkSizes(file: Blob, widths: number[], options: SizesOptions = {}): Promise<SizedImage[]> {
  if (!Array.isArray(widths) || widths.length === 0) throw new ShrinkrError("ERR_INVALID_INPUT", "`widths` must be a non-empty array.");
  for (const w of widths) checkNumber("widths[]", w, 1);
  const p = await prepare(file, options);
  const types = typesFor(options.format, p.inputType);
  const unique = [...new Set(widths.map((w) => Math.round(w)))].sort((a, b) => a - b);
  const targets: Target[] = unique.map((width) => ({ width, skipLarger: true, ...(options.enlarge ? { enlarge: true } : {}) }));
  targets.push({}); // the original size, used only when every width is too large
  const { results } = await renderFile(file, p, renderOptions(options, types), targets, options);
  const picked = results.slice(0, -1).filter((r): r is RenderResult => r !== null);
  if (picked.length === 0) picked.push(results[results.length - 1]!);
  return picked.map((r) => ({
    width: r.width,
    height: r.height,
    file: new File([r.blob], sizedName(p.name, r.blob.type, r.width), { type: r.blob.type }),
  }));
}

/** Builds a `srcset` attribute value: "url 320w, url 640w". */
export function srcset(images: readonly { width: number; file?: File }[], urlFor: (image: { width: number; file?: File }, index: number) => string): string {
  return images.map((image, i) => `${urlFor(image, i)} ${image.width}w`).join(", ");
}

/**
 * Shrinks many files, a few at a time. Results come back in input order. A file that fails
 * gets an `error` instead of a `result`, and the others carry on (unless `stopOnError`).
 */
export async function shrinkAll(files: Iterable<Blob> | ArrayLike<Blob>, options: ShrinkAllOptions = {}): Promise<ShrinkAllItem[]> {
  const list = Array.from(files as ArrayLike<Blob>);
  const { concurrency, onProgress, stopOnError, ...shrinkOptions } = options;
  checkNumber("concurrency", concurrency, 1);
  checkOptions(shrinkOptions);
  let done = 0;
  const outcomes = await runPool(list, (file) => shrinkWithReport(file, shrinkOptions), {
    ...(concurrency !== undefined ? { concurrency } : {}),
    ...(stopOnError ? { stopOnError } : {}),
    ...(options.signal ? { signal: options.signal } : {}),
    onSettled: (index, outcome) => {
      done++;
      onProgress?.({
        done,
        total: list.length,
        file: list[index]!,
        index,
        ...(outcome.ok ? { result: outcome.value.file } : { error: outcome.error }),
      });
    },
  });
  return outcomes.map((o, i) => (o.ok ? { file: list[i]!, result: o.value.file, report: o.value } : { file: list[i]!, error: o.error }));
}
