import { Array as Arr, Option } from "effect";
import type { HistoryEntry } from "../session";

/** Where the server places the address a request came from. */
type RequestPlace = Extract<HistoryEntry["location"], object>;

/** `Toronto, Ontario, CA`, or none when the server placed the address no closer than coordinates. */
export const getPlaceName = (place: Pick<RequestPlace, "city" | "region" | "countryCode">): Option.Option<string> => {
  const parts = Arr.getSomes([Option.fromUndefinedOr(place.city), Option.fromUndefinedOr(place.region), Option.fromUndefinedOr(place.countryCode)]);
  return Option.liftPredicate((name: string) => name !== "")(parts.filter((part) => part.trim() !== "").join(", "));
};
