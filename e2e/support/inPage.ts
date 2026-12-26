import { Array as Arr, Option, pipe } from "effect";
import { installFixtureSocket } from "./fixtureSocket";

type ElementType<E extends Element> = abstract new () => E;

/**
 * What a test's code has in the page as `window.inPage`. Code given to `page.evaluate` runs in the browser, away from
 * every import of its file, so `bundle.ts` makes this one script, which each page gets before its own.
 */
const inPage = {
  Arr,
  Option,
  pipe,
  installFixtureSocket,
  /** Every element of this type that a selector finds, in the order of the page. */
  all<E extends Element>(type: ElementType<E>, selector: string, root: ParentNode = document): ReadonlyArray<E> {
    return Array.from(root.querySelectorAll(selector)).filter((element): element is E => element instanceof type);
  },
  /** The first of them. Throws, with the selector, when there is none. */
  pick<E extends Element>(type: ElementType<E>, selector: string, root: ParentNode = document): E {
    return Option.getOrThrowWith(Arr.head(inPage.all(type, selector, root)), () => new Error("Nothing on the page is " + selector));
  },
  /** The element itself or the nearest one around it that a selector fits. Throws when there is none. */
  around(element: Element, selector: string): Element {
    return Option.getOrThrowWith(Option.fromNullOr(element.closest(selector)), () => new Error("Nothing around the element is " + selector));
  },
  /** The element just before this one under the same parent, in a list that is empty for the first. */
  previous: (element: Element): ReadonlyArray<Element> => Option.toArray(Option.fromNullOr(element.previousElementSibling)),
  /** An attribute's value, empty when the element doesn't have it. */
  attribute: (element: Element, name: string): string => Option.getOrElse(Option.fromNullOr(element.getAttribute(name)), () => ""),
  /** An element's text without the spaces around it, empty when it has none. */
  textOf: (element: Element): string => Option.getOrElse(Option.fromNullOr(element.textContent), () => "").trim(),
  /** What the page keeps under a key while its tab is open: one text, or nothing. */
  stored: (key: string): ReadonlyArray<string> => Option.toArray(Option.fromNullOr(sessionStorage.getItem(key))),
  /** The color behind an element: its own, or that of the nearest element around it that isn't see-through. Empty when all are. */
  backgroundOf: (element: Element): string =>
    inPage
      .all(Element, "*")
      .filter((other) => other.contains(element))
      .map((other) => getComputedStyle(other).backgroundColor)
      .filter((color) => color !== "rgba(0, 0, 0, 0)")
      .slice(-1)
      .join(),
  /** Whether nothing is drawn over the middle of an element, so a person can press it. */
  isOnTop(element: Element): boolean {
    const { left, top, width, height } = element.getBoundingClientRect();
    return inPage
      .rootOf(element)
      .elementsFromPoint(left + width / 2, top + height / 2)
      .slice(0, 1)
      .some((hit) => element.contains(hit));
  },
  /** The page, or the shadow root an element is in. */
  rootOf(element: Element): Document | ShadowRoot {
    const root = element.getRootNode();
    if (root instanceof ShadowRoot || root instanceof Document) return root;
    throw new Error("The element isn't on the page");
  },
  /** The shadow roots inside an element. */
  shadowsIn: (host: Element): ReadonlyArray<ShadowRoot> => Arr.getSomes(Array.from(host.querySelectorAll("*"), (child) => Option.fromNullOr(child.shadowRoot))),
  /** Where a part of a wire is in the window, from 0 at its beginning to 1 at its end. */
  along: (wire: SVGGeometryElement, part: number): { readonly x: number; readonly y: number } => {
    const { x, y } = inPage.onScreen(wire, wire.getPointAtLength(wire.getTotalLength() * part));
    return { x, y };
  },
  /** Where a point of an SVG element is in the window. */
  onScreen: (element: SVGGraphicsElement, point: { readonly x: number; readonly y: number }): DOMPoint => {
    const matrix = Option.getOrThrowWith(Option.fromNullOr(element.getScreenCTM()), () => new Error("The drawing isn't shown"));
    return new DOMPoint(point.x, point.y).matrixTransform(matrix);
  },
};

declare global {
  interface Window {
    readonly inPage: typeof inPage;
  }
}
Object.assign(window, { inPage });
