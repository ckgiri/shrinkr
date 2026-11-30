const EXTENSIONS: Record<string, string> = {
  "image/webp": "webp",
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/avif": "avif",
};

/** The file name with the extension for `type`. Keeps the name as it is when the type didn't change. */
export function outputName(name: string, fromType: string, toType: string): string {
  const base = name || "image";
  if (fromType === toType && /\.[a-z0-9]+$/i.test(base)) return base;
  const ext = EXTENSIONS[toType] ?? "img";
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  return `${stem}.${ext}`;
}

/** "photo.jpg" at 640 wide as WebP: "photo-640.webp". */
export function sizedName(name: string, toType: string, width: number): string {
  const base = name || "image";
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  return `${stem}-${width}.${EXTENSIONS[toType] ?? "img"}`;
}
