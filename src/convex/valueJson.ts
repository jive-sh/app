import { convexToJson, jsonToConvex } from "convex/values";

/**
 * Convex's values as JSON and back. What a value is, only its own function's types say, so everything between a server and
 * a page holds one as `unknown`. Convex checks each as it goes, and throws for anything that isn't one of its values.
 */
interface ValueJson {
  write(value: unknown): unknown;
  read(json: unknown): unknown;
}
export const valueJson: ValueJson = { write: convexToJson, read: jsonToConvex };
