import { Array as Arr, Option } from "effect";
import { resolve } from "node:path";

const texts = new Map<string, Promise<string>>();

const build = async (file: string, format: "esm" | "iife"): Promise<string> => {
  const { outputs } = await Bun.build({ entrypoints: [resolve(import.meta.dir, file)], target: "browser", format });
  return await Option.getOrThrowWith(Arr.head(outputs), () => new Error(`${file} built nothing`)).text();
};

/** A file of this folder with everything it imports, as one script for a browser. Built once for a run. */
export const bundle = (file: string, format: "esm" | "iife"): Promise<string> => {
  const text = Option.getOrElse(Option.fromUndefinedOr(texts.get(file)), () => build(file, format));
  texts.set(file, text);
  return text;
};

/** The script that puts `inPage.ts` on a page. */
export const pageTools = (): Promise<string> => bundle("inPage.ts", "iife");
