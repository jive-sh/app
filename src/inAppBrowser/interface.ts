import { Data } from "effect";

/**
 * Opens an outside page inside the app, in a browser whose passkey sheet lists Jive: a Firefox Custom Tab on Android,
 * Safari's view (`SFSafariViewController`) on iOS, and a new tab on the website.
 */

/** Firefox for Android, whose passkey sheet lists a third-party provider such as Jive from version 143 (Mozilla bug 1964526). */
export const FIREFOX_PACKAGE = "org.mozilla.firefox";
/** Firefox's page on Google Play, which offers to install it, update it or turn it back on, whichever the phone needs. */
export const FIREFOX_STORE_URL = `https://play.google.com/store/apps/details?id=${FIREFOX_PACKAGE}`;

/** Whether the browser for outside pages is ready, and what keeps Firefox from being ready on Android. */
export type OutsidePageBrowser = Data.TaggedEnum<{
  Ready: {};
  FirefoxMissing: {};
  /** `version` is Firefox's own, as Android reports it, such as "142.0". */
  FirefoxTooOld: { readonly version: string; readonly minimumMajorVersion: number };
  /** New enough, but Android lists no Firefox that opens Custom Tabs, as when Firefox is turned off in the phone's settings. */
  FirefoxTurnedOff: {};
  /** The phone couldn't say, as on a build without `modules/installed-app-version`: not a claim that Firefox is missing. */
  FirefoxUnchecked: {};
}>;
export const OutsidePageBrowser = Data.taggedEnum<OutsidePageBrowser>();

export interface InAppBrowser {
  /** True on Android, where outside pages open only in Firefox, which must be ready first. */
  readonly needsFirefox: boolean;
  /** Checked anew on each call, since Firefox may be installed or updated while the app is in the background. */
  getBrowser(): Promise<OutsidePageBrowser>;
  /** Opens `url` when the browser is `Ready`, and nothing otherwise. Resolves with the browser as it was found. */
  openOutsidePage(url: string): Promise<OutsidePageBrowser>;
}
