import { Option, pipe, Predicate, Schema } from "effect";

/**
 * The first Firefox for Android that asks Android's Credential Manager, and so Jive, for every new passkey. Before it,
 * Firefox asked the Credential Manager only when a website required or preferred a discoverable passkey
 * (`residentKey: "required"` or `"preferred"`), and asked Google Play services instead when it was `"discouraged"`, as
 * npm's is: https://bugzilla.mozilla.org/show_bug.cgi?id=1964526, fixed in Firefox 143.
 */
export const MIN_FIREFOX_PASSKEY_MAJOR = 143;

/** A native object's property, read as plain JavaScript reads it: Expo's own objects don't list theirs. */
const getProperty =
  (name: string) =>
  (owner: unknown): Option.Option<unknown> =>
    Predicate.isObject(owner) ? Option.fromNullishOr<unknown>(Reflect.get(owner, name)) : Option.none();

/**
 * The local `JiveInstalledAppVersion` Expo module of `modules/installed-app-version`, from Expo's JSI module registry
 * (`globalThis.expo.modules`). None on the website, in Bun's tests, and on a build from before native runtime 0.12.0.
 */
const getNativeFunction = (): Option.Option<(packageName: string) => unknown> =>
  pipe(
    getProperty("expo")(globalThis),
    Option.flatMap(getProperty("modules")),
    Option.flatMap(getProperty("JiveInstalledAppVersion")),
    Option.flatMap((native) =>
      pipe(
        getProperty("getInstalledAppVersion")(native),
        Option.filter(Predicate.isFunction),
        Option.map(
          (run) =>
            (packageName: string): unknown =>
              Reflect.apply(run, native, [packageName]),
        ),
      ),
    ),
  );

const readVersion = Schema.decodeUnknownSync(Schema.OptionFromNullOr(Schema.String));

/**
 * The version name Android has for the app with that package name (`"162.0.2"` for `org.mozilla.firefox`), or none when
 * it isn't installed. Android shows Jive only the apps `modules/installed-app-version/android/src/main/AndroidManifest.xml`
 * names, so any other is none too, and iOS answers none for every app. Rejects on a build without the module.
 */
export async function getInstalledAppVersion(packageName: string): Promise<Option.Option<string>> {
  const run = Option.getOrThrowWith(getNativeFunction(), () => new Error("This build can't read the versions of installed apps"));
  return readVersion(await run(packageName));
}

/** The number a version name starts with (143 for `"143.0b3"`), or none when it doesn't start with a digit. */
export const parseMajorVersion = (versionName: string): Option.Option<number> =>
  Option.map(Option.fromNullOr(/^\d+/.exec(versionName)), ([digits]) => Number(digits));
