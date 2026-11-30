import { describe, expect, it } from "vitest";
import { outputName } from "../src/names.js";
import { fitSize, searchQuality, stepSizes, workerSource } from "../src/render.js";

describe("fitSize", () => {
  it("never scales up", () => {
    expect(fitSize(800, 600, 2048, 2048)).toEqual({ width: 800, height: 600 });
  });
  it("fits the longer side and keeps the aspect ratio", () => {
    expect(fitSize(4032, 3024, 2048, 2048)).toEqual({ width: 2048, height: 1536 });
    expect(fitSize(3024, 4032, 2048, 2048)).toEqual({ width: 1536, height: 2048 });
    expect(fitSize(4000, 1000, 1000, 1000)).toEqual({ width: 1000, height: 250 });
  });
  it("honours maxPixels", () => {
    const s = fitSize(4000, 3000, undefined, undefined, 1_000_000);
    expect(s.width * s.height).toBeLessThanOrEqual(1_000_000);
    expect(s.width / s.height).toBeCloseTo(4 / 3, 2);
  });
  it("never returns zero", () => {
    expect(fitSize(10_000, 1, 100, 100)).toEqual({ width: 100, height: 1 });
  });
});

describe("stepSizes", () => {
  it("halves while the image is much bigger than the target, and ends on the target", () => {
    const steps = stepSizes(8000, 6000, { width: 1000, height: 750 });
    expect(steps.at(-1)).toEqual({ width: 1000, height: 750 });
    expect(steps[0]).toEqual({ width: 4000, height: 3000 });
    for (let i = 1; i < steps.length; i++) expect(steps[i]!.width).toBeLessThan(steps[i - 1]!.width);
    for (const s of steps) expect(s.width).toBeGreaterThanOrEqual(1000);
  });
  it("draws once for small reductions", () => {
    expect(stepSizes(1200, 900, { width: 1000, height: 750 })).toEqual([{ width: 1000, height: 750 }]);
  });
});

describe("searchQuality", () => {
  // A fake encoder: size grows with quality.
  const encoder = () => {
    const calls: number[] = [];
    const encode = async (q: number) => {
      calls.push(q);
      return new Blob([new Uint8Array(Math.round(10_000 + q * 90_000))]);
    };
    return { calls, encode };
  };

  it("returns the top quality when it already fits", async () => {
    const { encode, calls } = encoder();
    const r = await searchQuality(encode, 1_000_000, 0.5, 0.82);
    expect(r?.quality).toBe(0.82);
    expect(calls).toEqual([0.82]);
  });

  it("finds a quality that fits, close to the best possible", async () => {
    const { encode, calls } = encoder();
    const r = await searchQuality(encode, 60_000, 0.3, 0.9);
    // 10000 + q*90000 <= 60000  =>  q <= 0.555
    expect(r!.blob.size).toBeLessThanOrEqual(60_000);
    expect(r!.quality).toBeGreaterThan(0.53);
    expect(r!.quality).toBeLessThanOrEqual(0.556);
    expect(calls.length).toBeLessThanOrEqual(8);
  });

  it("returns undefined when even the lowest quality is too big", async () => {
    const { encode } = encoder();
    expect(await searchQuality(encode, 20_000, 0.5, 0.9)).toBeUndefined();
  });
});

describe("outputName", () => {
  it("changes the extension when the type changes", () => {
    expect(outputName("IMG_0001.HEIC", "image/heic", "image/webp")).toBe("IMG_0001.webp");
    expect(outputName("photo.png", "image/png", "image/jpeg")).toBe("photo.jpg");
    expect(outputName("archive.tar.png", "image/png", "image/webp")).toBe("archive.tar.webp");
    expect(outputName("", "image/png", "image/webp")).toBe("image.webp");
    expect(outputName("noext", "image/png", "image/webp")).toBe("noext.webp");
  });
  it("keeps the name when the type is the same", () => {
    expect(outputName("photo.jpeg", "image/jpeg", "image/jpeg")).toBe("photo.jpeg");
  });
});

describe("workerSource", () => {
  it("is valid, self-contained JavaScript", () => {
    const src = workerSource();
    expect(() => new Function(src)).not.toThrow();
    // The worker functions must not reach for imports or module-level names.
    expect(src).not.toMatch(/\bimport\b|\brequire\(|__vite|exports\./);
    expect(src).toContain("self.onmessage");
  });
});
