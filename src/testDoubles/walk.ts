import { expect } from "bun:test";
import { ConvexError } from "../convex/functions";
import type { DrawnApp } from "./drawnApp";

/** What a person does on a page, and the name its drawing is kept under. */
export type Step = readonly [what: string, step: () => Promise<void>];

/** Does each step, compares what the page then shows with what it always showed, and closes the app. */
export const walk = async (app: DrawnApp, steps: ReadonlyArray<Step>): Promise<void> => {
  for (const [what, step] of steps) {
    await step();
    expect(app.page()).toMatchSnapshot(what);
  }
  await app.close();
};
/** The step of only looking. */
export const nothing = async (): Promise<void> => {};

/** A server that refuses, with the words it does it in. */
export const refusing = (reason: string) => async () => {
  throw new ConvexError(reason);
};
export const unreachable = async () => {
  throw new TypeError("Network request failed");
};
