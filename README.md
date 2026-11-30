<div align="center">

<h1>
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/ckgiri/shrinkr/main/docs/shrinkr-logo-dark.png">
    <img src="https://raw.githubusercontent.com/ckgiri/shrinkr/main/docs/shrinkr-logo.png" alt="shrinkr" width="300">
  </picture>
</h1>

<h3>Resize, compress and convert images in the browser.</h3>

<p>
  <a href="https://www.npmjs.com/package/shrinkr"><img src="https://img.shields.io/npm/v/shrinkr?color=blue" alt="npm version"></a>
  <a href="https://github.com/ckgiri/shrinkr/actions/workflows/ci.yml"><img src="https://github.com/ckgiri/shrinkr/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://www.npmjs.com/package/shrinkr?activeTab=dependencies"><img src="https://img.shields.io/badge/dependencies-0-brightgreen" alt="zero dependencies"></a>
  <a href="https://www.npmjs.com/package/shrinkr"><img src="https://img.shields.io/npm/types/shrinkr" alt="TypeScript types included"></a>
  <a href="LICENSE"><img src="https://img.shields.io/npm/l/shrinkr" alt="MIT license"></a>
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/contributions-welcome-brightgreen" alt="contributions welcome"></a>
</p>

<p>
  <a href="https://shrinkr-app.vercel.app"><b>Try it live</b></a> ·
  <a href="#installation">Installation</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#recipes">Recipes</a> ·
  <a href="#what-it-removes">What it removes</a> ·
  <a href="#api">API</a> ·
  <a href="#options">Options</a> ·
  <a href="#browser-support">Browser support</a> ·
  <a href="#limits">Limits</a> ·
  <a href="#contributing">Contributing</a> ·
  <a href="#sponsors">Sponsors</a>
</p>

</div>

**shrinkr** is a fast, lightweight image resizer, compressor and converter for the browser. It resizes, crops, compresses and converts images (JPEG, PNG, WebP) with the browser's own decoder, runs in a Web Worker, and has zero dependencies. It also reads and removes EXIF and other metadata, such as GPS coordinates and camera details, in the browser and in Node.js, without re-encoding the image.

**[Try it live →](https://shrinkr-app.vercel.app)** compress, resize and convert images, and remove EXIF metadata, right in your browser.

```js
import { shrink, convert } from "shrinkr/browser";

// Resize to fit 2048×2048 and compress to WebP. EXIF metadata is removed.
const photo = await shrink(file);

// Convert to JPEG at the original size.
const jpeg = await convert(file, "jpeg");

// A 400×400 avatar, cropped to fill the square.
const avatar = await shrink(file, { width: 400, height: 400, fit: "cover" });
```

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/ckgiri/shrinkr/main/docs/shrinkr-preview-dark.png">
    <img src="https://raw.githubusercontent.com/ckgiri/shrinkr/main/docs/shrinkr-preview.png" alt="A 4032 × 3024 JPEG photo of 3.7 MB from an iPhone 15 Pro, with GPS coordinates 19.0760° N, 72.8777° E, the camera serial number and the date taken in its EXIF data. After shrink() it is a 2048 × 1536 WebP of 95 KB, about 40 times smaller, and the location, serial number and date are removed." width="100%">
  </picture>
</p>

## Why

- **Upload size.** Phone photos are usually 3 to 12 MB and 12 to 48 megapixels, while most sites display them at 1 or 2 megapixels. Resizing and compressing in the browser makes uploads faster and saves bandwidth and storage.
- **Metadata.** Photos often carry EXIF data such as GPS coordinates, the date taken and the camera's serial number. shrinkr removes it when it re-encodes, and can strip it losslessly in the browser or on the server.

## ✨ Features

- 📐 **Resize**: fit within a maximum width, height or pixel count, with high-quality step-down scaling; never enlarges unless asked
- ✂️ **Crop and fit**: exact sizes with `fit: "cover"` (crop), `"contain"` (pad with a color) or `"fill"` (stretch), and a crop position
- 🗜️ **Compress**: set the quality, or a target file size with `maxBytes`
- 🔁 **Convert**: WebP, JPEG and PNG, and AVIF where the browser can encode it; transparent images get a background color in JPEG
- 🖼️ **Responsive sizes**: several widths from one decode with `shrinkSizes`, and a `srcset` helper
- 📦 **Batch processing**: `shrinkAll` with a concurrency limit, progress events, per-file errors and an `AbortSignal`
- 🧵 **Web Worker**: runs off the main thread with no extra file to host, and falls back to the main thread under a strict Content Security Policy
- 📍 **EXIF metadata removal**: GPS coordinates, dates, serial numbers, names, software, comments, thumbnails, XMP and IPTC; lossless, so the image data doesn't change
- 🔍 **Read metadata**: GPS coordinates, date taken, camera, orientation and every metadata block in JPEG, PNG, WebP, HEIC and AVIF files
- 🖥️ **Node.js**: `shrinkr/node` strips uploaded files on the server, with no native modules
- 🛡️ **Robust**: bounded parsing of damaged and hostile files, clear `ShrinkrError` codes, fuzz-tested
- 📦 **Zero dependencies**: about 17 KB minified and gzipped for the browser entry, 12 KB for metadata only, with TypeScript types

## Installation

```bash
npm install shrinkr
```

Three entries:

| Import | Use it for | Runs in |
|---|---|---|
| `shrinkr/browser` | `shrink`, `convert`, `shrinkSizes`, `shrinkAll`: resize, crop, compress and convert, plus everything in `shrinkr` | Browsers |
| `shrinkr` | `readMetadata`, `stripMetadata`, `hasPrivateData`: read and remove metadata, losslessly | Anywhere: browsers, Node.js 18+, Deno, Bun, edge runtimes |
| `shrinkr/node` | `stripFile`, `stripBuffer`, `readFileMetadata`, plus everything in `shrinkr` | Node.js |

## Quick start

### Resize and compress

```js
import { shrink } from "shrinkr/browser";

const small = await shrink(file); // fits 2048×2048, WebP, quality 0.82
const smaller = await shrink(file, { maxWidth: 1200, quality: 0.7 });
const underOneMb = await shrink(file, { maxBytes: 1_000_000 });
```

`shrink` resolves to a `File` named after the input with the new extension: `IMG_1234.jpg` becomes `IMG_1234.webp`. Files that are already small, fit the limits and have no metadata to remove come back unchanged.

### Exact size

```js
const square = await shrink(file, { width: 400, height: 400, fit: "cover" }); // crop to fill
const boxed = await shrink(file, { width: 400, height: 400, fit: "contain", background: "#fff" }); // pad
const banner = await shrink(file, { width: 1200, height: 300, fit: "cover", position: "top" });
```

### Convert

```js
import { convert } from "shrinkr/browser";

const jpeg = await convert(pngFile, "jpeg"); // same size, transparent areas become white
const webp = await convert(file, "webp", { quality: 0.9 });
```

### Read and remove metadata

```js
import { readMetadata, stripMetadata } from "shrinkr";

const meta = await readMetadata(file);
meta.gps;         // { latitude: 51.5007, longitude: -0.1246 }
meta.takenAt;     // Date
meta.camera;      // { make: "Apple", model: "iPhone 15 Pro", serial: "..." }
meta.privateData; // ["gps", "date", "serial", "software"]

const clean = await stripMetadata(file); // a File, same pixels, no GPS
```

## Recipes

### Avatar, 400×400

```js
import { shrink } from "shrinkr/browser";

const avatar = await shrink(file, { width: 400, height: 400, fit: "cover", format: "webp", quality: 0.85 });
```

The center of the image is kept; use `position: "top"` for portraits. Images smaller than 400 pixels come back as the largest square they fill, not stretched; pass `enlarge: true` for exactly 400×400.

### Responsive images with srcset

```js
import { shrinkSizes, srcset } from "shrinkr/browser";

const images = await shrinkSizes(file, [320, 640, 1280]); // [{ width, height, file }], decoded once

const urls = await Promise.all(images.map((image) => uploadAndGetUrl(image.file)));
img.srcset = srcset(images, (image, i) => urls[i]); // "https://… 320w, https://… 640w, https://… 1280w"
img.sizes = "(max-width: 700px) 100vw, 700px";
```

Widths larger than the original are left out unless you pass `enlarge: true`.

### Upload form with progress

```html
<input type="file" id="photos" accept="image/*" multiple />
<progress id="bar" value="0" max="1"></progress>
```

```js
import { shrinkAll } from "shrinkr/browser";

const bar = document.querySelector("#bar");
const controller = new AbortController(); // call controller.abort() to cancel

document.querySelector("#photos").addEventListener("change", async (event) => {
  const results = await shrinkAll(event.target.files, {
    maxWidth: 1600,
    maxHeight: 1600,
    concurrency: 2,
    signal: controller.signal,
    onProgress: ({ done, total }) => {
      bar.max = total;
      bar.value = done;
    },
  });

  const body = new FormData();
  for (const { file, result, error } of results) {
    if (result) body.append("photos", result);
    else console.warn(`Skipped ${file.name}: ${error.message}`);
  }
  await fetch("/upload", { method: "POST", body });
});
```

### React

```jsx
import { useState } from "react";
import { shrinkWithReport, ShrinkrError } from "shrinkr/browser";

export function PhotoInput({ onReady }) {
  const [note, setNote] = useState("");

  async function handleChange(event) {
    const original = event.target.files?.[0];
    if (!original) return;
    try {
      const { file, removed } = await shrinkWithReport(original, { maxBytes: 1_000_000 });
      if (removed.includes("gps")) setNote("GPS coordinates were removed from the photo.");
      onReady(file);
    } catch (err) {
      if (err instanceof ShrinkrError && err.code === "ERR_HEIC_UNSUPPORTED") {
        setNote("This browser can't open HEIC photos. Please choose a JPEG.");
      } else throw err;
    }
  }

  return (
    <label>
      <input type="file" accept="image/*" onChange={handleChange} />
      {note && <p>{note}</p>}
    </label>
  );
}
```

### Server-side cleaning with shrinkr/node

Files can reach your server without going through the browser code, so strip metadata there too. It's lossless and needs no image library.

Express with multer:

```js
import express from "express";
import multer from "multer";
import { stripFile, ShrinkrError } from "shrinkr/node";

const upload = multer({ dest: "uploads/", limits: { fileSize: 20_000_000 } });
const app = express();

app.post("/upload", upload.single("photo"), async (req, res) => {
  try {
    const result = await stripFile(req.file.path); // overwrites the file
    res.json({ ok: true, removed: result.removed }); // ["gps", "date", "serial"]
  } catch (err) {
    if (err instanceof ShrinkrError) return res.status(400).json({ error: err.message });
    throw err;
  }
});
```

A Next.js route handler, before saving to storage:

```js
import { stripMetadata, ShrinkrError } from "shrinkr";

export async function POST(request) {
  const form = await request.formData();
  const photo = form.get("photo");
  try {
    const clean = await stripMetadata(photo); // a File in, a File out
    await saveToStorage(clean);
    return Response.json({ ok: true });
  } catch (err) {
    if (err instanceof ShrinkrError) return Response.json({ error: err.message }, { status: 400 });
    throw err;
  }
}
```

### HEIC with a decoder of your choice

Safari decodes HEIC natively. Other browsers don't. Pass a `decode` function; it's only called when the browser fails.

```js
import { shrink } from "shrinkr/browser";

const file = await shrink(input, {
  decode: async (blob) => {
    const { default: toJpeg } = await import("some-heic-decoder"); // loaded only when needed
    return toJpeg(blob); // a JPEG or PNG Blob, or an ImageBitmap
  },
});
```

## What it removes

`stripMetadata` with the default `remove: "private"`:

| Data | Where it hides | Removed |
|---|---|---|
| GPS location | EXIF GPS block, XMP `exif:GPS*`, PNG text | ✅ Always |
| Date and time taken | EXIF dates and time zones, XMP dates, PNG `tIME` and text | ✅ Unless `keep: ["date"]` |
| Camera and lens serial numbers | EXIF `BodySerialNumber`, `LensSerialNumber`, XMP | ✅ Always |
| Unique image ID | EXIF `ImageUniqueID` | ✅ Always |
| Names | EXIF `Artist`, `CameraOwnerName`, `XPAuthor`, XMP `dc:creator`, IPTC by-line, PNG `Author` | ✅ Always |
| Software | EXIF `Software`, `HostComputer`, XMP `CreatorTool`, PNG `Software` | ✅ Always |
| Comments and descriptions | JPEG `COM`, EXIF `UserComment`, `ImageDescription`, `XP*` tags, PNG text | ✅ Always |
| Thumbnails | EXIF thumbnail (can show the uncropped photo), JFXX, Photoshop thumbnails | ✅ Always |
| Maker notes | EXIF `MakerNote` (vendor data, often with serials) | ✅ Always |
| XMP and IPTC | JPEG APP1 and APP13, PNG `iTXt`, WebP `XMP `, HEIC `mime` items | ✅ Always |
| Extra images after the end of a JPEG | Depth maps, gain maps, MPF previews | ✅ Always |
| Unknown and vendor blocks | Other APPn segments, unknown PNG and WebP chunks | ✅ Always |
| Copyright | EXIF `Copyright`, PNG `Copyright` | ✅ Unless `keep: ["copyright"]` |
| Camera make, model, lens, exposure | EXIF `Make`, `Model`, `LensModel`, `FNumber`, `ISO`... | ❌ Kept: not private. Removed with `remove: "all"` |
| Orientation | EXIF `Orientation` | ❌ Kept, so photos stay upright. Remove with `keep` |
| Color profile | JPEG ICC (APP2), PNG `iCCP`, WebP `ICCP` | ❌ Kept, so colors don't change. Remove with `keep` |

EXIF is rebuilt from an allow-list, not cleaned with a block-list: any tag shrinkr doesn't know is dropped. What's kept is never more than orientation, resolution, camera settings, and what you list in `keep`.

`remove: "all"` removes everything, camera data included, except what `keep` lists (by default the color profile and orientation). `remove: "all", keep: []` leaves only the image.

`shrink`, `convert`, `shrinkSizes` and `shrinkAll` re-encode the pixels through a canvas, so their output has no metadata at all: no EXIF, XMP or IPTC. The orientation is applied to the pixels first, so the image stays upright.

## API

### `shrinkr`

| Function | Returns | What it does |
|---|---|---|
| `readMetadata(input)` | `Promise<ImageMetadata>` | Reads the format, size, orientation, GPS location, date taken, camera, software, author and every metadata block. Never decodes pixels |
| `stripMetadata(input, options?)` | `Promise<same type as input>` | Removes metadata without re-encoding. A File in gives a File out with the same name and type. Returns the input itself when there's nothing to remove |
| `hasPrivateData(input)` | `Promise<boolean>` | `(await readMetadata(input)).hasPrivateData` |
| `detectFormat(input)` | `Promise<ImageFormat \| undefined>` | `"jpeg"`, `"png"`, `"webp"`, `"heic"`, `"avif"` or `"gif"`, from the file's first bytes |

`input` is a `Uint8Array` (a Node.js `Buffer` works), an `ArrayBuffer`, a `Blob` or a `File`.

`ImageMetadata`:

| Field | Type | |
|---|---|---|
| `format`, `mimeType` | `string` | `"jpeg"`, `"image/jpeg"` |
| `width`, `height` | `number?` | As stored. With orientation 5 to 8, the image displays rotated |
| `orientation` | `number?` | EXIF orientation, 1 to 8 |
| `gps` | `{ latitude, longitude, altitude? }?` | Signed decimal degrees (south and west are negative), altitude in metres |
| `takenAt` | `Date?` | With the time zone when the file has one, otherwise read as local time |
| `camera` | `{ make?, model?, serial?, lens? }?` | |
| `software`, `author`, `copyright`, `comment` | `string?` | |
| `hasPrivateData` | `boolean` | True when `privateData` isn't empty |
| `privateData` | `PrivateDataKind[]` | Which private data was found: `"gps"`, `"date"`, `"serial"`, `"unique-id"`, `"author"`, `"software"`, `"comment"`, `"description"`, `"thumbnail"`, `"maker-notes"`, `"xmp"`, `"iptc"`, `"text"`, `"other"` |
| `segments` | `{ kind, name, offset, size }[]` | Every metadata block, in file order. `kind` is `"exif"`, `"xmp"`, `"iptc"`, `"icc"`, `"comment"`, `"text"`, `"time"`, `"jfif"`, `"adobe"`, `"mpf"`, `"thumbnail"`, `"trailer"` or `"other"` |

### `shrinkr/browser`

| Function | Returns | What it does |
|---|---|---|
| `shrink(file, options?)` | `Promise<File>` | Resizes, crops, compresses and converts an image, and removes all metadata |
| `shrinkWithReport(file, options?)` | `Promise<ShrinkReport>` | The same, and says what it did |
| `convert(file, format, options?)` | `Promise<File>` | Converts to `"webp"`, `"jpeg"`, `"png"` or `"avif"` at the original size (unless resize options are given), upright and without metadata. Throws `ERR_FORMAT_UNSUPPORTED` when the browser can't encode the format |
| `shrinkSizes(file, widths, options?)` | `Promise<{ width, height, file }[]>` | One image per width, from a single decode, sorted by width. Files are named `photo-640.webp`. Widths larger than the original are left out unless `enlarge`; if all are, you get one image at the original width |
| `srcset(images, urlFor)` | `string` | `"url 320w, url 640w"` for a `srcset` attribute. `urlFor(image, index)` returns each image's URL |
| `shrinkAll(files, options?)` | `Promise<{ file, result?, report?, error? }[]>` | Shrinks many files, `concurrency` at a time, in input order. `file` is the input; a failed file gets `error` instead of `result`, and the others carry on |

All of them take `signal: AbortSignal`. Aborting rejects the promise with the signal's reason (an `AbortError` by default), and stops the worker.

`ShrinkReport`:

| Field | Type | |
|---|---|---|
| `file` | `File` | The result, named after the input with the new extension: `IMG_1234.HEIC` becomes `IMG_1234.webp` |
| `skipped` | `boolean` | True when the original was good as it was and came back unchanged |
| `before`, `after` | `{ bytes, width?, height?, type, metadata? }` | Sizes as displayed (after orientation), and the metadata found |
| `removed` | `string[]` | What was removed: the `privateData` kinds, plus `"camera"`, `"icc"` and `"copyright"` |
| `quality` | `number?` | The quality used for lossy output |
| `worker` | `boolean` | True when the work ran in a Web Worker |

When the file is already small (under `skipBelow`), fits the size limits and has no private data, `shrink` returns it as it is. When re-encoding a JPEG, PNG or WebP that didn't need resizing would make it bigger, `shrink` strips the original losslessly instead. Pass `force: true` to always re-encode. `convert` always re-encodes.

`shrinkAll` calls `onProgress({ done, total, file, index, result?, error? })` as each file finishes, in the order they finish.

### `shrinkr/node`

| Function | Returns | What it does |
|---|---|---|
| `stripFile(path, options?)` | `Promise<StripFileResult>` | Strips a file in place, through a temporary file and a rename. Pass `output` to write elsewhere. Doesn't write when nothing changed |
| `stripBuffer(buffer, options?)` | `Promise<Buffer>` | `stripMetadata` for Buffers |
| `readFileMetadata(path)` | `Promise<ImageMetadata>` | `readMetadata` for a file path |

`StripFileResult` is `{ path, changed, bytesBefore, bytesAfter, removed, before }`. The Node entry also exports everything from the main entry.

### Errors

Everything throws `ShrinkrError`, with a `code`:

| `code` | When |
|---|---|
| `ERR_INVALID_INPUT` | The input isn't a Uint8Array, ArrayBuffer, Blob or File, or an option is invalid |
| `ERR_UNSUPPORTED_FORMAT` | Not a JPEG, PNG, WebP, HEIC or AVIF file (or GIF, which shrinkr can read the size of but not strip) |
| `ERR_CORRUPT` | The file is damaged or truncated: a segment or chunk points past the end |
| `ERR_HEIC_UNSUPPORTED` | `shrink` got a HEIC file the browser can't decode, and no `decode` option |
| `ERR_DECODE` | The browser can't decode the image |
| `ERR_ENCODE` | The browser failed to encode the image |
| `ERR_FORMAT_UNSUPPORTED` | The browser can't encode the format: `convert` to AVIF in most browsers, or to WebP in some Safari versions |
| `ERR_MAX_BYTES` | `maxBytes` couldn't be reached |
| `ERR_NOT_BROWSER` | `shrinkr/browser` functions were called outside a browser |

An aborted call rejects with the `AbortSignal`'s reason, not a `ShrinkrError`.

## Options

### `stripMetadata`, `stripFile`, `stripBuffer`

| Option | Default | What it does |
|---|---|---|
| `remove` | `"private"` | `"private"` removes the private data in [What it removes](#what-it-removes) and keeps camera settings. `"all"` removes everything except what `keep` lists |
| `keep` | `["icc", "orientation"]` | What to keep: `"icc"` (color profile), `"orientation"`, `"copyright"`, `"date"`, `"camera"` (make, model, lens and exposure; always kept by `"private"`) |
| `output` | the input path | `stripFile` only: where to write the cleaned file |

### `shrink`, `shrinkWithReport`, `convert`

Size:

| Option | Default | What it does |
|---|---|---|
| `width`, `height` | none | With both, an exact output size shaped by `fit`. With one, a limit on that side |
| `fit` | `"inside"` | `"inside"`: fit within the size, keeping the aspect ratio. `"cover"`: fill the size and crop the overflow. `"contain"`: fit within the size and pad the rest with `background`. `"fill"`: stretch to the size |
| `position` | `"center"` | Which part `"cover"` keeps, or where `"contain"` places the image: `"center"`, `"top"`, `"bottom"`, `"left"` or `"right"` |
| `enlarge` | `false` | Allow output bigger than the original. Without it, `"cover"` and `"fill"` boxes larger than the image shrink to fit it (keeping their shape), and `"contain"` pads around the image at its own size |
| `maxWidth` | `2048` for `shrink` | Largest width in pixels, applied after `fit`. The 2048 default applies only when `width` and `height` aren't set, and never to `convert` |
| `maxHeight` | `2048` for `shrink` | Largest height in pixels, same rules |
| `maxPixels` | none | Largest width × height, for limits like "12 megapixels" |

Encoding:

| Option | Default | What it does |
|---|---|---|
| `format` | `"webp"` | `shrink` only: `"webp"`, `"jpeg"`, `"png"`, `"avif"` or `"keep"`. Falls back to JPEG where the browser can't encode WebP, and from AVIF to WebP to JPEG. `"keep"` keeps JPEG, PNG and WebP, and turns other formats into WebP. `convert` takes the format as its second argument and doesn't fall back |
| `quality` | `0.82` | 0 to 1, for JPEG, WebP and AVIF |
| `maxBytes` | none | Target size in bytes. Lowers the quality (down to `minQuality`), then the dimensions, until the file fits. Throws `ERR_MAX_BYTES` if it can't |
| `minQuality` | `0.5` | The lowest quality `maxBytes` may use before shrinking the dimensions |
| `background` | transparent, white for JPEG | Padding color for `fit: "contain"`, and the fill behind transparent pixels in JPEG output |
| `worker` | `true` | Run in a Web Worker when the browser has `OffscreenCanvas` |
| `force` | `false` | `shrink` only: always re-encode, even when the original is already small and clean |
| `skipBelow` | `100000` | `shrink` only: size in bytes under which a clean file that fits the limits is returned as it is |
| `decode` | none | `(file) => Promise<Blob \| ImageBitmap \| ImageData \| canvas \| img>`, for formats the browser can't open, such as HEIC outside Safari. Called only when the browser fails |
| `signal` | none | An `AbortSignal` to cancel the work |

### `shrinkSizes`

Takes `format`, `quality`, `maxBytes` (per image), `minQuality`, `background`, `enlarge`, `worker`, `decode` and `signal`, as above.

### `shrinkAll`

Takes every `shrink` option, plus:

| Option | Default | What it does |
|---|---|---|
| `concurrency` | `2` | How many files to work on at once |
| `onProgress` | none | Called as each file finishes with `{ done, total, file, index, result?, error? }` |
| `stopOnError` | `false` | Reject on the first error instead of carrying on |
| `signal` | none | Cancels the batch: no new files start, and the promise rejects |

## Browser support

`shrinkr/browser` works in current Chrome, Edge, Firefox and Safari. It needs `createImageBitmap` or `HTMLImageElement`, and a canvas.

- **Worker**: used where `OffscreenCanvas` exists (Chrome 69+, Firefox 105+, Safari 16.4+). The worker is built from an inline Blob URL, so there's no extra file to host. If a Content Security Policy blocks `blob:` workers, or the worker fails for any other reason, shrinkr runs on the main thread instead. Allow `worker-src blob:` to keep the work off the main thread.
- **WebP output**: Chrome, Edge and Firefox encode WebP. Where a browser can't (some Safari versions), shrinkr uses JPEG instead. Check `file.type` if you need to know.
- **AVIF output**: `format: "avif"` is used only where the browser can encode AVIF through a canvas, which few can today. Otherwise `shrink` falls back to WebP, then JPEG, and `convert` throws `ERR_FORMAT_UNSUPPORTED`. Chrome 158 can't encode AVIF.
- **HEIC input**: Safari decodes HEIC, so `shrink` handles iPhone photos there. Chrome, Edge and Firefox can't, and throw `ERR_HEIC_UNSUPPORTED` unless you pass `decode`. On iOS, the file picker often converts HEIC to JPEG anyway when the `accept` attribute doesn't list HEIC.
- **Orientation**: browsers apply the EXIF orientation when decoding, so the output is upright with no orientation tag.

`readMetadata` and `stripMetadata` use only standard JavaScript, and work in every modern browser and server runtime.

## Limits

- **The browser functions re-encode.** Output quality depends on the browser's encoder. JPEG and WebP are lossy; use `format: "png"` or `stripMetadata` when every pixel must stay the same.
- **Color profiles when re-encoding.** Browsers convert images to sRGB when drawing them to a canvas, so wide-gamut (Display P3) photos lose some saturation. `stripMetadata` keeps the profile.
- **HEIC and AVIF are cleaned in place.** shrinkr overwrites the Exif and XMP items with an empty structure of the same size, so no offsets change. The file size stays the same, and vendor-specific boxes outside those items are left alone.
- **Extra JPEG images are dropped.** Gain maps (Ultra HDR), depth maps and MPF previews come after the main image and often carry their own metadata, so `stripMetadata` removes them. HDR photos display as standard dynamic range.
- **Content credentials are removed.** C2PA manifests live in JPEG APP11 segments and are dropped with other unknown blocks.
- **GIF, TIFF, BMP and RAW files can't be stripped.** `readMetadata` reads the size of a GIF; `stripMetadata` throws `ERR_UNSUPPORTED_FORMAT`. `shrink` can still convert any format the browser decodes, and its output has no metadata.
- **Text can still identify.** shrinkr removes metadata, not what's in the picture: a street sign, a face or a document in the photo stays.
- **Huge images.** Browsers limit canvas size (around 16 megapixels on older iPhones). shrinkr halves large images in steps, which keeps each canvas smaller, but a single 100-megapixel image can still fail to decode on a phone.

Found a file that keeps private data after stripping? Please [open a "Metadata not removed" issue](https://github.com/ckgiri/shrinkr/issues/new?template=metadata-not-removed.yml), or report it privately as described in [SECURITY.md](SECURITY.md) if the file itself is sensitive.

## Contributing

**shrinkr is open source and contributions are welcome.** Good places to start:

- **Metadata that gets through**: a file where `stripMetadata` leaves private data behind. Use the ["Metadata not removed" template](https://github.com/ckgiri/shrinkr/issues/new?template=metadata-not-removed.yml), with a sample file that has nothing personal in it.
- **More formats**: GIF comments, TIFF and DNG, JPEG XL.
- **Recipes** for frameworks and upload libraries.
- **New options**: share the idea in [Discussions](https://github.com/ckgiri/shrinkr/discussions) first.

```bash
git clone https://github.com/ckgiri/shrinkr.git
cd shrinkr
npm install
npm test
```

[CONTRIBUTING.md](CONTRIBUTING.md) covers setup, the project layout, and the rules that keep shrinkr safe (never corrupt an image, allow-lists over block-lists, bounded parsing). Everyone taking part follows the [Code of Conduct](CODE_OF_CONDUCT.md).

## Sponsors

**Free and open source, MIT-licensed.** If this project saves you or your team time, sponsoring is the best way to give back. It funds maintenance, security fixes and new features across all my open-source packages, so they stay reliable, independent and free for everyone.

<p>
  <a href="https://github.com/sponsors/ckgiri"><img src="https://img.shields.io/badge/Sponsor-ckgiri-ea4aaa?logo=githubsponsors&logoColor=white" alt="Sponsor ckgiri on GitHub"></a>
</p>

| Sponsor as | You get |
|---|---|
| **A company** | Your logo here, with a link to your site, and early answers on issues that affect you |
| **An individual** | Your name here, and my thanks |

Thank you to everyone who supports this work. Your logo or name could be the first one here: [become a sponsor](https://github.com/sponsors/ckgiri).

## Changelog

See [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE) © CK Giri
