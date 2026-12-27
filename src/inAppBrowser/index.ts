import * as WebBrowser from "expo-web-browser";
import { Platform } from "react-native";
import { getInstalledAppVersion, MIN_FIREFOX_PASSKEY_MAJOR, parseMajorVersion } from "../../modules/installed-app-version";
import { createFirefoxBrowser } from "./firefox";
import { OutsidePageBrowser, type InAppBrowser } from "./interface";

export * from "./interface";

const firefox = createFirefoxBrowser({
  getInstalledAppVersion,
  parseMajorVersion,
  minimumMajorVersion: MIN_FIREFOX_PASSKEY_MAJOR,
  getCustomTabsSupportingBrowsersAsync: WebBrowser.getCustomTabsSupportingBrowsersAsync,
  openBrowserAsync: WebBrowser.openBrowserAsync,
});

/** Safari's view on iOS, whose passkey sheet lists Jive as Safari's does: iOS offers no other browser inside an app. */
const safari: InAppBrowser = {
  needsFirefox: false,
  getBrowser: async () => OutsidePageBrowser.Ready(),
  async openOutsidePage(url) {
    await WebBrowser.openBrowserAsync(url);
    return OutsidePageBrowser.Ready();
  },
};

const current = (): InAppBrowser => (Platform.OS === "android" ? firefox : safari);

export const inAppBrowser: InAppBrowser = {
  get needsFirefox() {
    return current().needsFirefox;
  },
  getBrowser: () => current().getBrowser(),
  openOutsidePage: (url) => current().openOutsidePage(url),
};
