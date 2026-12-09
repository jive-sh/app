import { Option, Schema } from "effect";

/**
 * Where the newest Android build installs from: `/install-links.json`, which every deploy writes into jive.sh from the
 * newest EAS build of the production profile (jive-abstract-app-expo's install links), naming the runtime version it
 * runs and its APK.
 */
export const INSTALL_LINKS_URL = "https://jive.sh/install-links.json";

const InstallLinks = Schema.Struct({
  android: Schema.optionalKey(Schema.Struct({
    buildId: Schema.NonEmptyString,
    runtimeVersion: Schema.optionalKey(Schema.NonEmptyString),
    artifactUrl: Schema.optionalKey(Schema.NonEmptyString),
  })),
});

/** A build that runs a newer runtime than the installed APK, so only installing it brings the app its native code. */
export interface NewerBuild {
  readonly buildId: string;
  readonly runtimeVersion: string;
  readonly artifactUrl: string;
}

/** Each dotted part as a number; none when a part isn't a whole number, so an unreadable version is never "newer". */
function partsOf(version: string): Option.Option<ReadonlyArray<number>> {
  const parts = version.split(".").map((part) => (/^\d+$/.test(part) ? Number(part) : Number.NaN));
  return parts.some(Number.isNaN) ? Option.none() : Option.some(parts);
}

export function isNewerRuntime(input: { readonly offered: string; readonly running: string }): boolean {
  const offered = partsOf(input.offered);
  const running = partsOf(input.running);
  if (Option.isNone(offered) || Option.isNone(running)) return false;
  for (let index = 0; index < Math.max(offered.value.length, running.value.length); index++) {
    const difference = (offered.value[index] ?? 0) - (running.value[index] ?? 0);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

/** The build `/install-links.json` names, when it runs a newer runtime than `runningRuntime` and names its APK. */
export function newerBuildOf(input: { readonly installLinks: unknown; readonly runningRuntime: string }): Option.Option<NewerBuild> {
  const decoded = Schema.decodeUnknownOption(InstallLinks)(input.installLinks);
  if (Option.isNone(decoded) || decoded.value.android === undefined) return Option.none();
  const { buildId, runtimeVersion, artifactUrl } = decoded.value.android;
  if (runtimeVersion === undefined || artifactUrl === undefined) return Option.none();
  if (!isNewerRuntime({ offered: runtimeVersion, running: input.runningRuntime })) return Option.none();
  return Option.some({ buildId, runtimeVersion, artifactUrl });
}
