import packageJson from "../../package.json";

/**
 * What code is running, for the line at the bottom of every page (Alex, 2026-11-29: "the app should really show the
 * version at the bottom so i know if an OTA is there or not"). `release` is this package's version, so it names the
 * release the JavaScript running now was built from. In the app, `runtime` is the installed APK's runtime version,
 * which an update must match, and `update` the over-the-air update running (EAS Update's id and when it was
 * published), or `built-in` when the app runs the code its APK was built with. The website has neither.
 */
export interface RunningVersion {
  readonly release: string;
  readonly app?: {
    readonly runtime: string;
    readonly update: { readonly kind: "update"; readonly updateId: string; readonly publishedAt: Date } | { readonly kind: "built-in" };
  };
}

export const RELEASE: string = packageJson.version;

/** `29 Nov 2026, 10:41`, in the device's time zone. */
const publishedAtText = (publishedAt: Date): string =>
  publishedAt.toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });

/**
 * The line as a person reads it: `Jive 0.10.0 · website`, `Jive 0.10.0 · runtime 0.5.0 · update <id>, published 29 Nov
 * 2026, 10:41`, or `Jive 0.9.0 · runtime 0.5.0 · built-in, no update running`.
 */
export function runningVersionText(running: RunningVersion): string {
  const app = running.app;
  if (app === undefined) return `Jive ${running.release} · website`;
  const update = app.update.kind === "update"
    ? `update ${app.update.updateId}, published ${publishedAtText(app.update.publishedAt)}`
    : "built-in, no update running";
  return `Jive ${running.release} · runtime ${app.runtime} · ${update}`;
}
