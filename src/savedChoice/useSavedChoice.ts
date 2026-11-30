import { useCallback, useEffect, useRef, useState } from "react";
import type { SavedChoice } from "./interface";

/** The saved choice, read once at start, and `choose`, which applies another at once and saves it. The fallback shows until it is read. */
export function useSavedChoice<Choice extends string>(store: SavedChoice<Choice>): { readonly choice: Choice; readonly choose: (choice: Choice) => void } {
  const [choice, setChoice] = useState(store.fallback);
  const chosen = useRef(false);

  useEffect(() => {
    let current = true;
    store.read().then((saved) => { if (current && !chosen.current) setChoice(saved); }, () => undefined);
    return () => { current = false; };
  }, [store]);

  const choose = useCallback((next: Choice) => {
    chosen.current = true;
    setChoice(next);
    store.save(next).catch(() => undefined);
  }, [store]);

  return { choice, choose };
}
