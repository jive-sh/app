import { Array as Arr, Option, pipe } from "effect";
import type { Device, HistoryEntry, Passkey } from "../session";
import { getPlaceName } from "./placeName";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** What a page shows for a name nobody reported. */
export const UNKNOWN = "unknown";

const count = (n: number, unit: string): string => `${n} ${unit}${n === 1 ? "" : "s"} ago`;

/** `just now`, `5 minutes ago`, `2 days ago`. */
export function agoText({ at, now }: { readonly at: number; readonly now: number }): string {
  const passed = Math.max(0, now - at);
  if (passed < MINUTE) return "just now";
  if (passed < HOUR) return count(Math.floor(passed / MINUTE), "minute");
  if (passed < DAY) return count(Math.floor(passed / HOUR), "hour");
  return count(Math.floor(passed / DAY), "day");
}

/** Whether a device is in use, in a shape and in words: `● Online now` or `○ Last seen 2 days ago`; none when no one knows. */
export const getActiveText = ({ device, now }: { readonly device: Pick<Device, "activeNow" | "lastActiveAt">; readonly now: number }): Option.Option<string> =>
  device.activeNow ? Option.some("● Online now") : Option.map(Option.fromUndefinedOr(device.lastActiveAt), (at) => `○ Last seen ${agoText({ at, now })}`);

/** What a device is called: the name it was given or reports, "unknown" while it has reported nothing. */
export const deviceNameOf = (device: Pick<Device, "name">): string => Option.getOrElse(Option.fromUndefinedOr(device.name), () => UNKNOWN);

/** What a device is, under its name: its own name for itself when it was given another, or its kind, and then a computer's key. */
export function getDeviceDetail(device: Pick<Device, "name" | "osName" | "keyName" | "kind">): Option.Option<string> {
  const maybeName = Option.fromUndefinedOr(device.name);
  const maybeWhat = pipe(
    Option.fromUndefinedOr(device.osName),
    Option.filter((osName) => !Option.contains(maybeName, osName)),
    Option.orElse(() => (device.kind === "unknown" ? Option.none() : Option.some(device.kind))),
  );
  const parts = Arr.getSomes([maybeWhat, Option.map(Option.fromUndefinedOr(device.keyName), (keyName) => `key ${keyName}`)]);
  return parts.length === 0 ? Option.none() : Option.some(parts.join(" · "));
}

/** `Nov 28, 3:14 PM`, in the device's time zone. */
export const momentText = (at: number): string =>
  new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).replace(/\u202f/g, " ");

/** The programs that asked, each from its oldest ancestor to itself. */
export const programTexts = (chains: ReadonlyArray<ReadonlyArray<string>>): ReadonlyArray<string> =>
  chains.map((chain) => chain.join(" › ")).filter((chain) => chain !== "");

function outcomeText({ event, outcome, ...entry }: HistoryEntry): string {
  const by = Option.match(Option.fromUndefinedOr(entry.approvedBy), { onNone: () => "", onSome: (device) => ` on ${deviceNameOf(device)}` });
  switch (outcome) {
    case "signedIn":
      return event === "phoneLink" ? "✓ Signed in · phone link" : "✓ Signed in";
    case "approved":
      return `✓ Approved${by}`;
    case "refused":
      return `✕ Refused${by}`;
    case "expired":
      return "– Expired";
    case "pending":
      return "… Waiting";
  }
}

/** One line of a device's history: what happened, marked by a sign and in words, and under it when, what asked and where from. */
export const historyTexts = (entry: HistoryEntry): { readonly what: string; readonly detail: string } => ({
  what: outcomeText(entry),
  detail: [
    momentText(entry.at),
    ...programTexts(Option.getOrElse(Option.fromUndefinedOr(entry.programs), () => [])),
    ...Option.toArray(Option.flatMap(Option.fromUndefinedOr(entry.location), getPlaceName)),
  ].join(" · "),
});

const dayText = (at: number): string => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric" });

/** `today`, `yesterday` or `Nov 28`, by the device's calendar. */
function lastDayText({ at, now }: { readonly at: number; readonly now: number }): string {
  const day = (time: number) => new Date(time).toDateString();
  return day(at) === day(now) ? "today" : day(at) === day(now - DAY) ? "yesterday" : dayText(at);
}

/** `Added Oct 21 · Used today · This device`; a passkey not used since the server records that says only when it was added. */
export const passkeyText = ({
  passkey,
  now,
}: {
  readonly passkey: Pick<Passkey, "addedAt" | "lastUsedAt" | "usedByThisDevice">;
  readonly now: number;
}): string =>
  `Added ${dayText(passkey.addedAt)}` +
  Option.match(Option.fromUndefinedOr(passkey.lastUsedAt), {
    onNone: () => "",
    onSome: (at) => ` · Used ${lastDayText({ at, now })}${passkey.usedByThisDevice ? " · This device" : ""}`,
  });
