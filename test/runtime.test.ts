import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = (name: string) => readFileSync(new URL(`../src/${name}`, import.meta.url), "utf8");
const files = readdirSync(new URL("../src/", import.meta.url)).filter((f) => f.endsWith(".ts"));

describe("runtime neutrality", () => {
  it("only src/node.ts uses Node.js APIs", () => {
    for (const file of files) {
      if (file === "node.ts") continue;
      expect(src(file), file).not.toMatch(/from "node:|require\(|\bprocess\.|\bBuffer\./);
    }
  });

  it("nothing touches document or window at module load", () => {
    for (const file of files) {
      const code = src(file);
      // Top-level statements only: lines that start at column 0.
      const topLevel = code.split("\n").filter((line) => /^\S/.test(line) && !/^(export |import |\/\/|\/\*|\s*\*|\}|function |async function |class |interface |type )/.test(line));
      for (const line of topLevel) expect(line, `${file}: ${line}`).not.toMatch(/\bdocument\b|\bwindow\b/);
    }
  });

  it("sources contain no invisible characters", () => {
    for (const file of files) {
      for (const ch of src(file)) {
        const cp = ch.codePointAt(0)!;
        const invisible = (cp < 32 && cp !== 10 && cp !== 13 && cp !== 9) || (cp >= 0x200b && cp <= 0x200f) || cp === 0xfeff;
        expect(invisible, `${file} has U+${cp.toString(16)}`).toBe(false);
      }
    }
  });
});
