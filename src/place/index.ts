import { useState } from "react";
import type { CurrentPlace, Place } from "./interface";

export * from "./interface";
export { tabOf } from "./parse";

/** In the app the place is kept in memory, starting at Accounts each time the app opens. */
export function usePlace(): CurrentPlace {
  const [place, go] = useState<Place>({ page: "accounts" });
  return { place, go };
}
