import { convexSiteUrl } from "@jive-sh/server-client";
import { Option, Schema } from "effect";
import { useEffect } from "react";
import { flushCrashReports } from "../crashReports";
import { finishedChecks } from "../appUpdate";
import { ANSWER_LIMITS } from "../convex/answerLimits";
import { fetchWithin } from "../fetchWithin";
import { isVisible, onForeground } from "../foreground";
import { ignore } from "../ignore";
import { isSessionEndedReason } from "../problem";
import { runningVersion } from "../runningVersion";
import { endSession, getSessionToken } from "../sessionState";
import { thisDevice } from ".";
import { createCheckIns, writeCheckIn, type RunningReport } from "./checkIn";

/** What runs here now, in the check-in's shape. */
const runningReport = (): RunningReport => ({
  release: runningVersion.release,
  maybeApp: Option.map(runningVersion.maybeApp, ({ runtime, maybeChannel, update }) => ({
    runtime,
    maybeChannel,
    maybeUpdate: update.kind === "update" ? Option.some({ id: update.updateId, publishedAt: update.publishedAt.getTime() }) : Option.none(),
    maybeUpdateCheck: finishedChecks.getLast(),
  })),
});

/** The reply that turns a check-in down. */
const Refusal = Schema.Struct({ status: Schema.Literal("refused"), reason: Schema.Unknown });

export const checkIns = createCheckIns({
  device: thisDevice,
  getSessionToken,
  running: runningReport,
  async post(body) {
    // Every later check-in waits for this one. The address runs an action, so it has an action's limit.
    const response = await fetchWithin({
      limitMs: ANSWER_LIMITS.actionMs,
      request: [`${convexSiteUrl}/device-check-in`, { method: "POST", headers: { "content-type": "application/json" }, body: writeCheckIn(body) }],
    });
    if (response.ok) flushCrashReports(body.sessionToken, body.deviceSecret);
    if (response.status !== 403) return;
    const maybeRefusal = Schema.decodeUnknownOption(Refusal)(await response.json());
    if (Option.exists(maybeRefusal, ({ reason }) => isSessionEndedReason(reason))) await endSession(body.sessionToken);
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
    checkIns.seen().catch(ignore);
    const stopForeground = onForeground(() => {
      checkIns.seen().catch(ignore);
    });
    const stopChecks = finishedChecks.onFinished(() => {
      checkIns.updateChecked().catch(ignore);
    });
    return () => {
      stopForeground();
      stopChecks();
    };
  }, []);
}
