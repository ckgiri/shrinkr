# Changelog

## 1.0.0

First stable release. shrinkr resizes, compresses and converts images in the browser, and reads and removes EXIF and other metadata in the browser and in Node.js, with no dependencies.

- `shrinkr`: `readMetadata` reads the format, size, orientation, GPS location, date taken, camera, serial number, software and author, and lists every metadata block. It handles JPEG (EXIF in both byte orders, XMP, extended XMP, IPTC, ICC, comments, appended images), PNG (`eXIf`, `tEXt`, `zTXt`, `iTXt`, `tIME`, ImageMagick raw profiles), WebP (`EXIF`, `XMP `, `ICCP`) and HEIC and AVIF (Exif and XMP items).
- `stripMetadata` removes metadata without re-encoding: the image data stays byte-for-byte the same. The `"private"` preset (default) removes GPS, dates, serial numbers, names, software, comments, thumbnails, maker notes, XMP and IPTC, and keeps camera settings. `"all"` removes everything. `keep` keeps the color profile and orientation by default, and can keep the copyright, date and camera data. EXIF is rebuilt from an allow-list. A File in gives a File out.
- `hasPrivateData` and `detectFormat`.
- `shrinkr/browser`: `shrink` and `shrinkWithReport` resize (with step-down halving for quality), compress and convert to WebP, JPEG, PNG or AVIF, apply the EXIF orientation, and drop all metadata. `maxBytes` searches for the best quality that fits, then shrinks the dimensions. Runs in a Web Worker built from an inline Blob URL, with a main-thread fallback under a strict Content Security Policy. Skips files that are already small and clean, and never returns a bigger file for a JPEG, PNG or WebP that needed no resize. HEIC works where the browser decodes it; elsewhere a `decode` hook plugs in any decoder.
- Exact sizes with `width` and `height` and `fit`: `"inside"` (default), `"cover"` (crop, with `position`), `"contain"` (pad with `background`, transparent by default and white for JPEG) and `"fill"`. Images are never enlarged unless `enlarge: true`. `maxWidth`, `maxHeight` and `maxPixels` apply on top.
- `convert` changes the format (WebP, JPEG, PNG, or AVIF where the browser can encode it) at the original size, upright and without metadata. An unsupported format throws `ERR_FORMAT_UNSUPPORTED`.
- `shrinkSizes` makes several widths from one decode for responsive images, and `srcset` builds the attribute value.
- `shrinkAll` processes many files with a `concurrency` limit and `onProgress` events, in input order. A failed file gets an `error` and the batch carries on, unless `stopOnError`.
- Every browser function takes an `AbortSignal` (`signal`); aborting stops the worker.
- `shrinkr/node`: `stripFile` (in place, through a temporary file), `stripBuffer` and `readFileMetadata` for cleaning uploads on servers.
- `ShrinkrError` with stable `code` values.

## 0.0.1

Name reservation. No code.
