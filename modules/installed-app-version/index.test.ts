import { afterEach, describe, expect, test } from "bun:test";
import { Option } from "effect";
import { ABSENT } from "../../src/testDoubles/absent";
import { getInstalledAppVersion, MIN_FIREFOX_PASSKEY_MAJOR, parseMajorVersion } from "./index";

const FIREFOX = "org.mozilla.firefox";
const expoBefore: unknown = Reflect.get(globalThis, "expo");
afterEach(() => {
  Reflect.set(globalThis, "expo", expoBefore);
});
/** The phone's apps, as the native module answers for them: by version name, or JSON's null for one it can't see. */
const install = (installed: ReadonlyMap<string, string>) => {
  const asked: Array<string> = [];
  const module = {
    getInstalledAppVersion: async (packageName: string): Promise<unknown> => {
      asked.push(packageName);
      return Option.getOrElse(Option.fromUndefinedOr(installed.get(packageName)), () => ABSENT);
    },
  };
  Reflect.set(globalThis, "expo", { modules: { JiveInstalledAppVersion: module } });
  return asked;
};

describe("getInstalledAppVersion", () => {
  test("is none when the phone has no Firefox", async () => {
    const asked = install(new Map());
    expect(await getInstalledAppVersion(FIREFOX)).toEqual(Option.none());
    expect(asked).toEqual([FIREFOX]);
  });

  test.each([{ versionName: "142.0.1" }, { versionName: "143.0" }, { versionName: "162.0.2" }])(
    "is $versionName when that Firefox is installed",
    async ({ versionName }) => {
      install(new Map([[FIREFOX, versionName]]));
      expect(await getInstalledAppVersion(FIREFOX)).toEqual(Option.some(versionName));
    },
  );

  test("rejects on a build without the module, where it can't tell", async () => {
    Reflect.set(globalThis, "expo", { modules: {} });
    await expect(getInstalledAppVersion(FIREFOX)).rejects.toThrow("This build can't read the versions of installed apps");
    Reflect.deleteProperty(globalThis, "expo");
    await expect(getInstalledAppVersion(FIREFOX)).rejects.toThrow("This build can't read the versions of installed apps");
  });

  test("rejects an answer that isn't a version name", async () => {
    Reflect.set(globalThis, "expo", { modules: { JiveInstalledAppVersion: { getInstalledAppVersion: async () => 143 } } });
    await expect(getInstalledAppVersion(FIREFOX)).rejects.toThrow();
  });
});

describe("parseMajorVersion", () => {
  test.each([
    { versionName: "142.0.1", major: Option.some(142) },
    { versionName: "142.9", major: Option.some(142) },
    { versionName: "143.0", major: Option.some(143) },
    { versionName: "143", major: Option.some(143) },
    { versionName: "143.0b3", major: Option.some(143) },
    { versionName: "162.0.2", major: Option.some(162) },
    { versionName: "", major: Option.none() },
    { versionName: "Nightly 250101", major: Option.none() },
    { versionName: "v143.0", major: Option.none() },
  ])("reads $versionName", ({ versionName, major }) => {
    expect(parseMajorVersion(versionName)).toEqual(major);
  });

  test.each([
    { versionName: "142.0.1", isNewEnough: false },
    { versionName: "142.9", isNewEnough: false },
    { versionName: "143.0", isNewEnough: true },
    { versionName: "162.0.2", isNewEnough: true },
  ])("says Firefox $versionName asks Android for every new passkey: $isNewEnough", ({ versionName, isNewEnough }) => {
    expect(Option.exists(parseMajorVersion(versionName), (major) => major >= MIN_FIREFOX_PASSKEY_MAJOR)).toBe(isNewEnough);
  });
});
