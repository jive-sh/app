import * as SecureStore from "expo-secure-store";
import * as Updates from "expo-updates";
import { makeFunctionReference } from "../convex/functions";
import { Platform } from "react-native";
import { runningVersion } from "../runningVersion";
import { server } from "../server";
import { sessionIsCurrent } from "../sessionState";
import { recoverableNativeFrames, recoveryScriptFrames, scriptFrames, type CrashReport } from "./report";

const enabled = Platform.OS === "android" && !__DEV__;
const kinds = ["workflow-render", "uncaught-js", "expo-recovery"] as const;
const keyOf = (kind: CrashReport["kind"]) => `jive.crash.${kind}`;
const lastExpoReport = "jive.crash.lastExpoReport";
const lastExpoScriptReport = "jive.crash.lastExpoScriptReport";
const MAX_AGE_MS = 7 * 24 * 60 * 60_000;
const record = makeFunctionReference<"mutation", {
  sessionToken: string; deviceSecret: string; report: CrashReport;
}, boolean>("appCrashReports:record");

function queue(kind: CrashReport["kind"], cause: unknown, componentStack = ""): void {
  const { release, app } = runningVersion;
  if (!enabled || app === undefined) return;
  try {
    const stack = scriptFrames(cause instanceof Error ? cause.stack ?? "" : "");
    const report: CrashReport = {
      kind, at: Date.now(), release, runtime: app.runtime,
      ...(app.update.kind === "update" ? { updateId: app.update.updateId } : {}),
      stack: [...stack.slice(0, 8), ...scriptFrames(componentStack).slice(0, 4)],
    };
    SecureStore.setItem(keyOf(kind), JSON.stringify(report));
  } catch {
    // Diagnostics must never replace the original exception or interrupt recovery.
  }
}

export function reportWorkflowRenderError(cause: unknown, componentStack: string): void {
  queue("workflow-render", cause, componentStack);
  void flush();
}

type CheckedInPhone = { readonly sessionToken: string; readonly deviceSecret: string };
let phone: CheckedInPhone | undefined;
let flushing: Promise<void> | undefined;

export function flushCrashReports(sessionToken: string, deviceSecret: string): void {
  if (!enabled) return;
  phone = { sessionToken, deviceSecret };
  void flush();
}

function flush(): Promise<void> {
  if (phone === undefined) return Promise.resolve();
  if (flushing !== undefined) return flushing;
  flushing = sendReports(phone).catch(() => undefined).finally(() => { flushing = undefined; });
  return flushing;
}

async function sendReports({ sessionToken, deviceSecret }: CheckedInPhone): Promise<void> {

  for (const kind of kinds) {
    const key = keyOf(kind);
    const queued = SecureStore.getItem(key);
    if (!queued) continue;
    const report = JSON.parse(queued) as CrashReport;
    const expired = report.at < Date.now() - MAX_AGE_MS;
    if (!await sessionIsCurrent(sessionToken)) return;
    if (!expired && !await server.mutation(record, { sessionToken, deviceSecret, report }, { skipQueue: true })) return;
    // A new failure might have replaced this slot while the report was in flight.
    if (SecureStore.getItem(key) === queued) SecureStore.setItem(key, "");
  }
}

type ErrorHandler = (cause: unknown, isFatal: boolean) => void;
const errorUtils = (globalThis as { ErrorUtils?: {
  getGlobalHandler(): ErrorHandler;
  setGlobalHandler(handler: ErrorHandler): void;
} }).ErrorUtils;

async function queueExpoRecovery(): Promise<void> {
  const runtime = runningVersion.app?.runtime;
  if (runtime === undefined) return;
  const last = Number(SecureStore.getItem(lastExpoReport) ?? 0);
  const lastScript = Number(SecureStore.getItem(lastExpoScriptReport) ?? 0);
  const entries = await Updates.readLogEntriesAsync(MAX_AGE_MS);
  const failure = entries.filter(({ timestamp, message }) => timestamp > Math.min(last, lastScript)
    && message.startsWith("ErrorRecovery: exception encountered:"))
    .sort((a, b) => b.timestamp - a.timestamp)
    .map((entry) => ({ entry, script: recoveryScriptFrames(entry.message) }))
    .find(({ entry, script }) => entry.timestamp > last || (script.length > 0 && entry.timestamp > lastScript));
  if (failure === undefined) return;
  const { timestamp, updateId, stacktrace } = failure.entry;
  const report: CrashReport = {
    kind: "expo-recovery", at: timestamp, runtime,
    ...(updateId === undefined ? {} : { updateId }),
    stack: [...failure.script, ...recoverableNativeFrames(stacktrace ?? [])].slice(0, 12),
  };
  SecureStore.setItem(keyOf(report.kind), JSON.stringify(report));
  SecureStore.setItem(lastExpoReport, String(Math.max(last, timestamp)));
  if (failure.script.length > 0) SecureStore.setItem(lastExpoScriptReport, String(timestamp));
}

if (enabled) {
  if (errorUtils !== undefined) {
    const previous = errorUtils.getGlobalHandler();
    errorUtils.setGlobalHandler((cause, isFatal) => {
      queue("uncaught-js", cause);
      previous(cause, isFatal);
    });
  }
  void queueExpoRecovery().then(flush, () => undefined);
}
