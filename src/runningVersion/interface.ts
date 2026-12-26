import type { Option } from "effect";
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
  /** None on the website. */
  readonly maybeApp: Option.Option<{
    readonly runtime: string;
    /** The EAS Update channel the APK was built to listen on; none when the build names none. */
    readonly maybeChannel: Option.Option<string>;
    readonly update: { readonly kind: "update"; readonly updateId: string; readonly publishedAt: Date } | { readonly kind: "built-in" };
  }>;
}

export const RELEASE: string = packageJson.version;

/** The release number shown on web and Android. */
export function runningVersionText(running: RunningVersion): string {
  return running.release;
}
