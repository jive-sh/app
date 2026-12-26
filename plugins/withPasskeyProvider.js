"use strict";

const { createRunOncePlugin } = require("@expo/config-plugins");
const { resolvePasskeyProviderOptions } = require("./passkeyProvider/constants");
const { withAndroidPasskeyProvider } = require("./passkeyProvider/android");
const { withIosPasskeyProvider } = require("./passkeyProvider/ios");

/**
 * Expo Config Plugin configuring Jive's native OS Passkey Provider on:
 * - iOS 17+ / macOS 14+ (AutoFill Credential Provider Extension + shared App Group & Keychain Access Group)
 * - Android 14+ (CredentialProviderService + TYPE_PUBLIC_KEY_CREDENTIAL XML metadata + continuation Activity)
 *
 * @param {import("@expo/config-types").ExpoConfig} config
 * @param {import("./passkeyProvider/constants").PasskeyProviderProps} props
 */
function withPasskeyProvider(config, props = {}) {
  const options = resolvePasskeyProviderOptions(config, props);
  config = withIosPasskeyProvider(config, options);
  config = withAndroidPasskeyProvider(config, options);
  return config;
}

module.exports = createRunOncePlugin(withPasskeyProvider, "jive-passkey-provider", "1.0.0");
module.exports.withPasskeyProvider = withPasskeyProvider;
module.exports.resolvePasskeyProviderOptions = resolvePasskeyProviderOptions;
