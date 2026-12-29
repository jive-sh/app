import { Option } from "effect";
import type { PasskeyProviderBridge } from "./interface";

/** Website no-op: OS Passkey Provider extensions exist only in the native iOS/macOS and Android apps. */
export const passkeyProviderBridge: PasskeyProviderBridge = {
  isSupported: false,
  canCheckProviderStatus: false,
  canOpenProviderSettings: false,
  async syncOrgMasterKey() {},
  async syncOrganizations() {},
  async syncPasskeys() {},
  async clearAll() {},
  async getProviderState() {
    return { enabled: false, supportsIncrementalUpdates: false, maybeSupported: Option.some(false) };
  },
  async getProviderStatus() {
    return "unavailable";
  },
  async openProviderSettings() {
    return false;
  },
};
