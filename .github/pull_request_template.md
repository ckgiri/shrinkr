## What this changes

<!-- One or two sentences, with the file format and what shrinkr did before and after. Link the issue it fixes, e.g. "Fixes #12". -->

## Checklist

- [ ] `npm test`, `npm run typecheck` and `npm run build` pass
- [ ] A test file with the metadata, and a check that it's gone after stripping
- [ ] A check that the image data is unchanged and the result still decodes
- [ ] Hostile input stays bounded: truncated and oversized lengths throw `ShrinkrError`
- [ ] No real photos or personal data in tests or examples
- [ ] No Node.js APIs outside `src/node.ts`; `src/render.ts` functions stay self-contained
- [ ] For `shrinkr/browser` changes: tested in a real browser (say which)
