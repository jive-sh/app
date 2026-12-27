import { describe, expect, test } from "bun:test";
import { Option } from "effect";
import { createFirefoxBrowser, type FirefoxPhone } from "./firefox";
import { FIREFOX_PACKAGE, FIREFOX_STORE_URL, OutsidePageBrowser } from "./interface";

const PAGE = "https://registry.example.org/settings/bot/tfa";
const CHROME = "com.android.chrome";

interface TestPhone {
  readonly maybeVersion: Option.Option<string>;
  readonly browserPackages: ReadonlyArray<string>;
  readonly servicePackages: ReadonlyArray<string>;
  readonly failing: boolean;
  readonly tabsFailing: boolean;
}
/** A phone with Firefox 143 that Android lists as opening Custom Tabs, and whose every answer comes. */
const PHONE: TestPhone = {
  maybeVersion: Option.some("143.0.1"),
  browserPackages: [CHROME, FIREFOX_PACKAGE],
  servicePackages: [CHROME, FIREFOX_PACKAGE],
  failing: false,
  tabsFailing: false,
};
const MAJORS: Readonly<Record<string, number>> = { "143.0.1": 143, "144.0b2": 144, "142.0": 142 };

/** A phone with Firefox `maybeVersion`, whose major versions are read from `MAJORS`, recording what it opened. */
const phoneWith = ({ maybeVersion, browserPackages, servicePackages, failing, tabsFailing }: TestPhone) => {
  const asked: Array<string> = [];
  const opened: Array<{ readonly url: string; readonly browserPackage: string; readonly createTask: boolean }> = [];
  const phone: FirefoxPhone = {
    async getInstalledAppVersion(packageName) {
      asked.push(packageName);
      if (failing) throw new Error("PackageManager is gone");
      return maybeVersion;
    },
    parseMajorVersion: (versionName) => Option.fromUndefinedOr(MAJORS[versionName]),
    minimumMajorVersion: 143,
    async getCustomTabsSupportingBrowsersAsync() {
      if (tabsFailing) throw new Error("No activity to resolve with");
      return { browserPackages, servicePackages };
    },
    async openBrowserAsync(url, { browserPackage, createTask }) {
      opened.push({ url, browserPackage, createTask });
      return { type: "opened" };
    },
  };
  return { asked, opened, browser: createFirefoxBrowser(phone) };
};

describe("Android's browser for outside pages", () => {
  test("is Firefox, which must be ready first", () => {
    expect(phoneWith({ ...PHONE, maybeVersion: Option.none() }).browser.needsFirefox).toBe(true);
  });

  test("asks Android about Firefox by its package", async () => {
    const { asked, browser } = phoneWith({ ...PHONE, maybeVersion: Option.none() });
    await browser.getBrowser();
    expect(asked).toEqual(["org.mozilla.firefox"]);
    expect(FIREFOX_STORE_URL).toBe("https://play.google.com/store/apps/details?id=org.mozilla.firefox");
  });

  test.each([
    { name: "no Firefox", given: { ...PHONE, maybeVersion: Option.none() }, browser: OutsidePageBrowser.FirefoxMissing() },
    { name: "a phone that can't say", given: { ...PHONE, maybeVersion: Option.none(), failing: true }, browser: OutsidePageBrowser.FirefoxUnchecked() },
    { name: "a phone whose browser list can't be read", given: { ...PHONE, tabsFailing: true }, browser: OutsidePageBrowser.FirefoxUnchecked() },
    {
      name: "Firefox 142",
      given: { ...PHONE, maybeVersion: Option.some("142.0") },
      browser: OutsidePageBrowser.FirefoxTooOld({ version: "142.0", minimumMajorVersion: 143 }),
    },
    {
      name: "a Firefox version without a number",
      given: { ...PHONE, maybeVersion: Option.some("Nightly") },
      browser: OutsidePageBrowser.FirefoxTooOld({ version: "Nightly", minimumMajorVersion: 143 }),
    },
    { name: "Firefox 143", given: { ...PHONE, maybeVersion: Option.some("143.0.1") }, browser: OutsidePageBrowser.Ready() },
    { name: "a Firefox 144 beta", given: { ...PHONE, maybeVersion: Option.some("144.0b2") }, browser: OutsidePageBrowser.Ready() },
    {
      name: "Firefox 143 that opens no Custom Tabs",
      given: { ...PHONE, maybeVersion: Option.some("143.0.1"), browserPackages: [CHROME], servicePackages: [CHROME] },
      browser: OutsidePageBrowser.FirefoxTurnedOff(),
    },
    {
      name: "Firefox 143 without the Custom Tabs service",
      given: { ...PHONE, maybeVersion: Option.some("143.0.1"), servicePackages: [CHROME] },
      browser: OutsidePageBrowser.FirefoxTurnedOff(),
    },
    {
      name: "Firefox 143 that no Custom Tab resolves to",
      given: { ...PHONE, maybeVersion: Option.some("143.0.1"), browserPackages: [CHROME] },
      browser: OutsidePageBrowser.FirefoxTurnedOff(),
    },
  ])("is $browser._tag with $name", async ({ given, browser }) => {
    const { opened, browser: firefox } = phoneWith(given);
    expect(await firefox.getBrowser()).toEqual(browser);
    expect(await firefox.openOutsidePage(PAGE)).toEqual(browser);
    expect(opened).toEqual(browser._tag === "Ready" ? [{ url: PAGE, browserPackage: "org.mozilla.firefox", createTask: false }] : []);
  });

  test("checks Firefox again each time, so one installed meanwhile opens the page", async () => {
    const versions: Array<Option.Option<string>> = [Option.none(), Option.some("143.0.1")];
    const opened: Array<string> = [];
    const browser = createFirefoxBrowser({
      getInstalledAppVersion: async () => Option.flatten(Option.fromUndefinedOr(versions.shift())),
      parseMajorVersion: () => Option.some(143),
      minimumMajorVersion: 143,
      getCustomTabsSupportingBrowsersAsync: async () => ({ browserPackages: [FIREFOX_PACKAGE], servicePackages: [FIREFOX_PACKAGE] }),
      async openBrowserAsync(url) {
        opened.push(url);
      },
    });
    expect(await browser.openOutsidePage(PAGE)).toEqual(OutsidePageBrowser.FirefoxMissing());
    expect(await browser.openOutsidePage(PAGE)).toEqual(OutsidePageBrowser.Ready());
    expect(opened).toEqual([PAGE]);
  });

  test("fails to open a page that the Custom Tab doesn't open", async () => {
    const browser = createFirefoxBrowser({
      getInstalledAppVersion: async () => Option.some("143.0.1"),
      parseMajorVersion: () => Option.some(143),
      minimumMajorVersion: 143,
      getCustomTabsSupportingBrowsersAsync: async () => ({ browserPackages: [FIREFOX_PACKAGE], servicePackages: [FIREFOX_PACKAGE] }),
      openBrowserAsync: async () => {
        throw new Error("No matching browser activity found");
      },
    });
    await expect(browser.openOutsidePage(PAGE)).rejects.toThrow("No matching browser activity found");
  });
});
