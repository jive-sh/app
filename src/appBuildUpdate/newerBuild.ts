import { Array as Arr, Option, pipe, Schema } from "effect";

/**
 * Where the newest Android build installs from: `/install-links.json`, which every deploy writes into jive.sh from the
 * newest EAS build of the production profile (jive-abstract-app-expo's install links), naming the runtime version it
 * runs and its APK.
 */
export const INSTALL_LINKS_URL = "https://jive.sh/install-links.json";

/** The file, when it names an Android build with its APK. One from before those fields existed names none. */
const InstallLinks = Schema.Struct({
  android: Schema.Struct({ buildId: Schema.NonEmptyString, runtimeVersion: Schema.NonEmptyString, artifactUrl: Schema.NonEmptyString }),
});

/** A build that runs a newer runtime than the installed APK, so only installing it brings the app its native code. */
export type NewerBuild = (typeof InstallLinks.Type)["android"];

/** Each dotted part as a number; none when a part isn't a whole number, so an unreadable version is never "newer". */
const getParts = (version: string): Option.Option<ReadonlyArray<number>> => {
  const parts = version.split(".");
  return parts.every((part) => /^\d+$/.test(part)) ? Option.some(parts.map(Number)) : Option.none();
};
/** The part at `index`. A version stands for the same one with more zeros at its end. */
const partAt = (parts: ReadonlyArray<number>, index: number): number => Option.getOrElse(Arr.get(parts, index), () => 0);

export function isNewerRuntime(input: { readonly offered: string; readonly running: string }): boolean {
  const maybeParts = Option.all({ offered: getParts(input.offered), running: getParts(input.running) });
  if (Option.isNone(maybeParts)) return false;
  const { offered, running } = maybeParts.value;
  for (let index = 0; index < Math.max(offered.length, running.length); index++) {
    const difference = partAt(offered, index) - partAt(running, index);
    if (difference !== 0) return difference > 0;
  }
  return false;
}

/** The build `/install-links.json` names, when it runs a newer runtime than `runningRuntime` and names its APK. */
export const getNewerBuild = ({
  installLinks,
  runningRuntime,
}: {
  readonly installLinks: unknown;
  readonly runningRuntime: string;
}): Option.Option<NewerBuild> =>
  pipe(
    Schema.decodeUnknownOption(InstallLinks)(installLinks),
    Option.map(({ android }) => android),
    Option.filter(({ runtimeVersion }) => isNewerRuntime({ offered: runtimeVersion, running: runningRuntime })),
  );
