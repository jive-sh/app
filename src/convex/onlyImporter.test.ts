import { expect, test } from "bun:test";
import { Glob } from "bun";
import ts from "typescript";

const ROOT = new URL("../../", import.meta.url).pathname;
const WRAPPER = "src/convex/";

const isConvex = (specifier: string) => specifier === "convex" || specifier.startsWith("convex/");

/** Every module a file names, however it does: `import`, `export from`, `import()`, `require()` or a type's `import()`. */
const importsOf = (text: string) => ts.preProcessFile(text, true, true).importedFiles.map(({ fileName }) => fileName);

test("only src/convex imports Convex, so every call to it has a valid token and a say in what the phone keeps", async () => {
  const files = [...new Glob("{index,tamagui.config}.ts").scanSync(ROOT), ...new Glob("src/**/*.{ts,tsx,js,jsx}").scanSync(ROOT)];
  expect(files.length).toBeGreaterThan(100);
  const imported = await Promise.all(files.map(async (file) => ({ file, convex: importsOf(await Bun.file(ROOT + file).text()).filter(isConvex) })));
  expect(imported.filter(({ file, convex }) => convex.length > 0 && !file.startsWith(WRAPPER))).toEqual([]);
  expect(imported.some(({ file, convex }) => convex.length > 0 && file.startsWith(WRAPPER))).toBe(true);
});

test("the check sees every way to import Convex", () => {
  for (const line of [
    `import { ConvexClient } from "convex/browser";`,
    `export * from "convex/values";`,
    `const a = await import("convex/react");`,
    `const a = require("convex/server");`,
    `import type { Value } from "convex/values";`,
  ]) {
    expect(importsOf(line).filter(isConvex)).toHaveLength(1);
  }
});
