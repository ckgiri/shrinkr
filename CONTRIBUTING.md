# Contributing to shrinkr

Thanks for helping! shrinkr removes private data from images and makes them small enough to upload. Every file format quirk found and every test case added protects more people's photos.

Have a question or an idea? Start a [discussion](https://github.com/ckgiri/shrinkr/discussions).

## Ways to contribute

| You can… | How |
|---|---|
| Report metadata that stripping leaves behind | [Open a "Metadata not removed" issue](https://github.com/ckgiri/shrinkr/issues/new?template=metadata-not-removed.yml) with a sample file that has nothing personal in it. If the file itself is sensitive, report it privately as described in [SECURITY.md](SECURITY.md) |
| Report another bug | [Open a bug report](https://github.com/ckgiri/shrinkr/issues/new?template=bug-report.yml) |
| Add a recipe for a framework or upload library | Open a PR to the README |
| Suggest a feature or a format | [Open a feature request](https://github.com/ckgiri/shrinkr/issues/new?template=feature-request.yml) |
| Improve the docs | Typos, clearer wording, better examples. Small PRs are welcome without an issue |

New here? Look for issues labelled [good first issue](https://github.com/ckgiri/shrinkr/labels/good%20first%20issue).

## Set up

You need Node.js 18 or later.

```bash
git clone https://github.com/ckgiri/shrinkr.git
cd shrinkr
npm install
npm test           # all tests
npm run typecheck  # TypeScript
npm run build      # builds dist/
```

## Project layout

| Path | What's in it |
|---|---|
| [src/index.ts](src/index.ts) | The main entry (`shrinkr`): exports only |
| [src/metadata.ts](src/metadata.ts) | `readMetadata`, `stripMetadata`, `hasPrivateData`, `detectFormat`: format detection and dispatch |
| [src/jpeg.ts](src/jpeg.ts) | The JPEG segment walker, reader and stripper |
| [src/png.ts](src/png.ts) | PNG chunks, text chunks and the ImageMagick raw profile |
| [src/webp.ts](src/webp.ts) | WebP RIFF chunks and the VP8X flags |
| [src/heif.ts](src/heif.ts) | HEIC and AVIF boxes, the `iinf` and `iloc` item tables, and in-place blanking |
| [src/tiff.ts](src/tiff.ts) | The EXIF (TIFF) reader and writer, and the tag lists |
| [src/policy.ts](src/policy.ts) | Strip options and the EXIF allow-list rebuild |
| [src/collect.ts](src/collect.ts) | Turns EXIF, XMP and IPTC into `ImageMetadata` fields |
| [src/render.ts](src/render.ts) | Decode, fit and crop layout, resize and encode. These functions are stringified into the Web Worker, so they must stay self-contained |
| [src/browser.ts](src/browser.ts) | `shrink`, `shrinkWithReport`, `convert`, `shrinkSizes`, `srcset` and `shrinkAll` (`shrinkr/browser`) |
| [src/pool.ts](src/pool.ts) | The concurrency pool behind `shrinkAll` |
| [src/node.ts](src/node.ts) | `stripFile`, `stripBuffer` and `readFileMetadata` (`shrinkr/node`) |
| [test/](test/) | Tests. `helpers.ts` builds test images with real EXIF, XMP, IPTC, PNG chunks and HEIC items |
| [test/fixtures/](test/fixtures/) | Small WebP files made by Chrome, with no metadata of their own |

## Rules that keep shrinkr safe

1. **Never corrupt an image.** Stripping must never touch image data. Every format test compares the compressed image data before and after, and decodes the result.
2. **Allow-lists over block-lists.** Keep the chunks, segments and EXIF tags known to be needed, and drop everything else. An unknown block is treated as private.
3. **Fail loudly, not partly.** When a structure points outside the file, throw `ShrinkrError` with `ERR_CORRUPT`. Never return a half-cleaned file.
4. **Bounded work.** Every loop advances or has a limit. Hostile lengths, looping IFD chains and huge counts must stay fast.
5. **The main entry stays runtime-neutral.** No Node.js APIs outside `src/node.ts`, no DOM access at module load. A test checks this.
6. **Worker code is self-contained.** Functions in `src/render.ts` run in a worker as source text. They can use their arguments, browser globals and each other, nothing else.
7. **No escape sequences for invisible characters.** Write them as numeric code points (`String.fromCharCode(0)`, `cp === 0x200b`). Escapes have a way of turning into the real, invisible characters in source files. A test checks for them.
8. **No personal data in fixtures.** Build test files from generated images and made-up metadata. Never commit a real photo.

## Tests

For every change, add:

- a test file that has the metadata, built in `test/helpers.ts`,
- a check that it's gone after stripping, verified with exifr where it can read the format,
- a check that the image data is unchanged and the file still decodes.

Run `npm test` and `npm run typecheck` before opening a PR. Changes to `shrinkr/browser` also need a check in a real browser; describe what you tested in the PR.

## Pull requests

- Keep each PR focused on one thing; several small PRs beat one large one.
- Describe what changed and why, with the file format and what shrinkr did before and after.
- All checks must pass: CI runs the type check, tests and build on Node 18, 20, 22 and 24.
- Don't bump the version or edit the changelog; that happens at release time.

## Releases

A maintainer adds a section for the new version at the top of [CHANGELOG.md](CHANGELOG.md), bumps the version and pushes. The publish workflow publishes to npm with provenance and creates the GitHub release.

## Code of conduct

Be kind and assume good intent. Everyone taking part agrees to the [Code of Conduct](CODE_OF_CONDUCT.md).
