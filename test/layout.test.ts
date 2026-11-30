import { describe, expect, it } from "vitest";
import { srcset } from "../src/browser.js";
import { sizedName } from "../src/names.js";
import { runPool } from "../src/pool.js";
import { computeLayout, scaleLayout, skipTarget } from "../src/render.js";

describe("computeLayout: inside (default)", () => {
  it("keeps the source size with no limits", () => {
    expect(computeLayout(800, 600, {})).toMatchObject({ width: 800, height: 600, sx: 0, sy: 0, sw: 800, sh: 600, dw: 800, dh: 600 });
  });
  it("treats width and height as limits", () => {
    expect(computeLayout(4000, 3000, { width: 1000, height: 1000 })).toMatchObject({ width: 1000, height: 750 });
    expect(computeLayout(4000, 3000, { width: 400 })).toMatchObject({ width: 400, height: 300 });
    expect(computeLayout(4000, 3000, { height: 300 })).toMatchObject({ width: 400, height: 300 });
  });
  it("only enlarges with enlarge: true", () => {
    expect(computeLayout(100, 50, { width: 400 })).toMatchObject({ width: 100, height: 50 });
    expect(computeLayout(100, 50, { width: 400, enlarge: true })).toMatchObject({ width: 400, height: 200 });
  });
  it("a single dimension ignores fit", () => {
    expect(computeLayout(4000, 3000, { width: 400, fit: "cover" })).toMatchObject({ width: 400, height: 300, sw: 4000, sh: 3000 });
  });
});

describe("computeLayout: cover", () => {
  it("fills the box and crops the overflow in the center", () => {
    const l = computeLayout(4000, 3000, { width: 400, height: 400, fit: "cover" });
    expect(l).toMatchObject({ width: 400, height: 400, sw: 3000, sh: 3000, sx: 500, sy: 0, dx: 0, dy: 0, dw: 400, dh: 400 });
  });
  it("crops at the requested position", () => {
    expect(computeLayout(4000, 3000, { width: 400, height: 400, fit: "cover", position: "left" }).sx).toBe(0);
    expect(computeLayout(4000, 3000, { width: 400, height: 400, fit: "cover", position: "right" }).sx).toBe(1000);
    const tall = { width: 400, height: 400, fit: "cover" as const };
    expect(computeLayout(3000, 4000, { ...tall, position: "top" }).sy).toBe(0);
    expect(computeLayout(3000, 4000, { ...tall, position: "bottom" }).sy).toBe(1000);
    expect(computeLayout(3000, 4000, tall).sy).toBe(500);
  });
  it("without enlarge, a box bigger than the source shrinks but keeps its shape", () => {
    const l = computeLayout(300, 200, { width: 400, height: 400, fit: "cover" });
    expect(l).toMatchObject({ width: 200, height: 200, sw: 200, sh: 200, sx: 50, sy: 0 });
  });
  it("with enlarge, the box is kept exactly", () => {
    expect(computeLayout(300, 200, { width: 400, height: 400, fit: "cover", enlarge: true })).toMatchObject({ width: 400, height: 400, sw: 200, sh: 200 });
  });
});

describe("computeLayout: contain", () => {
  it("fits inside and pads, centered", () => {
    const l = computeLayout(4000, 2000, { width: 400, height: 400, fit: "contain" });
    expect(l).toMatchObject({ width: 400, height: 400, dx: 0, dy: 100, dw: 400, dh: 200, sw: 4000, sh: 2000 });
  });
  it("places the image at the position", () => {
    expect(computeLayout(4000, 2000, { width: 400, height: 400, fit: "contain", position: "top" }).dy).toBe(0);
    expect(computeLayout(4000, 2000, { width: 400, height: 400, fit: "contain", position: "bottom" }).dy).toBe(200);
  });
  it("doesn't enlarge a small image: it's padded at its own size", () => {
    expect(computeLayout(200, 100, { width: 400, height: 400, fit: "contain" })).toMatchObject({ width: 400, height: 400, dx: 100, dy: 150, dw: 200, dh: 100 });
  });
});

describe("computeLayout: fill", () => {
  it("stretches to the box", () => {
    expect(computeLayout(4000, 3000, { width: 500, height: 100, fit: "fill" })).toMatchObject({ width: 500, height: 100, sw: 4000, sh: 3000, dw: 500, dh: 100 });
  });
  it("doesn't stretch past the source without enlarge", () => {
    const l = computeLayout(300, 300, { width: 600, height: 400, fit: "fill" });
    expect(l.width).toBeLessThanOrEqual(300);
    expect(l.width / l.height).toBeCloseTo(1.5, 1);
  });
});

describe("computeLayout: max limits apply on top of any fit", () => {
  it("scales the whole layout down", () => {
    const l = computeLayout(4000, 3000, { width: 1000, height: 1000, fit: "contain", maxWidth: 500 });
    expect(l).toMatchObject({ width: 500, height: 500, dw: 500, dh: 375 });
    expect(l.dy).toBe(63);
  });
  it("maxPixels", () => {
    const l = computeLayout(4000, 3000, { maxPixels: 1_000_000 });
    expect(l.width * l.height).toBeLessThanOrEqual(1_000_000);
  });
});

describe("scaleLayout", () => {
  it("scales the canvas and destination, not the source rectangle", () => {
    const l = computeLayout(4000, 3000, { width: 400, height: 400, fit: "cover" });
    expect(scaleLayout(l, 0.5)).toMatchObject({ width: 200, height: 200, dw: 200, dh: 200, sw: 3000, sx: 500 });
  });
});

describe("responsive sizes", () => {
  it("skips widths larger than the source unless enlarge", () => {
    expect(skipTarget({ width: 1280, skipLarger: true }, 1000)).toBe(true);
    expect(skipTarget({ width: 640, skipLarger: true }, 1000)).toBe(false);
    expect(skipTarget({ width: 1280, skipLarger: true, enlarge: true }, 1000)).toBe(false);
    expect(skipTarget({ width: 1280 }, 1000)).toBe(false);
  });
  it("names files by width", () => {
    expect(sizedName("photo.jpg", "image/webp", 640)).toBe("photo-640.webp");
    expect(sizedName("", "image/jpeg", 320)).toBe("image-320.jpg");
  });
  it("srcset", () => {
    const images = [{ width: 320 }, { width: 640 }];
    expect(srcset(images, (img) => `/img/${img.width}.webp`)).toBe("/img/320.webp 320w, /img/640.webp 640w");
  });
});

describe("runPool", () => {
  const delay = (ms: number) => new Promise((r) => setTimeout(r, ms));

  it("keeps input order, limits concurrency and reports progress as items finish", async () => {
    let running = 0;
    let peak = 0;
    const settled: number[] = [];
    const out = await runPool(
      [30, 5, 20, 1, 10],
      async (ms, i) => {
        running++;
        peak = Math.max(peak, running);
        await delay(ms);
        running--;
        return i * 10;
      },
      { concurrency: 2, onSettled: (i) => settled.push(i) },
    );
    expect(out.map((o) => (o.ok ? o.value : null))).toEqual([0, 10, 20, 30, 40]);
    expect(peak).toBe(2);
    expect(settled).toHaveLength(5);
    expect(settled).not.toEqual([0, 1, 2, 3, 4]); // finishing order, not input order
  });

  it("carries on after an error", async () => {
    const out = await runPool([1, 2, 3], async (n) => {
      if (n === 2) throw new Error("bad");
      return n;
    });
    expect(out[0]).toEqual({ ok: true, value: 1 });
    expect(out[1]).toMatchObject({ ok: false });
    expect(out[2]).toEqual({ ok: true, value: 3 });
  });

  it("stopOnError rejects with the first error and starts nothing new", async () => {
    const started: number[] = [];
    await expect(
      runPool(
        [1, 2, 3, 4, 5],
        async (n) => {
          started.push(n);
          await delay(5);
          if (n === 1) throw new Error("first");
          return n;
        },
        { concurrency: 1, stopOnError: true },
      ),
    ).rejects.toThrow("first");
    expect(started).toEqual([1]);
  });

  it("an abort signal rejects with its reason and stops scheduling", async () => {
    const controller = new AbortController();
    const started: number[] = [];
    const promise = runPool(
      [1, 2, 3, 4],
      async (n) => {
        started.push(n);
        await delay(20);
        return n;
      },
      { concurrency: 1, signal: controller.signal },
    );
    setTimeout(() => controller.abort(new Error("stop")), 5);
    await expect(promise).rejects.toThrow("stop");
    expect(started).toEqual([1]);
  });
});
