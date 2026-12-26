"use strict";

const fs = require("node:fs");
const path = require("node:path");
const {
  withDangerousMod,
  withEntitlementsPlist,
  withInfoPlist,
  withXcodeProject,
} = require("@expo/config-plugins");
const plistModule = require("@expo/plist");
const plist = plistModule.default || plistModule;
const { IOS_EXTENSION_SWIFT_FILES } = require("./constants");

function uniquePush(list, value) {
  const arr = Array.isArray(list) ? [...list] : [];
  if (!arr.includes(value)) arr.push(value);
  return arr;
}

/**
 * Builds the AutoFill Credential Provider Extension Info.plist dictionary.
 * Declares passkey-only capabilities (`ProvidesPasskeys = YES`, `ProvidesPasswords = NO`,
 * `ShowsConfigurationUI = YES`) and passes App Group + Team ID prefix into the bundle.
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

function buildExtensionEntitlements(options) {
  return {
    "com.apple.developer.authentication-services.autofill-credential-provider": true,
    "com.apple.security.application-groups": [options.appGroup],
    "keychain-access-groups": [options.keychainAccessGroup],
  };
}

function mergeMainAppEntitlements(existing, options) {
  const next = { ...(existing || {}) };
  next["com.apple.developer.authentication-services.autofill-credential-provider"] = true;
  next["com.apple.security.application-groups"] = uniquePush(
    next["com.apple.security.application-groups"],
    options.appGroup,
  );
  // Keep the app's own bundle-identifier keychain group first so expo-secure-store keeps its default group.
  const existingKeychainGroups = Array.isArray(next["keychain-access-groups"])
    ? [...next["keychain-access-groups"]]
    : ["$(AppIdentifierPrefix)$(PRODUCT_BUNDLE_IDENTIFIER)"];
  next["keychain-access-groups"] = uniquePush(existingKeychainGroups, options.keychainAccessGroup);
  return next;
}

function mergeMainAppInfoPlist(existing, options) {
  return {
    ...(existing || {}),
    JiveAppGroupIdentifier: options.appGroup,
    JiveAppIdentifierPrefix: "$(AppIdentifierPrefix)",
  };
}

/**
 * Registers the extension target and its entitlements under `extra.eas.build.experimental.ios.appExtensions`
 * so EAS Build automatically provisions a matching Bundle ID and Provisioning Profile with the App Group.
 */
function mergeEasAppExtensions(config, options) {
  const extra = { ...(config.extra || {}) };
  const eas = { ...(extra.eas || {}) };
  const build = { ...(eas.build || {}) };
  const experimental = { ...(build.experimental || {}) };
  const ios = { ...(experimental.ios || {}) };
  const existingExtensions = Array.isArray(ios.appExtensions) ? [...ios.appExtensions] : [];

  const extensionSpec = {
    targetName: options.extensionName,
    bundleIdentifier: options.extensionBundleIdentifier,
    entitlements: buildExtensionEntitlements(options),
  };

  const existingIndex = existingExtensions.findIndex((ext) => ext?.targetName === options.extensionName);
  if (existingIndex >= 0) {
    existingExtensions[existingIndex] = extensionSpec;
  } else {
    existingExtensions.push(extensionSpec);
  }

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

function findExistingNativeTarget(xcodeProject, targetName) {
  const nativeTargets = xcodeProject.pbxNativeTargetSection() || {};
  for (const [uuid, target] of Object.entries(nativeTargets)) {
    if (uuid.endsWith("_comment") || !target || typeof target !== "object") continue;
    const rawName = String(target.name || "").replace(/^"|"$/g, "");
    if (rawName === targetName) {
      return { uuid, pbxNativeTarget: target };
    }
  }
  return null;
}

function configureExtensionBuildSettings(xcodeProject, target, options) {
  const configLists = xcodeProject.pbxXCConfigurationList() || {};
  const buildConfigs = xcodeProject.pbxXCBuildConfigurationSection() || {};
  const listEntry = configLists[target.pbxNativeTarget.buildConfigurationList];
  if (!listEntry || !Array.isArray(listEntry.buildConfigurations)) return;

  const infoPlistPath = `"${options.extensionName}/${options.extensionName}-Info.plist"`;
  const entitlementsPath = `"${options.extensionName}/${options.extensionName}.entitlements"`;

  for (const ref of listEntry.buildConfigurations) {
    const cfg = buildConfigs[ref.value];
    if (!cfg || !cfg.buildSettings) continue;
    Object.assign(cfg.buildSettings, {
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
 */
function configureXcodeProject(xcodeProject, options, sourceFiles = IOS_EXTENSION_SWIFT_FILES) {
  const existing = findExistingNativeTarget(xcodeProject, options.extensionName);
  if (existing) {
    configureExtensionBuildSettings(xcodeProject, existing, options);
    return xcodeProject;
  }

  const infoPlistFilename = `${options.extensionName}-Info.plist`;
  const entitlementsFilename = `${options.extensionName}.entitlements`;
  const groupFiles = [...sourceFiles, infoPlistFilename, entitlementsFilename];

  const extGroup = xcodeProject.addPbxGroup(groupFiles, options.extensionName, options.extensionName);
  const mainGroupKey = xcodeProject.getFirstProject().firstProject.mainGroup;
  xcodeProject.addToPbxGroup(extGroup.uuid, mainGroupKey);

  const target = xcodeProject.addTarget(
    options.extensionName,
    "app_extension",
    options.extensionName,
    options.extensionBundleIdentifier,
  );

  const sourcePaths = sourceFiles.map((file) => `${options.extensionName}/${file}`);
  xcodeProject.addBuildPhase(sourcePaths, "PBXSourcesBuildPhase", "Sources", target.uuid);
  xcodeProject.addBuildPhase([], "PBXResourcesBuildPhase", "Resources", target.uuid);
  xcodeProject.addBuildPhase(
    ["AuthenticationServices.framework"],
    "PBXFrameworksBuildPhase",
    "Frameworks",
    target.uuid,
  );

  configureExtensionBuildSettings(xcodeProject, target, options);
  return xcodeProject;
}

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
