import { convexSiteUrl } from "@jive-sh/server-client";
import { useEffect } from "react";
import { AppState } from "react-native";
import { isSessionEndedReason } from "../problem";
import { endSession, readSessionToken } from "../sessionState";
import { thisDevice } from ".";
import { createCheckIns } from "./checkIn";

export const checkIns = createCheckIns({
  device: thisDevice,
  readSessionToken,
  async post(body) {
    const response = await fetch(`${convexSiteUrl}/device-check-in`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (response.status !== 403 || body.sessionToken === undefined) return;
    const reply = await response.json();
    if (reply?.status === "refused" && isSessionEndedReason(reply.reason)) await endSession(body.sessionToken);
  },
  now: Date.now,
});

/** Reports this device at launch and whenever the app or the page comes to the front. Used once, at the root. */
export function useDeviceCheckIn(): void {
  useEffect(() => {
    void checkIns.seen();
    const listening = AppState.addEventListener("change", (state) => { if (state === "active") void checkIns.seen(); });
    return () => listening.remove();
  }, []);
}
