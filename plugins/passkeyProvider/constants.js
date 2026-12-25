"use strict";

const DEFAULT_IOS_BUNDLE_IDENTIFIER = "sh.jive.app";
const DEFAULT_EXTENSION_NAME = "JiveCredentialProvider";
const DEFAULT_IOS_DEPLOYMENT_TARGET = "17.0";
const DEFAULT_MACOS_DEPLOYMENT_TARGET = "14.0";

const ANDROID_SERVICE_NAME = "sh.jive.passkeyprovider.JiveCredentialProviderService";
const ANDROID_ACTIVITY_NAME = "sh.jive.passkeyprovider.JivePasskeyActivity";
const ANDROID_CREDENTIAL_PROVIDER_XML_NAME = "jive_credential_provider";

const IOS_EXTENSION_SWIFT_FILES = [
  "JiveSharedStore.swift",
  "JiveWebAuthn.swift",
  "JiveConvexClient.swift",
  "CredentialProviderViewController.swift",
];

function resolvePasskeyProviderOptions(config, props = {}) {
  const bundleIdentifier = props.bundleIdentifier || config?.ios?.bundleIdentifier || DEFAULT_IOS_BUNDLE_IDENTIFIER;
  const extensionName = props.extensionName || DEFAULT_EXTENSION_NAME;
  const extensionBundleIdentifier = props.extensionBundleIdentifier || `${bundleIdentifier}.${extensionName}`;
  const appGroup = props.appGroup || `group.${bundleIdentifier}`;
  const displayName = props.displayName || config?.name || "Jive";
  const marketingVersion = config?.version || "1.0.0";
  const buildNumber = String(config?.ios?.buildNumber || "1");

  return {
    bundleIdentifier,
    extensionName,
    extensionBundleIdentifier,
    appGroup,
    keychainAccessGroup: `$(AppIdentifierPrefix)${appGroup}`,
    displayName,
    iosDeploymentTarget: props.iosDeploymentTarget || DEFAULT_IOS_DEPLOYMENT_TARGET,
    macOsDeploymentTarget: props.macOsDeploymentTarget || DEFAULT_MACOS_DEPLOYMENT_TARGET,
    marketingVersion,
    buildNumber,
    androidServiceName: props.androidServiceName || ANDROID_SERVICE_NAME,
    androidActivityName: props.androidActivityName || ANDROID_ACTIVITY_NAME,
    androidCredentialProviderXmlName: props.androidCredentialProviderXmlName || ANDROID_CREDENTIAL_PROVIDER_XML_NAME,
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
