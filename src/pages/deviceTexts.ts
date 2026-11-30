import type { HistoryEntry } from "../session";
import { placeNameOf } from "./placeName";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const count = (n: number, unit: string): string => `${n} ${unit}${n === 1 ? "" : "s"} ago`;

/** `just now`, `5 minutes ago`, `2 days ago`. */
export function agoText({ at, now }: { readonly at: number; readonly now: number }): string {
  const passed = Math.max(0, now - at);
  if (passed < MINUTE) return "just now";
  if (passed < HOUR) return count(Math.floor(passed / MINUTE), "minute");
  if (passed < DAY) return count(Math.floor(passed / HOUR), "hour");
  return count(Math.floor(passed / DAY), "day");
}

/** Whether a device is in use, in a shape and in words: `● Active now` or `○ 2 days ago`; nothing when no one knows. */
export function activeText({ activeNow, lastActiveAt, now }: { readonly activeNow: boolean; readonly lastActiveAt?: number | undefined; readonly now: number }): string | undefined {
  if (activeNow) return "● Active now";
  return lastActiveAt === undefined ? undefined : `○ ${agoText({ at: lastActiveAt, now })}`;
}

const KINDS = { phone: "A phone", browser: "A browser", computer: "A computer", unknown: "A device" } as const;

/** What a device is called: the name it was given or reports, or what kind it is while it has reported nothing. */
export const deviceNameOf = (device: { readonly name?: string; readonly kind: keyof typeof KINDS }): string => device.name ?? KINDS[device.kind];

/** What a device says of itself under its name: its own name for itself when it was given another, and a computer's key. */
export function deviceDetail(device: { readonly name?: string; readonly osName?: string; readonly keyName?: string }): string | undefined {
  const parts = [
    ...(device.osName === undefined || device.osName === device.name ? [] : [device.osName]),
    ...(device.keyName === undefined ? [] : [`key ${device.keyName}`]),
  ];
  return parts.length === 0 ? undefined : parts.join(" · ");
}

/** `Nov 28, 3:14 PM`, in the device's time zone. */
const momentText = (at: number): string => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).replace(/\u202f/g, " ");

/** One line of a device's history: what happened, marked by a sign and in words, and under it when, what asked and where from. */
export function historyTexts(entry: HistoryEntry): { readonly what: string; readonly detail: string } {
  const by = entry.approvedBy === undefined ? "" : ` on ${entry.approvedBy.name ?? "another device"}`;
  const what = entry.outcome === "signedIn" ? (entry.event === "phoneLink" ? "✓ Signed in with a phone link" : "✓ Signed in")
    : entry.outcome === "approved" ? `✓ Approved${by}`
      : entry.outcome === "refused" ? `✕ Refused${by}`
        : entry.outcome === "expired" ? "– Expired, no answer"
          : "… Waiting for an answer";
  const programs = (entry.programs ?? []).map((chain) => chain.join(" › ")).filter((chain) => chain !== "");
  const place = entry.location === undefined ? undefined : placeNameOf(entry.location);
  return {
    what,
    detail: [momentText(entry.at), ...programs, ...(place === undefined ? [] : [`reported near ${place}`])].join(" · "),
  };
}

const dayText = (at: number): string => new Date(at).toLocaleString("en-US", { month: "short", day: "numeric" });

/** `today`, `yesterday` or `Nov 28`, by the device's calendar. */
function lastDayText({ at, now }: { readonly at: number; readonly now: number }): string {
  const day = (time: number) => new Date(time).toDateString();
  return day(at) === day(now) ? "today" : day(at) === day(now - DAY) ? "yesterday" : dayText(at);
}

/** `Added Oct 21 · last used today, on this device`; a passkey not used since the server records that says only when it was added. */
export function passkeyText({ passkey, now }: { readonly passkey: { readonly addedAt: number; readonly lastUsedAt?: number; readonly usedByThisDevice: boolean }; readonly now: number }): string {
  const added = `Added ${dayText(passkey.addedAt)}`;
  if (passkey.lastUsedAt === undefined) return added;
  return `${added} · last used ${lastDayText({ at: passkey.lastUsedAt, now })}${passkey.usedByThisDevice ? ", on this device" : ""}`;
}
