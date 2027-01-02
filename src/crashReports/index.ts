import { Array as Arr, Option, pipe, Predicate, Schema } from "effect";
import * as SecureStore from "expo-secure-store";
import * as Updates from "expo-updates";
import { makeFunctionReference } from "../convex/functions";
import { Platform } from "react-native";
import { ignore } from "../ignore";
import { runningVersion } from "../runningVersion";
import { server } from "../server";
import { sessionIsCurrent } from "../sessionState";
import { CrashReport, recoverableNativeFrames, recoveryScriptFrames, scriptFrames } from "./report";

const enabled = Platform.OS === "android" && !__DEV__;
const kinds = ["workflow-render", "uncaught-js", "expo-recovery"] as const;
const keyOf = (kind: CrashReport["kind"]) => `jive.crash.${kind}`;
const lastExpoReport = "jive.crash.lastExpoReport";
const lastExpoScriptReport = "jive.crash.lastExpoScriptReport";
const MAX_AGE_MS = 7 * 24 * 60 * 60_000;
const record = makeFunctionReference<
  "mutation",
  {
    sessionToken: string;
    deviceSecret: string;
    report: typeof CrashReport.Encoded;
  },
  boolean
>("appCrashReports:record");

const KeptReport = Schema.fromJsonString(CrashReport);
const keep = (report: CrashReport): void => SecureStore.setItem(keyOf(report.kind), Schema.encodeSync(KeptReport)(report));
const getStored = (key: string): Option.Option<string> => Option.fromNullOr(SecureStore.getItem(key));

function queue(kind: CrashReport["kind"], cause: unknown, componentStack = ""): void {
  const { release, maybeApp } = runningVersion;
  if (!enabled || Option.isNone(maybeApp)) return;
  const { runtime, update } = maybeApp.value;
  try {
    const maybeStack = cause instanceof Error ? Option.fromUndefinedOr(cause.stack) : Option.none();
    const stack = scriptFrames(Option.getOrElse(maybeStack, () => ""));
    keep({
      kind,
      at: Date.now(),
      maybeRelease: Option.some(release),
      runtime,
      maybeUpdateId: update.kind === "update" ? Option.some(update.updateId) : Option.none(),
      stack: [...stack.slice(0, 8), ...scriptFrames(componentStack).slice(0, 4)],
    });
  } catch {
    // Diagnostics must never replace the original exception or interrupt recovery.
  }
}

export function reportWorkflowRenderError(cause: unknown, componentStack: string): void {
  queue("workflow-render", cause, componentStack);
  flush().catch(ignore);
}

type CheckedInPhone = { readonly sessionToken: string; readonly deviceSecret: string };
let maybePhone = Option.none<CheckedInPhone>();
let maybeFlushing = Option.none<Promise<void>>();

export function flushCrashReports(sessionToken: string, deviceSecret: string): void {
  if (!enabled) return;
  maybePhone = Option.some({ sessionToken, deviceSecret });
  flush().catch(ignore);
}

function flush(): Promise<void> {
  if (Option.isNone(maybePhone)) return Promise.resolve();
  if (Option.isSome(maybeFlushing)) return maybeFlushing.value;
  const flushing = sendReports(maybePhone.value)
    .catch(ignore)
    .finally(() => {
      maybeFlushing = Option.none();
    });
  maybeFlushing = Option.some(flushing);
  return flushing;
}

async function sendReports({ sessionToken, deviceSecret }: CheckedInPhone): Promise<void> {
  for (const kind of kinds) {
    const key = keyOf(kind);
    const maybeQueued = Option.filter(getStored(key), (kept) => kept !== "");
    if (Option.isNone(maybeQueued)) continue;
    const queued = maybeQueued.value;
    const report = Schema.decodeUnknownSync(KeptReport)(queued);
    const expired = report.at < Date.now() - MAX_AGE_MS;
    if (!(await sessionIsCurrent(sessionToken))) return;
    if (!expired && !(await server.mutation(record, { sessionToken, deviceSecret, report: Schema.encodeSync(CrashReport)(report) }, { skipQueue: true })))
      return;
    // A new failure might have replaced this slot while the report was in flight.
    if (Option.contains(getStored(key), queued)) SecureStore.setItem(key, "");
  }
}

type ErrorHandler = (cause: unknown, isFatal: boolean) => void;
interface ErrorUtils {
  getGlobalHandler(): ErrorHandler;
  setGlobalHandler(handler: ErrorHandler): void;
}
const isErrorUtils = (value: unknown): value is ErrorUtils =>
  Predicate.hasProperty(value, "getGlobalHandler") &&
  Predicate.isFunction(value.getGlobalHandler) &&
  Predicate.hasProperty(value, "setGlobalHandler") &&
  Predicate.isFunction(value.setGlobalHandler);
/** React Native's own, which only the app has. */
const maybeErrorUtils = Option.liftPredicate(isErrorUtils)(Reflect.get(globalThis, "ErrorUtils"));

/** When the last report of a kind was made, 0 before there was one. */
const getLastAt = (key: string): number => Number(Option.getOrElse(getStored(key), () => "0"));

async function queueExpoRecovery(): Promise<void> {
  if (Option.isNone(runningVersion.maybeApp)) return;
  const { runtime } = runningVersion.maybeApp.value;
  const last = getLastAt(lastExpoReport);
  const lastScript = getLastAt(lastExpoScriptReport);
  const entries = await Updates.readLogEntriesAsync(MAX_AGE_MS);
  const maybeFailure = pipe(
    entries
      .filter(({ timestamp, message }) => timestamp > Math.min(last, lastScript) && message.startsWith("ErrorRecovery: exception encountered:"))
      .sort((a, b) => b.timestamp - a.timestamp)
      .map((entry) => ({ entry, script: recoveryScriptFrames(entry.message) })),
    Arr.findFirst(({ entry, script }) => entry.timestamp > last || (script.length > 0 && entry.timestamp > lastScript)),
  );
  if (Option.isNone(maybeFailure)) return;
  const { entry, script } = maybeFailure.value;
  const nativeStack = Option.getOrElse(Option.fromNullishOr(entry.stacktrace), () => []);
  keep({
    kind: "expo-recovery",
    at: entry.timestamp,
    maybeRelease: Option.none(),
    runtime,
    maybeUpdateId: Option.fromNullishOr(entry.updateId),
    stack: [...script, ...recoverableNativeFrames(nativeStack)].slice(0, 12),
  });
  SecureStore.setItem(lastExpoReport, String(Math.max(last, entry.timestamp)));
  if (script.length > 0) SecureStore.setItem(lastExpoScriptReport, String(entry.timestamp));
}

if (enabled) {
  if (Option.isSome(maybeErrorUtils)) {
    const errorUtils = maybeErrorUtils.value;
    const previous = errorUtils.getGlobalHandler();
    errorUtils.setGlobalHandler((cause, isFatal) => {
      queue("uncaught-js", cause);
      previous(cause, isFatal);
    });
  }
  queueExpoRecovery().then(flush, ignore);
}
