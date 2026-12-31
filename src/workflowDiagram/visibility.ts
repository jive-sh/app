/** Whether the person can see the diagram now, and word each time that may have changed. */
export interface PageVisibility {
  readonly isVisible: () => boolean;
  /** Returns what stops listening. */
  readonly onChange: (listener: () => void) => () => void;
}

/** On the website: the browser tab's own visibility. */
export const documentVisibility: PageVisibility = {
  isVisible: () => document.visibilityState === "visible",
  onChange(listener) {
    document.addEventListener("visibilitychange", listener);
    return () => document.removeEventListener("visibilitychange", listener);
  },
};

/**
 * In the app's webview: whether the app may be on the screen, which only the app can tell and sends in each time it
 * changes. A webview can't see that the app went to the background.
 */
export function createSentVisibility(isVisible: boolean): PageVisibility & { readonly set: (isVisible: boolean) => void } {
  let current = isVisible;
  const listeners = new Set<() => void>();
  return {
    isVisible: () => current,
    onChange(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    set(next) {
      if (next === current) return;
      current = next;
      for (const listener of listeners) listener();
    },
  };
}
