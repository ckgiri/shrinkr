<div align="center">

<h1>shrinkr</h1>

<h3>Shrink images before upload and remove the private data inside them.</h3>

<p>
  <a href="https://www.npmjs.com/package/shrinkr"><img src="https://img.shields.io/npm/v/shrinkr?color=blue" alt="npm version"></a>
  <a href="https://github.com/ckgiri/shrinkr/actions/workflows/ci.yml"><img src="https://github.com/ckgiri/shrinkr/actions/workflows/ci.yml/badge.svg" alt="CI"></a>
  <a href="https://www.npmjs.com/package/shrinkr?activeTab=dependencies"><img src="https://img.shields.io/badge/dependencies-0-brightgreen" alt="zero dependencies"></a>
  <a href="https://www.npmjs.com/package/shrinkr"><img src="https://img.shields.io/npm/types/shrinkr" alt="TypeScript types included"></a>
  <a href="LICENSE"><img src="https://img.shields.io/npm/l/shrinkr" alt="MIT license"></a>
  <a href="CONTRIBUTING.md"><img src="https://img.shields.io/badge/contributions-welcome-brightgreen" alt="contributions welcome"></a>
</p>

<p>
  <a href="#installation">Installation</a> ·
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-it-removes">What it removes</a> ·
  <a href="#api">API</a> ·
  <a href="#options">Options</a> ·
  <a href="#browser-support">Browser support</a> ·
  <a href="#limits">Limits</a> ·
  <a href="#contributing">Contributing</a> ·
  <a href="#sponsors">Sponsors</a>
</p>

</div>

**shrinkr** is a lightweight, zero-dependency library that makes images small and safe to upload. In the browser it resizes, compresses and converts photos to WebP before they leave the device. Everywhere, it reads and removes the metadata hidden inside image files: GPS location, the date and time, the camera's serial number, names and editing software. Removing metadata is lossless: the image data stays byte-for-byte the same.

Your users' photos contain their home location. Remove it in one line, and make uploads 10× smaller.

```js
import { shrink } from "shrinkr/browser";

const file = await shrink(input.files[0]);
// A 4032×3024 phone photo with GPS becomes a 2048×1536 WebP with no metadata, a fraction of the size.
```

## Why

- **Photos give away where people live.** Phones write the GPS position into every photo they take, often to within a few metres. Photos are usually taken at home. Post one on a marketplace, a dating profile or a support ticket, and anyone who downloads it can read the address.
- **They carry more than location.** The date and time it was taken, the phone model and its serial number, the owner's name, the editing app, and sometimes a thumbnail of the uncropped original.
- **They're huge.** A phone photo is 3 to 12 MB and 12 to 48 megapixels. Most sites show it at 1 or 2 megapixels. Uploading the full file wastes your users' data, your bandwidth and your storage, and makes forms slow on mobile networks.

Re-encoding through a canvas drops metadata, but only in the browser, and only if every upload path does it. shrinkr does both jobs in the browser, and gives your server a lossless way to clean whatever still gets through.

## ✨ Features

- 📍 **Removes private data**: GPS location, dates, serial numbers, names, software, comments, thumbnails, maker notes, XMP and IPTC
- 🔍 **Reads metadata too**: `readMetadata` returns the location, date, camera and every metadata block, so you can warn users or audit uploads
- 🎯 **Lossless stripping**: removes metadata without re-encoding; the pixels and the compressed image data don't change
- 🧭 **Keeps what matters**: the color profile and the orientation stay by default, so photos look the same and stay upright
- 🖼️ **JPEG, PNG, WebP, HEIC and AVIF**: EXIF in both byte orders, XMP, IPTC, ICC, PNG text chunks, WebP extended chunks, HEIC and AVIF metadata items
- 📉 **Shrinks in the browser**: resize with high-quality downscaling, convert to WebP, hit a target file size with `maxBytes`
- 🧵 **Off the main thread**: runs in a Web Worker when it can, with no extra file to host, and falls back to the main thread under a strict Content Security Policy
- 🖥️ **Server cleaning**: `shrinkr/node` strips uploaded files in place, with no native modules
- 🛡️ **Safe on hostile files**: bounded loops, checked lengths, clear `ShrinkrError` codes, fuzz-tested
- 📦 **Zero dependencies**: about 12 KB minified and gzipped for metadata, 15 KB with the browser shrinker, with TypeScript types

## Installation

```bash
npm install shrinkr
```

Three entries:

| Import | Use it for | Runs in |
|---|---|---|
| `shrinkr` | `readMetadata`, `stripMetadata`, `hasPrivateData`: read and remove metadata, losslessly | Anywhere: browsers, Node.js 18+, Deno, Bun, edge runtimes |
| `shrinkr/browser` | `shrink`, `shrinkWithReport`: resize, compress and convert, plus everything in `shrinkr` | Browsers |
| `shrinkr/node` | `stripFile`, `stripBuffer`, `readFileMetadata`, plus everything in `shrinkr` | Node.js |

## Quick start

### An upload form

```html
<input type="file" id="photo" accept="image/*" />
```

```js
import { shrink } from "shrinkr/browser";

document.querySelector("#photo").addEventListener("change", async (event) => {
  const original = event.target.files[0];
  const file = await shrink(original, { maxWidth: 1600, maxHeight: 1600 });

  const body = new FormData();
  body.append("photo", file); // a File: "IMG_1234.webp", no GPS, no camera data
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
      const { file, before, removed } = await shrinkWithReport(original, { maxBytes: 1_000_000 });
      if (removed.includes("gps")) setNote("We removed the location from your photo.");
      onReady(file);
      console.log(`${before.bytes} → ${file.size} bytes`);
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

### Warn before upload

```js
import { readMetadata } from "shrinkr";

const meta = await readMetadata(file);
if (meta.gps) {
  console.log(`This photo shows where it was taken: ${meta.gps.latitude}, ${meta.gps.longitude}`);
}
meta.takenAt;    // Date
meta.camera;     // { make: "Apple", model: "iPhone 15 Pro", serial: "..." }
meta.privateData; // ["gps", "date", "serial", "software"]
```

### Clean uploads on the server

Never trust the client to clean files. Strip every upload on the server too. It's lossless and fast, and needs no image library.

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

### Plug in a HEIC decoder

Safari opens HEIC photos natively. Other browsers can't. Pass a `decode` function to handle them; it's only called when the browser fails.

```js
import { shrink } from "shrinkr/browser";

const file = await shrink(input, {
  decode: async (blob) => {
    const { default: convert } = await import("some-heic-decoder"); // load it only when needed
    return convert(blob); // a JPEG or PNG Blob, or an ImageBitmap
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

`shrink` re-encodes the pixels through a canvas, so its output has no metadata at all: no EXIF, XMP or IPTC. The orientation is applied to the pixels first, so the image stays upright.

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
| `shrink(file, options?)` | `Promise<File>` | Resizes, compresses and converts an image, and removes all metadata |
| `shrinkWithReport(file, options?)` | `Promise<ShrinkReport>` | The same, and says what it did |

`ShrinkReport`:

| Field | Type | |
|---|---|---|
| `file` | `File` | The result, named after the input with the new extension: `IMG_1234.HEIC` becomes `IMG_1234.webp` |
| `skipped` | `boolean` | True when the original was good as it was and came back unchanged |
| `before`, `after` | `{ bytes, width?, height?, type, metadata? }` | Sizes as displayed (after orientation), and the metadata found |
| `removed` | `string[]` | What was removed: the `privateData` kinds, plus `"camera"`, `"icc"` and `"copyright"` |
| `quality` | `number?` | The quality used for lossy output |
| `worker` | `boolean` | True when the work ran in a Web Worker |

When the file is already small (under `skipBelow`), fits the size limits and has no private data, `shrink` returns it as it is. When re-encoding a JPEG, PNG or WebP that didn't need resizing would make it bigger, `shrink` strips the original losslessly instead. Pass `force: true` to always re-encode.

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
| `ERR_ENCODE` | The browser can't encode the requested format |
| `ERR_MAX_BYTES` | `maxBytes` couldn't be reached |
| `ERR_NOT_BROWSER` | `shrink` was called outside a browser |

## Options

### `stripMetadata`, `stripFile`, `stripBuffer`

| Option | Default | What it does |
|---|---|---|
| `remove` | `"private"` | `"private"` removes the private data in [What it removes](#what-it-removes) and keeps camera settings. `"all"` removes everything except what `keep` lists |
| `keep` | `["icc", "orientation"]` | What to keep: `"icc"` (color profile), `"orientation"`, `"copyright"`, `"date"`, `"camera"` (make, model, lens and exposure; always kept by `"private"`) |
| `output` | the input path | `stripFile` only: where to write the cleaned file |

### `shrink`, `shrinkWithReport`

| Option | Default | What it does |
|---|---|---|
| `maxWidth` | `2048` | Largest width in pixels. Images are never enlarged |
| `maxHeight` | `2048` | Largest height in pixels |
| `maxPixels` | none | Largest width × height, for limits like "12 megapixels" |
| `format` | `"webp"` | `"webp"`, `"jpeg"`, `"png"`, `"avif"` or `"keep"`. Falls back to JPEG where the browser can't encode WebP, and from AVIF to WebP to JPEG. `"keep"` keeps JPEG, PNG and WebP, and turns other formats into WebP |
| `quality` | `0.82` | 0 to 1, for JPEG, WebP and AVIF |
| `maxBytes` | none | Target size in bytes. Lowers the quality (down to `minQuality`), then the dimensions, until the file fits. Throws `ERR_MAX_BYTES` if it can't |
| `minQuality` | `0.5` | The lowest quality `maxBytes` may use before shrinking the dimensions |
| `background` | `"#fff"` | Fill for transparent pixels when the output is JPEG |
| `worker` | `true` | Run in a Web Worker when the browser has `OffscreenCanvas` |
| `force` | `false` | Always re-encode, even when the original is already small and clean |
| `skipBelow` | `100000` | Size in bytes under which a clean file that fits the limits is returned as it is |
| `decode` | none | `(file) => Promise<Blob \| ImageBitmap \| ImageData \| canvas \| img>`, for formats the browser can't open, such as HEIC outside Safari. Called only when the browser fails |

## Browser support

`shrink` works in current Chrome, Edge, Firefox and Safari. It needs `createImageBitmap` or `HTMLImageElement`, and a canvas.

- **Worker**: used where `OffscreenCanvas` exists (Chrome 69+, Firefox 105+, Safari 16.4+). The worker is built from an inline Blob URL, so there's no extra file to host. If a Content Security Policy blocks `blob:` workers, or the worker fails for any other reason, shrinkr runs on the main thread instead. Allow `worker-src blob:` to keep the work off the main thread.
- **WebP output**: Chrome, Edge and Firefox encode WebP. Where a browser can't (some Safari versions), shrinkr uses JPEG instead. Check `file.type` if you need to know.
- **AVIF output**: `format: "avif"` is used only where the browser can encode AVIF through a canvas, which few can today. Otherwise it falls back to WebP, then JPEG.
- **HEIC input**: Safari decodes HEIC, so `shrink` handles iPhone photos there. Chrome, Edge and Firefox can't, and throw `ERR_HEIC_UNSUPPORTED` unless you pass `decode`. On iOS, the file picker often converts HEIC to JPEG anyway when the `accept` attribute doesn't list HEIC.
- **Orientation**: browsers apply the EXIF orientation when decoding, so the output is upright with no orientation tag.

`readMetadata` and `stripMetadata` use only standard JavaScript, and work in every modern browser and server runtime.

## Limits

- **`shrink` re-encodes.** Output quality depends on the browser's encoder. JPEG and WebP are lossy; use `format: "png"` or `stripMetadata` when every pixel must stay the same.
- **Color profiles in `shrink`.** Browsers convert images to sRGB when drawing them to a canvas, so wide-gamut (Display P3) photos lose some saturation. `stripMetadata` keeps the profile.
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
