import { Linking } from "react-native";
import { OutsidePageBrowser, type InAppBrowser } from "./interface";

export * from "./interface";

/** The website opens an outside page in a new tab of the person's own browser, as it always has. */
export const inAppBrowser: InAppBrowser = {
  needsFirefox: false,
  getBrowser: async () => OutsidePageBrowser.Ready(),
  async openOutsidePage(url) {
    await Linking.openURL(url);
    return OutsidePageBrowser.Ready();
  },
};
