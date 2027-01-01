"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { withDangerousMod, withEntitlementsPlist, withInfoPlist, withXcodeProject } = require("@expo/config-plugins");
const { default: plist } = require("@expo/plist");
const { IOS_EXTENSION_SWIFT_FILES } = require("./constants");

const FACE_ID_USAGE_DESCRIPTION = "Verify your identity with Face ID before creating or signing in with a passkey.";

/** @typedef {import("./constants").PasskeyProviderOptions} PasskeyProviderOptions */
/** @typedef {import("@expo/config-types").ExpoConfig} ExpoConfig */
/** @typedef {{ [key: string]: string | number | boolean | ReadonlyArray<string> }} PlistValues */

/** @typedef {{ name: string, buildConfigurationList: string }} NativeTarget */
/** @typedef {{ uuid: string, pbxNativeTarget: NativeTarget }} Target */
/** @typedef {{ targetName: string, bundleIdentifier: string, entitlements: PlistValues }} AppExtension */
/** @typedef {{ eas?: { projectId?: string, build?: { experimental?: { ios?: { appExtensions?: ReadonlyArray<AppExtension> } } } } }} Extra */

/**
 * The part of an Xcode project (the `xcode` package, which has no types) that adds a target. Each section also holds a
 * comment for every entry, as a string under `<uuid>_comment`.
 *
 * @typedef {object} XcodeProject
 * @property {() => Record<string, NativeTarget | string>} pbxNativeTargetSection
 * @property {() => Record<string, { buildConfigurations: ReadonlyArray<{ value: string }> }>} pbxXCConfigurationList
 * @property {() => Record<string, { buildSettings: Record<string, string> }>} pbxXCBuildConfigurationSection
 * @property {(files: ReadonlyArray<string>, name: string, path: string) => { uuid: string }} addPbxGroup
 * @property {(uuid: string, group: string) => void} addToPbxGroup
 * @property {() => { firstProject: { mainGroup: string } }} getFirstProject
 * @property {(name: string, type: string, folder: string, bundleIdentifier: string) => Target} addTarget
 * @property {(files: ReadonlyArray<string>, type: string, name: string, target: string) => void} addBuildPhase
 */

/**
 * The list with `value` in it, once.
 *
 * @param {ReadonlyArray<string>} list
 * @param {string} value
 */
const withValue = (list, value) => (list.includes(value) ? [...list] : [...list, value]);

/**
 * The list under `key`, or `fallback` when there is none.
 *
 * @param {PlistValues} values
 * @param {string} key
 * @param {ReadonlyArray<string>} fallback
 * @returns {ReadonlyArray<string>}
 */
const listAt = (values, key, fallback) => {
  const value = key in values ? values[key] : fallback;
  return Array.isArray(value) ? value : fallback;
};

/**
 * Builds the AutoFill Credential Provider Extension Info.plist dictionary.
 * Declares passkey-only capabilities (`ProvidesPasskeys = YES`, `ProvidesPasswords = NO`,
 * `ShowsConfigurationUI = YES`) and passes App Group + Team ID prefix into the bundle.
 *
 * @param {PasskeyProviderOptions} options
 */
function buildExtensionInfoPlist(options) {
  return {
    CFBundleDevelopmentRegion: "$(DEVELOPMENT_LANGUAGE)",
    CFBundleDisplayName: options.displayName,
    CFBundleExecutable: "$(EXECUTABLE_NAME)",
    CFBundleIdentifier: "$(PRODUCT_BUNDLE_IDENTIFIER)",
    CFBundleInfoDictionaryVersion: "6.0",
    CFBundleName: "$(PRODUCT_NAME)",
    CFBundlePackageType: "$(PRODUCT_BUNDLE_PACKAGE_TYPE)",
    CFBundleShortVersionString: "$(MARKETING_VERSION)",
    CFBundleVersion: "$(CURRENT_PROJECT_VERSION)",
    JiveAppGroupIdentifier: options.appGroup,
    JiveAppIdentifierPrefix: "$(AppIdentifierPrefix)",
    NSFaceIDUsageDescription: FACE_ID_USAGE_DESCRIPTION,
    NSExtension: {
      NSExtensionPointIdentifier: "com.apple.authentication-services-credential-provider-ui",
      NSExtensionPrincipalClass: "$(PRODUCT_MODULE_NAME).CredentialProviderViewController",
      NSExtensionAttributes: {
        ASCredentialProviderExtensionCapabilities: {
          ProvidesPasskeys: true,
          ProvidesPasswords: false,
          ShowsConfigurationUI: true,
        },
      },
    },
  };
}

/** @param {PasskeyProviderOptions} options */
function buildExtensionEntitlements(options) {
  return {
    "com.apple.developer.authentication-services.autofill-credential-provider": true,
    "com.apple.security.application-groups": [options.appGroup],
    "keychain-access-groups": [options.keychainAccessGroup],
  };
}

/**
 * @param {PlistValues} existing
 * @param {PasskeyProviderOptions} options
 */
function mergeMainAppEntitlements(existing, options) {
  const next = { ...existing };
  next["com.apple.developer.authentication-services.autofill-credential-provider"] = true;
  next["com.apple.security.application-groups"] = withValue(listAt(existing, "com.apple.security.application-groups", []), options.appGroup);
  // Keep the app's own bundle-identifier keychain group first so expo-secure-store keeps its default group.
  const keychainGroups = listAt(existing, "keychain-access-groups", ["$(AppIdentifierPrefix)$(PRODUCT_BUNDLE_IDENTIFIER)"]);
  next["keychain-access-groups"] = withValue(keychainGroups, options.keychainAccessGroup);
  return next;
}

/**
 * @param {PlistValues} existing
 * @param {PasskeyProviderOptions} options
 */
function mergeMainAppInfoPlist(existing, options) {
  return {
    ...existing,
    JiveAppGroupIdentifier: options.appGroup,
    JiveAppIdentifierPrefix: "$(AppIdentifierPrefix)",
    NSFaceIDUsageDescription: "NSFaceIDUsageDescription" in existing ? existing["NSFaceIDUsageDescription"] : FACE_ID_USAGE_DESCRIPTION,
  };
}

/**
 * Registers the extension target and its entitlements under `extra.eas.build.experimental.ios.appExtensions`
 * so EAS Build automatically provisions a matching Bundle ID and Provisioning Profile with the App Group.
 *
 * @template {{ extra?: Extra }} Config
 * @param {Config} config
 * @param {PasskeyProviderOptions} options
 */
function mergeEasAppExtensions(config, options) {
  /** @type {Extra} */
  const extra = { ...config.extra };
  const { eas = {} } = extra;
  const { build = {} } = eas;
  const { experimental = {} } = build;
  const { ios = {} } = experimental;
  const { appExtensions = [] } = ios;

  const extension = {
    targetName: options.extensionName,
    bundleIdentifier: options.extensionBundleIdentifier,
    entitlements: buildExtensionEntitlements(options),
  };
  /** @param {AppExtension} other */
  const isThisOne = (other) => other.targetName === options.extensionName;
  const existingExtensions = appExtensions.some(isThisOne)
    ? appExtensions.map((other) => (isThisOne(other) ? extension : other))
    : [...appExtensions, extension];

  return {
    ...config,
    extra: {
      ...extra,
      eas: {
        ...eas,
        build: {
          ...build,
          experimental: {
            ...experimental,
            ios: {
              ...ios,
              appExtensions: existingExtensions,
            },
          },
        },
      },
    },
  };
}

/**
 * The project's targets of that name: the one this plugin added before, or none.
 *
 * @param {XcodeProject} xcodeProject
 * @param {string} targetName
 * @returns {Array<Target>}
 */
function findNativeTargets(xcodeProject, targetName) {
  return Object.entries(xcodeProject.pbxNativeTargetSection()).flatMap(([uuid, target]) => {
    if (typeof target === "string") return [];
    return target.name.replace(/^"|"$/g, "") === targetName ? [{ uuid, pbxNativeTarget: target }] : [];
  });
}

/**
 * The entry of a section with this id.
 * @template Entry
 * @param {Record<string, Entry>} section
 * @param {string} id
 */
function entryOf(section, id) {
  for (const [key, entry] of Object.entries(section)) if (key === id) return entry;
  throw new Error(`The Xcode project has no entry ${id}`);
}

/**
 * @param {XcodeProject} xcodeProject
 * @param {Target} target
 * @param {PasskeyProviderOptions} options
 */
function configureExtensionBuildSettings(xcodeProject, target, options) {
  const buildConfigs = xcodeProject.pbxXCBuildConfigurationSection();
  const listId = target.pbxNativeTarget.buildConfigurationList;
  const { buildConfigurations } = entryOf(xcodeProject.pbxXCConfigurationList(), listId);

  const infoPlistPath = `"${options.extensionName}/${options.extensionName}-Info.plist"`;
  const entitlementsPath = `"${options.extensionName}/${options.extensionName}.entitlements"`;

  for (const reference of buildConfigurations) {
    Object.assign(entryOf(buildConfigs, reference.value).buildSettings, {
      APPLICATION_EXTENSION_API_ONLY: "YES",
      CODE_SIGN_ENTITLEMENTS: entitlementsPath,
      CURRENT_PROJECT_VERSION: `"${options.buildNumber}"`,
      GENERATE_INFOPLIST_FILE: "NO",
      INFOPLIST_FILE: infoPlistPath,
      IPHONEOS_DEPLOYMENT_TARGET: options.iosDeploymentTarget,
      MACOSX_DEPLOYMENT_TARGET: options.macOsDeploymentTarget,
      MARKETING_VERSION: `"${options.marketingVersion}"`,
      PRODUCT_BUNDLE_IDENTIFIER: `"${options.extensionBundleIdentifier}"`,
      PRODUCT_NAME: `"${options.extensionName}"`,
      SKIP_INSTALL: "YES",
      SUPPORTS_MACCATALYST: "YES",
      SWIFT_VERSION: "5.0",
      TARGETED_DEVICE_FAMILY: '"1,2"',
    });
  }
}

/**
 * Adds the `JiveCredentialProvider` AutoFill Credential Provider Extension target, source files,
 * frameworks, and iOS 17+ / macOS 14+ / Mac Catalyst build settings to the generated Xcode project.
 *
 * @template {XcodeProject} Project
 * @param {Project} xcodeProject
 * @param {PasskeyProviderOptions} options
 */
function configureXcodeProject(xcodeProject, options, sourceFiles = IOS_EXTENSION_SWIFT_FILES) {
  const existing = findNativeTargets(xcodeProject, options.extensionName);
  if (existing.length > 0) {
    for (const target of existing) configureExtensionBuildSettings(xcodeProject, target, options);
    return xcodeProject;
  }

  const infoPlistFilename = `${options.extensionName}-Info.plist`;
  const entitlementsFilename = `${options.extensionName}.entitlements`;
  const groupFiles = [...sourceFiles, infoPlistFilename, entitlementsFilename];

  const extGroup = xcodeProject.addPbxGroup(groupFiles, options.extensionName, options.extensionName);
  const mainGroupKey = xcodeProject.getFirstProject().firstProject.mainGroup;
  xcodeProject.addToPbxGroup(extGroup.uuid, mainGroupKey);

  const target = xcodeProject.addTarget(options.extensionName, "app_extension", options.extensionName, options.extensionBundleIdentifier);

  const sourcePaths = sourceFiles.map((file) => `${options.extensionName}/${file}`);
  xcodeProject.addBuildPhase(sourcePaths, "PBXSourcesBuildPhase", "Sources", target.uuid);
  xcodeProject.addBuildPhase([], "PBXResourcesBuildPhase", "Resources", target.uuid);
  xcodeProject.addBuildPhase(["AuthenticationServices.framework", "LocalAuthentication.framework"], "PBXFrameworksBuildPhase", "Frameworks", target.uuid);

  configureExtensionBuildSettings(xcodeProject, target, options);
  return xcodeProject;
}

/**
 * @param {string} iosProjectRoot
 * @param {PasskeyProviderOptions} options
 */
function writeExtensionFilesToIosProject(iosProjectRoot, options, sourceDir = path.join(__dirname, "ios")) {
  const targetDir = path.join(iosProjectRoot, options.extensionName);
  fs.mkdirSync(targetDir, { recursive: true });

  for (const file of IOS_EXTENSION_SWIFT_FILES) {
    fs.copyFileSync(path.join(sourceDir, file), path.join(targetDir, file));
  }

  const infoPlistContent = plist.build(buildExtensionInfoPlist(options));
  fs.writeFileSync(path.join(targetDir, `${options.extensionName}-Info.plist`), `${infoPlistContent}\n`, "utf8");

  const entitlementsContent = plist.build(buildExtensionEntitlements(options));
  fs.writeFileSync(path.join(targetDir, `${options.extensionName}.entitlements`), `${entitlementsContent}\n`, "utf8");
}

/**
 * @param {ExpoConfig} config
 * @param {PasskeyProviderOptions} options
 */
function withIosPasskeyProvider(config, options) {
  config = mergeEasAppExtensions(config, options);

  config = withEntitlementsPlist(config, (modConfig) => {
    modConfig.modResults = mergeMainAppEntitlements(modConfig.modResults, options);
    return modConfig;
  });

  config = withInfoPlist(config, (modConfig) => {
    modConfig.modResults = mergeMainAppInfoPlist(modConfig.modResults, options);
    return modConfig;
  });

  config = withDangerousMod(config, [
    "ios",
    async (modConfig) => {
      writeExtensionFilesToIosProject(modConfig.modRequest.platformProjectRoot, options);
      return modConfig;
    },
  ]);

  config = withXcodeProject(config, (modConfig) => {
    configureXcodeProject(modConfig.modResults, options);
    return modConfig;
  });

  return config;
}

module.exports = {
  buildExtensionInfoPlist,
  buildExtensionEntitlements,
  mergeMainAppEntitlements,
  mergeMainAppInfoPlist,
  mergeEasAppExtensions,
  configureXcodeProject,
  writeExtensionFilesToIosProject,
  withIosPasskeyProvider,
};
