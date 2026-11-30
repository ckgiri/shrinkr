// The decode, resize and encode pipeline for shrinkr/browser.
//
// Every function here is self-contained: it uses only its arguments, browser globals and
// the other functions in this file. shrinkr turns them into source text (fn.toString())
// to start a Web Worker from a Blob URL, so a separate worker file isn't needed.
// Don't import anything into these functions or reference module-level values.

/* eslint-disable @typescript-eslint/no-explicit-any */

export type Fit = "inside" | "cover" | "contain" | "fill";
export type Position = "center" | "top" | "bottom" | "left" | "right";

/** The size and shape of one output image. */
export interface Target {
  /** Exact width, or the width limit with fit "inside". */
  width?: number;
  height?: number;
  fit?: Fit;
  position?: Position;
  /** Allow output larger than the source. */
  enlarge?: boolean;
  maxWidth?: number;
  maxHeight?: number;
  maxPixels?: number;
  /** Leave this target out when it would be wider than the source (responsive sizes). */
  skipLarger?: boolean;
}

export interface RenderOptions {
  /** MIME types to try, in order. The first one the browser can encode wins. */
  types: string[];
  quality: number;
  minQuality: number;
  maxBytes?: number;
  /** Padding for fit "contain", and the fill behind transparent pixels in JPEG output. */
  background?: string;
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

/** Where to draw: the canvas size, the part of the source to use, and where it goes. */
export interface Layout {
  width: number;
  height: number;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
  dx: number;
  dy: number;
  dw: number;
  dh: number;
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
 * Works out the output size and the source and destination rectangles for a target.
 * - inside: fit within width/height (and the max limits), keeping the aspect ratio.
 * - cover: fill width × height exactly, cropping the overflow at `position`.
 * - contain: fit inside width × height, and pad the rest.
 * - fill: stretch to width × height.
 * Without `enlarge`, the image is never drawn bigger than the source. For cover and fill,
 * a box bigger than the source shrinks (keeping its shape); for contain, the box stays and
 * the image is padded.
 */
export function computeLayout(srcW: number, srcH: number, t: Target): Layout {
  const fit = t.width && t.height ? (t.fit ?? "inside") : "inside";
  const pos = t.position ?? "center";
  const whole = { sx: 0, sy: 0, sw: srcW, sh: srcH };
  let out: Layout;
  if (fit === "inside") {
    let w = srcW;
    let h = srcH;
    if (t.enlarge && (t.width || t.height)) {
      const s = Math.min(t.width ? t.width / srcW : Infinity, t.height ? t.height / srcH : Infinity);
      w = Math.max(1, Math.round(srcW * s));
      h = Math.max(1, Math.round(srcH * s));
    }
    const size = fitSize(w, h, t.width, t.height);
    out = { width: size.width, height: size.height, ...whole, dx: 0, dy: 0, dw: size.width, dh: size.height };
  } else {
    let bw = t.width!;
    let bh = t.height!;
    if (!t.enlarge && fit !== "contain") {
      // Cover needs the source to reach both sides; fill must not stretch past the source.
      const limit = fit === "cover" ? Math.min(srcW / bw, srcH / bh) : Math.min(srcW / bw, srcH / bh, 1);
      if (limit < 1) {
        bw = Math.max(1, Math.floor(bw * limit));
        bh = Math.max(1, Math.floor(bh * limit));
      }
    }
    if (fit === "fill") {
      out = { width: bw, height: bh, ...whole, dx: 0, dy: 0, dw: bw, dh: bh };
    } else if (fit === "cover") {
      const scale = Math.max(bw / srcW, bh / srcH);
      const sw = Math.min(srcW, bw / scale);
      const sh = Math.min(srcH, bh / scale);
      const sx = pos === "left" ? 0 : pos === "right" ? srcW - sw : (srcW - sw) / 2;
      const sy = pos === "top" ? 0 : pos === "bottom" ? srcH - sh : (srcH - sh) / 2;
      out = { width: bw, height: bh, sx, sy, sw, sh, dx: 0, dy: 0, dw: bw, dh: bh };
    } else {
      let scale = Math.min(bw / srcW, bh / srcH);
      if (!t.enlarge) scale = Math.min(scale, 1);
      const dw = Math.max(1, Math.round(srcW * scale));
      const dh = Math.max(1, Math.round(srcH * scale));
      const dx = pos === "left" ? 0 : pos === "right" ? bw - dw : Math.floor((bw - dw) / 2);
      const dy = pos === "top" ? 0 : pos === "bottom" ? bh - dh : Math.floor((bh - dh) / 2);
      out = { width: bw, height: bh, ...whole, dx, dy, dw, dh };
    }
  }
  // The max limits apply to the final canvas, whatever the fit.
  const limited = fitSize(out.width, out.height, t.maxWidth, t.maxHeight, t.maxPixels);
  if (limited.width !== out.width || limited.height !== out.height) out = scaleLayout(out, limited.width / out.width, limited);
  return out;
}

/** True when a responsive-size target is wider than the source and should be left out. */
export function skipTarget(t: Target, sourceWidth: number): boolean {
  return !!(t.skipLarger && !t.enlarge && t.width && t.width > sourceWidth);
}

/** Scales the canvas and destination of a layout; the source rectangle stays. */
export function scaleLayout(l: Layout, factor: number, size?: Size): Layout {
  const width = size ? size.width : Math.max(1, Math.floor(l.width * factor));
  const height = size ? size.height : Math.max(1, Math.floor(l.height * factor));
  const fx = width / l.width;
  const fy = height / l.height;
  return {
    ...l,
    width,
    height,
    dx: Math.round(l.dx * fx),
    dy: Math.round(l.dy * fy),
    dw: Math.max(1, Math.round(l.dw * fx)),
    dh: Math.max(1, Math.round(l.dh * fy)),
  };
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

/**
 * Decodes (if needed) once, then resizes and encodes once per target. Runs in a worker or
 * on the main thread. Results line up with targets; a skipped target gives null.
 */
export async function render(input: any, opts: RenderOptions, targets: Target[], aborted?: () => boolean): Promise<(RenderResult | null)[]> {
  const offscreen = typeof OffscreenCanvas !== "undefined";
  const checkAbort = () => {
    if (aborted && aborted()) throw codeError("ERR_ABORTED", "Aborted.");
  };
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
  checkAbort();

  const draw = (l: Layout): any => {
    // Step down from the source rectangle to the destination size, then place it.
    let current: any = source;
    let rect = [l.sx, l.sy, l.sw, l.sh];
    const steps = stepSizes(Math.round(l.sw), Math.round(l.sh), { width: l.dw, height: l.dh });
    for (const step of steps.slice(0, -1)) {
      const next = makeCanvas(step.width, step.height);
      context(next).drawImage(current, rect[0], rect[1], rect[2], rect[3], 0, 0, step.width, step.height);
      if (current !== source) {
        current.width = 0; // free memory early
        current.height = 0;
      }
      current = next;
      rect = [0, 0, step.width, step.height];
    }
    const canvas = makeCanvas(l.width, l.height);
    const ctx = context(canvas);
    if (opts.background && (l.dx > 0 || l.dy > 0 || l.dw < l.width || l.dh < l.height)) {
      ctx.fillStyle = opts.background;
      ctx.fillRect(0, 0, l.width, l.height);
    }
    ctx.drawImage(current, rect[0], rect[1], rect[2], rect[3], l.dx, l.dy, l.dw, l.dh);
    if (current !== source) {
      current.width = 0;
      current.height = 0;
    }
    return canvas;
  };

  const encodeAs = async (canvas: any, type: string, quality: number): Promise<Blob> => {
    checkAbort();
    let target = canvas;
    if (type === "image/jpeg") {
      // JPEG has no transparency: put the image on a solid background.
      target = makeCanvas(canvas.width, canvas.height);
      const ctx = context(target);
      ctx.fillStyle = opts.background || "#fff";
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
  let chosen: string | undefined;
  const pickType = async (canvas: any): Promise<{ type: string; blob: Blob }> => {
    if (chosen) return { type: chosen, blob: await encodeAs(canvas, chosen, opts.quality) };
    for (const type of opts.types) {
      const blob = await encodeAs(canvas, type, opts.quality);
      if (blob.type === type) {
        chosen = type;
        return { type, blob };
      }
    }
    throw codeError("ERR_FORMAT_UNSUPPORTED", `This browser can't encode ${opts.types.join(" or ")}.`);
  };

  const results: (RenderResult | null)[] = [];
  for (const target of targets) {
    if (skipTarget(target, sourceWidth)) {
      results.push(null);
      continue;
    }
    let layout = computeLayout(sourceWidth, sourceHeight, target);
    let canvas = draw(layout);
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
        const next = scaleLayout(layout, factor);
        if (next.width < 16 && next.height < 16) break;
        layout = next;
        canvas = draw(layout);
        if (!lossy) {
          blob = await encodeAs(canvas, type, opts.quality);
          if (blob.size <= opts.maxBytes) break;
        }
      }
      if (blob.size > opts.maxBytes) {
        throw codeError("ERR_MAX_BYTES", `Couldn't get the image under ${opts.maxBytes} bytes.`);
      }
    }
    results.push({
      blob,
      width: layout.width,
      height: layout.height,
      sourceWidth,
      sourceHeight,
      ...(quality !== undefined ? { quality } : {}),
    });
  }

  if (created && typeof source.close === "function") source.close();
  return results;
}

/** Source code for the worker: the functions above, and a message handler. */
export function workerSource(): string {
  return [fitSize, computeLayout, skipTarget, scaleLayout, stepSizes, searchQuality, codeError, render]
    .map((fn) => fn.toString())
    .concat([
      `self.onmessage = async (event) => {
  try {
    const results = await ${render.name}(event.data.input, event.data.opts, event.data.targets);
    self.postMessage({ ok: true, results });
  } catch (err) {
    self.postMessage({ ok: false, code: (err && err.code) || "", message: String((err && err.message) || err) });
  }
};`,
    ])
    .join("\n");
}
