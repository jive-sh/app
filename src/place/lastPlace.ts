import { Option, Schema } from "effect";
import type { Account } from "../session";
import { APPROVALS, pathOfPlace, placeOfUrl, type Place } from "./parse";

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

/** An open request to approve an action is over soon, so its list is saved instead. */
export function encodeLastPlace({ account, place }: { readonly account: Owner; readonly place: Place }): string {
  const path = pathOfPlace(place.page === "approvals" ? APPROVALS : place);
  return Schema.encodeSync(LastPlace)({ username: account.username, createdAt: account.createdAt, path });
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
