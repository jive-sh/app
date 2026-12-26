import { Option } from "effect";
import { useState, type RefCallback } from "react";

/** Where React puts an element as it draws it. */
export interface ElementRef<Element> {
  /** Given to the element as its `ref`. */
  readonly attach: RefCallback<Element>;
  /** The element, none before it is drawn and after it is gone. */
  readonly getElement: () => Option.Option<Element>;
}

export function useElementRef<Element>(): ElementRef<Element> {
  const [ref] = useState((): ElementRef<Element> => {
    let maybeElement = Option.none<Element>();
    return {
      attach: (element) => {
        maybeElement = Option.fromNullOr(element);
      },
      getElement: () => maybeElement,
    };
  });
  return ref;
}
