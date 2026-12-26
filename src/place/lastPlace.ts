import { Option, Schema } from "effect";
import type { Account } from "../session";
import { pathOfPlace, placeOfUrl, type Place } from "./parse";

type Owner = Pick<Account, "username" | "createdAt">;
const LastPlace = Schema.fromJsonString(
  Schema.Struct({
    username: Schema.String,
    createdAt: Schema.Number,
    path: Schema.String.check(Schema.isPattern(/^\/[!-~]*$/)),
  }),
);

const sessions: Place = { page: "linkedDevices" };

/** Approval and phone links are handled separately by useVisit. */
export function getLinkedPlace(url: string): Option.Option<Place> {
  if (!/^https:\/\/jive\.sh(?:[/?#]|$)/i.test(url)) return Option.none();
  const place = placeOfUrl(url);
  if (place.page === "linkedDevices" && !/^https:\/\/jive\.sh\/?(?:[?#]|$)/i.test(url)) return Option.none();
  return Option.some(place);
}

export function encodeLastPlace({ account, place }: { readonly account: Owner; readonly place: Place }): string {
  return Schema.encodeSync(LastPlace)({ username: account.username, createdAt: account.createdAt, path: pathOfPlace(place) });
}

export function restoreLastPlace({ account, maybeSaved }: { readonly account: Owner; readonly maybeSaved: Option.Option<string> }): Place {
  const maybeLast = Option.flatMap(maybeSaved, Schema.decodeUnknownOption(LastPlace));
  if (Option.isNone(maybeLast)) return sessions;
  const { username, createdAt, path } = maybeLast.value;
  if (username !== account.username || createdAt !== account.createdAt) return sessions;
  // Links tolerate obsolete tabs and extra parameters. Restore only paths the app itself can save.
  const place = placeOfUrl("https://jive.sh" + path);
  return pathOfPlace(place) === path ? place : sessions;
}
