import { Array as Arr, Option } from "effect";
import type { Locator, Page } from "playwright";

/** An element's whole text, empty when it has none. */
export const textOf = async (target: Locator): Promise<string> => Option.getOrElse(Option.fromNullOr(await target.textContent()), () => "");

/** An element's attribute, none when it doesn't have it. */
export const getAttribute = async (target: Locator, name: string): Promise<Option.Option<string>> => Option.fromNullOr(await target.getAttribute(name));

/** Where an element is on the page. Throws for one that isn't shown. */
export const boxOf = async (target: Locator) =>
  Option.getOrThrowWith(Option.fromNullOr(await target.boundingBox()), () => new Error("Not shown: " + target.toString()));

/** An element itself, for a wait that measures it. */
export const handleOf = async (target: Locator) => Option.getOrThrow(Option.fromNullOr(await target.elementHandle()));

/** The browser window's size. */
export const windowOf = (page: Page) => Option.getOrThrow(Option.fromNullOr(page.viewportSize()));

/** What the website keeps under a key while its tab is open, none when it keeps nothing there. */
export const getStored = async (page: Page, key: string): Promise<Option.Option<string>> => {
  const found = await page.evaluate((name) => window.inPage.stored(name), key);
  return Arr.head(found);
};
