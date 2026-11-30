// The decode, resize and encode pipeline for shrinkr/browser.
//
// Every function here is self-contained: it uses only its arguments, browser globals and
// the other functions in this file. shrinkr turns them into source text (fn.toString())
// to start a Web Worker from a Blob URL, so a separate worker file isn't needed.
// Don't import anything into these functions or reference module-level values.

/* eslint-disable @typescript-eslint/no-explicit-any */

export interface RenderOptions {
  maxWidth?: number;
  maxHeight?: number;
  maxPixels?: number;
  /** MIME types to try, in order. The first one the browser can encode wins. */
  types: string[];
  quality: number;
  minQuality: number;
  maxBytes?: number;
  background: string;
  /** Allow HTMLImageElement and <canvas> (main thread only). */
  dom: boolean;
}

export interface RenderResult {
  blob: Blob;
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  /** The quality used, for lossy formats. */
  quality?: number;
}

export interface Size {
  width: number;
  height: number;
}

/** Scales a size down (never up) to fit within the limits, keeping the aspect ratio. */
export function fitSize(width: number, height: number, maxWidth?: number, maxHeight?: number, maxPixels?: number): Size {
  let scale = 1;
  if (maxWidth && maxWidth > 0) scale = Math.min(scale, maxWidth / width);
  if (maxHeight && maxHeight > 0) scale = Math.min(scale, maxHeight / height);
  if (maxPixels && maxPixels > 0) scale = Math.min(scale, Math.sqrt(maxPixels / (width * height)));
  if (scale >= 1) return { width, height };
  let w = Math.max(1, Math.floor(width * scale));
  let h = Math.max(1, Math.floor(height * scale));
  // Rounding can't push past a limit.
  if (maxWidth && w > maxWidth) w = maxWidth;
  if (maxHeight && h > maxHeight) h = maxHeight;
  return { width: w, height: h };
}

/**
 * The sizes to draw through for a high-quality downscale: halve while the image is more
 * than twice the target, then draw at the target. Big one-step reductions look jagged.
 */
export function stepSizes(width: number, height: number, target: Size): Size[] {
  const steps: Size[] = [];
  let w = width;
  let h = height;
  while (w / 2 >= target.width * 2 && h / 2 >= target.height * 2 && steps.length < 16) {
    w = Math.round(w / 2);
    h = Math.round(h / 2);
    steps.push({ width: w, height: h });
  }
  // One more halving when that still leaves at least the target.
  if (w / 2 >= target.width && h / 2 >= target.height && (w > target.width * 1.5 || h > target.height * 1.5)) {
    w = Math.round(w / 2);
    h = Math.round(h / 2);
    if (w >= target.width && h >= target.height) steps.push({ width: w, height: h });
  }
  const last = steps[steps.length - 1];
  if (!last || last.width !== target.width || last.height !== target.height) steps.push(target);
  return steps;
}

/**
 * Finds the highest quality whose output fits in maxBytes, by binary search.
 * Returns undefined when even minQuality is too big.
 */
export async function searchQuality(
  encode: (quality: number) => Promise<Blob>,
  maxBytes: number,
  minQuality: number,
  maxQuality: number,
  rounds = 6,
): Promise<{ blob: Blob; quality: number } | undefined> {
  const top = await encode(maxQuality);
  if (top.size <= maxBytes) return { blob: top, quality: maxQuality };
  const bottom = await encode(minQuality);
  if (bottom.size > maxBytes) return undefined;
  let best = { blob: bottom, quality: minQuality };
  let lo = minQuality;
  let hi = maxQuality;
  for (let i = 0; i < rounds; i++) {
    const mid = Math.round(((lo + hi) / 2) * 1000) / 1000;
    if (mid <= lo || mid >= hi) break;
    const blob = await encode(mid);
    if (blob.size <= maxBytes) {
      best = { blob, quality: mid };
      lo = mid;
    } else {
      hi = mid;
    }
  }
  return best;
}

export function codeError(code: string, message: string): Error {
  const err = new Error(message) as Error & { code: string };
  err.code = code;
  return err;
}

/** Decodes (if needed), resizes and encodes. Runs in a worker or on the main thread. */
export async function render(input: any, opts: RenderOptions): Promise<RenderResult> {
  const offscreen = typeof OffscreenCanvas !== "undefined";
  const makeCanvas = (w: number, h: number): any => {
    if (offscreen) return new OffscreenCanvas(w, h);
    if (opts.dom && typeof document !== "undefined") {
      const c = document.createElement("canvas");
      c.width = w;
      c.height = h;
      return c;
    }
    throw codeError("ERR_NOT_BROWSER", "No canvas available: shrinkr/browser needs a browser.");
  };
  const context = (canvas: any): any => {
    const ctx = canvas.getContext("2d");
    if (!ctx) throw codeError("ERR_ENCODE", "Couldn't get a 2D canvas context.");
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = "high";
    return ctx;
  };

  let source: any = input;
  let created = false;
  if (typeof Blob !== "undefined" && input instanceof Blob) {
    created = true;
    source = undefined;
    if (typeof createImageBitmap === "function") {
      try {
        source = await createImageBitmap(input, { imageOrientation: "from-image" } as ImageBitmapOptions);
      } catch {
        source = undefined;
      }
    }
    if (!source && opts.dom && typeof Image !== "undefined") {
      const url = URL.createObjectURL(input);
      try {
        const img = new Image();
        img.src = url;
        await img.decode();
        source = img;
      } catch {
        source = undefined;
      } finally {
        URL.revokeObjectURL(url);
      }
    }
    if (!source) throw codeError("ERR_DECODE", "This browser can't decode the image.");
  }
  if (typeof ImageData !== "undefined" && source instanceof ImageData) {
    const c = makeCanvas(source.width, source.height);
    context(c).putImageData(source, 0, 0);
    source = c;
  }

  const sourceWidth: number = source.naturalWidth || source.displayWidth || source.width;
  const sourceHeight: number = source.naturalHeight || source.displayHeight || source.height;
  if (!sourceWidth || !sourceHeight) throw codeError("ERR_DECODE", "The image has no size.");

  const draw = (target: { width: number; height: number }): any => {
    let current: any = source;
    let canvas: any;
    for (const step of stepSizes(sourceWidth, sourceHeight, target)) {
      const next = makeCanvas(step.width, step.height);
      context(next).drawImage(current, 0, 0, step.width, step.height);
      if (canvas && "width" in canvas) {
        canvas.width = 0; // free memory early
        canvas.height = 0;
      }
      canvas = next;
      current = next;
    }
    return canvas;
  };

  const encodeAs = async (canvas: any, type: string, quality: number): Promise<Blob> => {
    let target = canvas;
    if (type === "image/jpeg") {
      // JPEG has no transparency: put the image on a solid background.
      target = makeCanvas(canvas.width, canvas.height);
      const ctx = context(target);
      ctx.fillStyle = opts.background;
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.drawImage(canvas, 0, 0);
    }
    if (typeof target.convertToBlob === "function") return target.convertToBlob({ type, quality });
    return new Promise<Blob>((resolve, reject) =>
      target.toBlob(
        (blob: Blob | null) => (blob ? resolve(blob) : reject(codeError("ERR_ENCODE", "The browser couldn't encode the image."))),
        type,
        quality,
      ),
    );
  };

  // The first type the browser really produces (unsupported types come back as PNG).
  const pickType = async (canvas: any): Promise<{ type: string; blob: Blob }> => {
    for (const type of opts.types) {
      const blob = await encodeAs(canvas, type, opts.quality);
      if (blob.type === type) return { type, blob };
    }
    throw codeError("ERR_ENCODE", `The browser can't encode any of: ${opts.types.join(", ")}.`);
  };

  let size = fitSize(sourceWidth, sourceHeight, opts.maxWidth, opts.maxHeight, opts.maxPixels);
  let canvas = draw(size);
  const picked = await pickType(canvas);
  const type = picked.type;
  const lossy = type !== "image/png";
  let blob = picked.blob;
  let quality: number | undefined = lossy ? opts.quality : undefined;

  if (opts.maxBytes && blob.size > opts.maxBytes) {
    for (let round = 0; round < 10; round++) {
      if (lossy) {
        const found = await searchQuality((q) => encodeAs(canvas, type, q), opts.maxBytes, opts.minQuality, opts.quality);
        if (found) {
          blob = found.blob;
          quality = found.quality;
          break;
        }
        blob = await encodeAs(canvas, type, opts.minQuality);
        quality = opts.minQuality;
      }
      // Still too big: make the image smaller and try again.
      const factor = Math.max(0.5, Math.min(0.9, Math.sqrt(opts.maxBytes / blob.size) * 0.95));
      const next = { width: Math.max(1, Math.floor(size.width * factor)), height: Math.max(1, Math.floor(size.height * factor)) };
      if (next.width < 16 && next.height < 16) break;
      size = next;
      canvas = draw(size);
      if (!lossy) {
        blob = await encodeAs(canvas, type, opts.quality);
        if (blob.size <= opts.maxBytes) break;
      }
    }
    if (blob.size > opts.maxBytes) {
      throw codeError("ERR_MAX_BYTES", `Couldn't get the image under ${opts.maxBytes} bytes.`);
    }
  }

  if (created && typeof source.close === "function") source.close();
  return { blob, width: size.width, height: size.height, sourceWidth, sourceHeight, ...(quality !== undefined ? { quality } : {}) };
}

/** Source code for the worker: the functions above, and a message handler. */
export function workerSource(): string {
  return [
    fitSize,
    stepSizes,
    searchQuality,
    codeError,
    render,
  ]
    .map((fn) => fn.toString())
    .concat([
      `self.onmessage = async (event) => {
  try {
    const result = await ${render.name}(event.data.input, event.data.opts);
    self.postMessage({ ok: true, result });
  } catch (err) {
    self.postMessage({ ok: false, code: (err && err.code) || "", message: String((err && err.message) || err) });
  }
};`,
    ])
    .join("\n");
}
