import { placeNameOf, type ReportedPlace } from "./placeName";

/** `29 Nov 2026, 10:41`, in the device's time zone. */
const whenText = (epochMs: number): string =>
  new Date(epochMs).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** When a machine last signed in and, only when the server reported a place with a name, roughly where. */
export function signedInText(machine: { readonly lastSignedInAt: number; readonly location?: ReportedPlace | undefined }): string {
  const place = machine.location === undefined ? undefined : placeNameOf(machine.location);
  const when = `Signed in ${whenText(machine.lastSignedInAt)}`;
  return place === undefined ? when : `${when} · near ${place}`;
}
