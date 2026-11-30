import { defineConfig } from "tsup";

export default defineConfig({
  entry: {
    index: "src/index.ts",
    browser: "src/browser.ts",
    node: "src/node.ts",
  },
  format: ["esm", "cjs"],
  dts: true,
  target: "es2022",
  platform: "neutral",
  // Shared code (the parsers and ShrinkrError) goes into one chunk, so
  // `instanceof ShrinkrError` works across entries in both ESM and CommonJS.
  splitting: true,
  external: ["node:crypto", "node:fs/promises"],
  removeNodeProtocol: false,
  clean: true,
});
