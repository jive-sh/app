import type { Place } from "./parse";

export type { AccountPlace, OrganizationsPlace, Place } from "./parse";

/** The open place on the home screen, and `go`, which opens another (on the website, a new entry in the address bar's history). */
export interface CurrentPlace {
  readonly place: Place;
  go(place: Place): void;
}
