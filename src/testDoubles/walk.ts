import { expect } from "bun:test";
import { getFirstStep } from "../convex/answerLimits";
import { CallUnanswered } from "../convex/errors";
import { ConvexError } from "../convex/functions";
import { changesBetween } from "./changes";
import type { DrawnApp } from "./drawnApp";

/** What a person does on a page, and the name its drawing is kept under. */
export type Step = readonly [what: string, step: () => Promise<void>];

/**
 * Does each step, compares what the page then shows with what it always showed, and closes the app. The first drawing is
 * kept whole, and each after it as what changed since the one before.
 */
export const walk = async (app: DrawnApp, steps: ReadonlyArray<Step>): Promise<void> => {
  let drawn = "";
  for (const [what, step] of steps) {
    await step();
    const page = app.page();
    expect(drawn === "" ? page : changesBetween(drawn, page)).toMatchSnapshot(what);
    drawn = page;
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
/** The app gave up waiting for what `name` answers. */
export const unanswered = (name: string) => async () => {
  throw new CallUnanswered({ server: "jive", maybeFirstStep: getFirstStep(name) });
};
