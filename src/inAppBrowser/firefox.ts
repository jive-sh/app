import { Option } from "effect";
import { FIREFOX_PACKAGE, OutsidePageBrowser, type InAppBrowser } from "./interface";

/** What Android answers about Firefox and opens pages with: `modules/installed-app-version` and `expo-web-browser`. */
export interface FirefoxPhone {
  readonly getInstalledAppVersion: (packageName: string) => Promise<Option.Option<string>>;
  readonly parseMajorVersion: (versionName: string) => Option.Option<number>;
  readonly minimumMajorVersion: number;
  readonly getCustomTabsSupportingBrowsersAsync: () => Promise<{
    readonly browserPackages: ReadonlyArray<string>;
    readonly servicePackages: ReadonlyArray<string>;
  }>;
  readonly openBrowserAsync: (url: string, options: { readonly browserPackage: string; readonly createTask: boolean }) => Promise<unknown>;
}

/** Android's outside pages, opened only in a Firefox Custom Tab once Firefox is new enough to list Jive's passkeys. */
export function createFirefoxBrowser(phone: FirefoxPhone): InAppBrowser {
  const checkFirefox = async (): Promise<OutsidePageBrowser> => {
    const maybeVersion = await phone.getInstalledAppVersion(FIREFOX_PACKAGE);
    if (Option.isNone(maybeVersion)) return OutsidePageBrowser.FirefoxMissing();
    const version = maybeVersion.value;
    const { minimumMajorVersion } = phone;
    if (!Option.exists(phone.parseMajorVersion(version), (major) => major >= minimumMajorVersion))
      return OutsidePageBrowser.FirefoxTooOld({ version, minimumMajorVersion });
    // expo-web-browser counts a browser as fully supporting Custom Tabs only when it is on both lists.
    const { browserPackages, servicePackages } = await phone.getCustomTabsSupportingBrowsersAsync();
    return browserPackages.includes(FIREFOX_PACKAGE) && servicePackages.includes(FIREFOX_PACKAGE)
      ? OutsidePageBrowser.Ready()
      : OutsidePageBrowser.FirefoxTurnedOff();
  };
  const getBrowser = () => checkFirefox().catch(() => OutsidePageBrowser.FirefoxUnchecked());
  return {
    needsFirefox: true,
    getBrowser,
    async openOutsidePage(url) {
      const browser = await getBrowser();
      // In Jive's own task, so the Custom Tab opens over the app rather than behind expo-web-browser's proxy activity.
      if (browser._tag === "Ready") await phone.openBrowserAsync(url, { browserPackage: FIREFOX_PACKAGE, createTask: false });
      return browser;
    },
  };
}
