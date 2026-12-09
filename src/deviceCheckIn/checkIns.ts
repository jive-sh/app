import { convexSiteUrl } from "@jive-sh/server-client";
import { useEffect } from "react";
import { flushCrashReports } from "../crashReports";
import { finishedChecks } from "../appUpdate";
import { isVisible, onForeground } from "../foreground";
import { isSessionEndedReason } from "../problem";
import { runningVersion } from "../runningVersion";
import { endSession, readSessionToken } from "../sessionState";
import { thisDevice } from ".";
import { createCheckIns, type RunningReport } from "./checkIn";

/** What runs here now, in the check-in's shape. */
function runningReport(): RunningReport {
  const { release, app } = runningVersion;
  if (app === undefined) return { release };
  const updateCheck = finishedChecks.last();
  return {
    release,
    app: {
      runtime: app.runtime,
      ...(app.channel === undefined ? {} : { channel: app.channel }),
      ...(app.update.kind === "update" ? { update: { id: app.update.updateId, publishedAt: app.update.publishedAt.getTime() } } : {}),
      ...(updateCheck === undefined ? {} : { updateCheck }),
    },
  };
}

export const checkIns = createCheckIns({
  device: thisDevice,
  readSessionToken,
  running: runningReport,
  async post(body) {
    const response = await fetch(`${convexSiteUrl}/device-check-in`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
    if (response.ok) flushCrashReports(body.sessionToken, body.deviceSecret);
    if (response.status !== 403) return;
    const reply = await response.json();
    if (reply?.status === "refused" && isSessionEndedReason(reply.reason)) await endSession(body.sessionToken);
  },
  now: Date.now,
  isVisible,
});

/**
 * Reports this device at launch, whenever the app or the page comes to the front, and whenever an update check
 * finishes. Used once, at the root.
 */
export function useDeviceCheckIn(): void {
  useEffect(() => {
    void checkIns.seen();
    const stopForeground = onForeground(() => void checkIns.seen());
    const stopChecks = finishedChecks.onFinished(() => void checkIns.updateChecked());
    return () => { stopForeground(); stopChecks(); };
  }, []);
}
