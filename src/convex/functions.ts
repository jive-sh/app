/**
 * Convex's names for what the app calls and what it answers. Only `src/convex/` imports Convex itself
 * (`onlyImporter.test.ts`), so a page or a data module takes these from here.
 */
export { getFunctionName, makeFunctionReference } from "convex/server";
import type { ConvexReactClient } from "convex/react";

/** Any query, however its reference was made. */
export type AnyQuery = Parameters<ConvexReactClient["watchQuery"]>[0];
export type { FunctionArgs, FunctionReference, FunctionReturnType, PaginationResult } from "convex/server";
export { ConvexError } from "convex/values";
export type { Value } from "convex/values";
