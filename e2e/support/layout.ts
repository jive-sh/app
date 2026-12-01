import { Effect } from "effect";
import type { Page } from "playwright";
import { inBrowser } from "./browser";

/** Where one text, control or picture is drawn, in the page's own coordinates with the page scrolled to its top. */
export interface Drawn {
  readonly name: string;
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface Layout {
  readonly drawn: ReadonlyArray<Drawn>;
  /** Everything a person could not read or press: covered, overlapping something else, or out of scrolling's reach. */
  readonly problems: ReadonlyArray<string>;
}

/** The screens every page is measured at: a small phone, a short window, a phone on its side and a computer. */
export const VIEWPORTS: ReadonlyArray<{ readonly width: number; readonly height: number }> = [
  { width: 360, height: 560 },
  { width: 412, height: 480 },
  { width: 740, height: 340 },
  { width: 1280, height: 720 },
];

/**
 * Measures the page as it is. Each text, control and picture is scrolled to, and must then be on the screen with
 * nothing in front of its centre or its corners; and no two of them may be drawn over each other.
 */
export const measureLayout = (page: Page) => inBrowser("measure the layout", (): Promise<Layout> => page.evaluate(() => {
  const controls = "button, input, [role=button], [role=tab], [role=radio], [role=checkbox], [role=link]";
  const visible = (element: Element) => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    return box.width > 1 && box.height > 1 && style.visibility !== "hidden" && style.opacity !== "0";
  };
  const shown = [...document.body.querySelectorAll("*")].filter((element) =>
    visible(element) && (element.matches(controls) || element.tagName === "IMG" || (element.children.length === 0 && (element.textContent ?? "").trim() !== "" && !["SCRIPT", "STYLE", "NOSCRIPT"].includes(element.tagName))));
  const name = (element: Element) => {
    const label = element.getAttribute("aria-label");
    const text = (element.textContent ?? "").trim();
    return (label !== null && label !== "" ? label : text !== "" ? text : element.getAttribute("placeholder") ?? element.tagName).slice(0, 60);
  };
  const scrollers = [...document.querySelectorAll("div")].filter((element) => ["auto", "scroll"].includes(getComputedStyle(element).overflowY));
  for (const scroller of scrollers) scroller.scrollTop = 0;
  const scrollerOf = (element: Element) => scrollers.filter((scroller) => scroller.contains(element)).at(-1);
  /** The part of an element its own scroller lets through: entries scrolled out of a list are not drawn over what is below it. */
  const visiblePart = (element: Element) => {
    const box = element.getBoundingClientRect();
    const clip = scrollerOf(element)?.getBoundingClientRect();
    return clip === undefined ? box : { left: Math.max(box.left, clip.left), right: Math.min(box.right, clip.right), top: Math.max(box.top, clip.top), bottom: Math.min(box.bottom, clip.bottom) };
  };
  const drawn = shown.map((element) => {
    const box = element.getBoundingClientRect();
    return { name: name(element), x: Math.round(box.left), y: Math.round(box.top), width: Math.round(box.width), height: Math.round(box.height) };
  });
  const problems: Array<string> = [];
  for (const [index, element] of shown.entries()) {
    for (const other of shown.slice(index + 1)) {
      if (element.contains(other) || other.contains(element)) continue;
      const apart = scrollerOf(element) !== scrollerOf(other);
      const a = apart ? visiblePart(element) : element.getBoundingClientRect();
      const b = apart ? visiblePart(other) : other.getBoundingClientRect();
      const across = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const down = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (across > 1 && down > 1) problems.push(`"${name(element)}" and "${name(other)}" are drawn over each other`);
    }
  }
  for (const element of shown) {
    element.scrollIntoView({ block: "center", inline: "nearest" });
    const box = element.getBoundingClientRect();
    if (box.top < -1 || box.left < -1 || box.right > innerWidth + 1 || (box.bottom > innerHeight + 1 && box.height <= innerHeight)) {
      problems.push(`"${name(element)}" cannot be scrolled onto the screen`);
      continue;
    }
    const inset = { x: Math.min(3, box.width / 4), y: Math.min(3, box.height / 4) };
    const points = [
      { x: (box.left + box.right) / 2, y: (box.top + box.bottom) / 2 },
      { x: box.left + inset.x, y: box.top + inset.y }, { x: box.right - inset.x, y: box.top + inset.y },
      { x: box.left + inset.x, y: box.bottom - inset.y }, { x: box.right - inset.x, y: box.bottom - inset.y },
    ];
    for (const point of points) {
      const front = document.elementFromPoint(point.x, point.y);
      if (front === null || element.contains(front) || front.contains(element)) continue;
      problems.push(`"${name(element)}" is covered by "${name(front)}"`);
      break;
    }
  }
  for (const scroller of scrollers) scroller.scrollTop = 0;
  return { drawn, problems };
}));

/** Draws the page the way 0.11.0 to 0.13.0 did: what should grow and scroll shrinks to the window instead. */
export const shrinkPageToWindow = (page: Page) => inBrowser("shrink the page to the window", () => page.evaluate(() => {
  for (const element of document.querySelectorAll<HTMLElement>("div")) {
    const style = getComputedStyle(element);
    if (style.flexGrow === "1" && style.flexShrink === "0" && style.display === "flex" && element.querySelector("button, img, input, [role=button], [role=group]") !== null) {
      element.style.flex = "1 1 0%";
      element.style.minHeight = "0";
    }
  }
}));

/** Measures the page at every screen size, in light and in dark, calling `each` with every measurement. */
export const measureEverywhere = Effect.fn(function* (input: {
  readonly page: Page;
  readonly each: (measured: { readonly size: string; readonly scheme: "light" | "dark"; readonly layout: Layout }) => Effect.Effect<void, string>;
}) {
  for (const viewport of VIEWPORTS) {
    for (const scheme of ["light", "dark"] as const) {
      yield* inBrowser("resize", () => input.page.setViewportSize(viewport));
      yield* inBrowser(`make the browser ${scheme}`, () => input.page.emulateMedia({ colorScheme: scheme }));
      yield* Effect.sleep("250 millis");
      const layout = yield* measureLayout(input.page);
      yield* input.each({ size: `${viewport.width}x${viewport.height}`, scheme, layout });
    }
  }
});
