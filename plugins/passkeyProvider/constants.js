"use strict";

const DEFAULT_IOS_BUNDLE_IDENTIFIER = "sh.jive.app";
const DEFAULT_EXTENSION_NAME = "JiveCredentialProvider";
const DEFAULT_IOS_DEPLOYMENT_TARGET = "17.0";
const DEFAULT_MACOS_DEPLOYMENT_TARGET = "14.0";

const ANDROID_SERVICE_NAME = "sh.jive.passkeyprovider.JiveCredentialProviderService";
const ANDROID_ACTIVITY_NAME = "sh.jive.passkeyprovider.JivePasskeyActivity";
const ANDROID_CREDENTIAL_PROVIDER_XML_NAME = "jive_credential_provider";

const IOS_EXTENSION_SWIFT_FILES = [
  "JivePasskeyOffers.swift",
  "JiveSharedStore.swift",
  "JiveWebAuthn.swift",
  "JiveConvexClient.swift",
  "CredentialProviderViewController.swift",
];

/**
 * What the plugin works out for one app.
 *
 * @typedef {object} PasskeyProviderOptions
 * @property {string} bundleIdentifier
 * @property {string} extensionName
 * @property {string} extensionBundleIdentifier
 * @property {string} appGroup
 * @property {string} keychainAccessGroup
 * @property {string} displayName
 * @property {string} iosDeploymentTarget
 * @property {string} macOsDeploymentTarget
 * @property {string} marketingVersion
 * @property {string} buildNumber
 * @property {string} androidServiceName
 * @property {string} androidActivityName
 * @property {string} androidCredentialProviderXmlName
 */

/**
 * What `app.json` may set beside the plugin's name in place of what the app's own configuration gives.
 *
 * @typedef {{ [Name in Exclude<keyof PasskeyProviderOptions, "keychainAccessGroup" | "marketingVersion" | "buildNumber">]?: string }} PasskeyProviderProps
 */

/**
 * @param {import("@expo/config-types").ExpoConfig} config
 * @param {PasskeyProviderProps} props
 * @returns {PasskeyProviderOptions}
 */
function resolvePasskeyProviderOptions(config, props = {}) {
  const { name = "Jive", version: marketingVersion = "1.0.0", ios = {} } = config;
  const { bundleIdentifier: appIdentifier = DEFAULT_IOS_BUNDLE_IDENTIFIER, buildNumber = "1" } = ios;
  const { bundleIdentifier = appIdentifier, extensionName = DEFAULT_EXTENSION_NAME } = props;
  const {
    extensionBundleIdentifier = `${bundleIdentifier}.${extensionName}`,
    appGroup = `group.${bundleIdentifier}`,
    displayName = name,
    iosDeploymentTarget = DEFAULT_IOS_DEPLOYMENT_TARGET,
    macOsDeploymentTarget = DEFAULT_MACOS_DEPLOYMENT_TARGET,
    androidServiceName = ANDROID_SERVICE_NAME,
    androidActivityName = ANDROID_ACTIVITY_NAME,
    androidCredentialProviderXmlName = ANDROID_CREDENTIAL_PROVIDER_XML_NAME,
  } = props;

  return {
    bundleIdentifier,
    extensionName,
    extensionBundleIdentifier,
    appGroup,
    keychainAccessGroup: `$(AppIdentifierPrefix)${appGroup}`,
    displayName,
    iosDeploymentTarget,
    macOsDeploymentTarget,
    marketingVersion,
    buildNumber: String(buildNumber),
    androidServiceName,
    androidActivityName,
    androidCredentialProviderXmlName,
  };
}

module.exports = {
  DEFAULT_IOS_BUNDLE_IDENTIFIER,
  DEFAULT_EXTENSION_NAME,
  DEFAULT_IOS_DEPLOYMENT_TARGET,
  DEFAULT_MACOS_DEPLOYMENT_TARGET,
  ANDROID_SERVICE_NAME,
  ANDROID_ACTIVITY_NAME,
  ANDROID_CREDENTIAL_PROVIDER_XML_NAME,
  IOS_EXTENSION_SWIFT_FILES,
  resolvePasskeyProviderOptions,
};
