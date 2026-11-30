import { convexSiteUrl } from "@jive-sh/server-client";
import { useEffect } from "react";
import { AppState } from "react-native";
import { deviceCredentials } from "../device";
import { thisDevice } from ".";
import { createCheckIns } from "./checkIn";

export const checkIns = createCheckIns({
  device: thisDevice,
  readSessionToken: () => deviceCredentials.readStoredToken(),
  post: (body) => fetch(`${convexSiteUrl}/device-check-in`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }),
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
