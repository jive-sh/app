import type { Option } from "effect";

/**
 * Whether jive.sh names a build of the app that runs a newer runtime than the installed APK, so no over-the-air update
 * can reach this install. While one is named, the app shows nothing but the page asking to update it.
 */
export type BuildUpdate =
  | { readonly kind: "none" }
  | {
      readonly kind: "required";
      readonly runtimeVersion: string;
      /** Opening the new build's download failed, said in plain words; none until a try fails. */
      readonly maybeDownloadProblem: Option.Option<string>;
      /** Hands the new build's APK to the browser, which downloads it and opens its download page. */
      readonly download: () => void;
    };
