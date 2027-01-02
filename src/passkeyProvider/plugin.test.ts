import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import { AndroidConfig } from "@expo/config-plugins";
import plist from "@expo/plist";
import { buildCredentialProviderXml, mergeAndroidManifest, writeAndroidCredentialProviderXml } from "../../plugins/passkeyProvider/android";
import { IOS_EXTENSION_SWIFT_FILES, resolvePasskeyProviderOptions } from "../../plugins/passkeyProvider/constants";
import {
  buildExtensionEntitlements,
  buildExtensionInfoPlist,
  configureXcodeProject,
  mergeEasAppExtensions,
  mergeMainAppEntitlements,
  mergeMainAppInfoPlist,
  writeExtensionFilesToIosProject,
  type XcodeProject,
} from "../../plugins/passkeyProvider/ios";
import plugin from "../../plugins/withPasskeyProvider";

interface XcodeFile extends XcodeProject {
  parseSync(): void;
  writeSync(): string;
}
/** The `xcode` package has no types. */
const xcode: { project(path: string): XcodeFile } = require("xcode");

const MINIMAL_PBXPROJ = `// !$*UTF8*$!
{
  archiveVersion = 1;
  classes = {};
  objectVersion = 54;
  objects = {
/* Begin PBXBuildFile section */
/* End PBXBuildFile section */

/* Begin PBXContainerItemProxy section */
/* End PBXContainerItemProxy section */

/* Begin PBXCopyFilesBuildPhase section */
/* End PBXCopyFilesBuildPhase section */

/* Begin PBXFileReference section */
    13B07F8E1A680F5B00A75B9A /* Jive.app */ = {isa = PBXFileReference; explicitFileType = wrapper.application; includeInIndex = 0; path = Jive.app; sourceTree = BUILT_PRODUCTS_DIR; };
/* End PBXFileReference section */

/* Begin PBXFrameworksBuildPhase section */
/* End PBXFrameworksBuildPhase section */

/* Begin PBXGroup section */
    83CBB9F61A601CBA00E9B192 /* Products */ = {
      isa = PBXGroup;
      children = (
        13B07F8E1A680F5B00A75B9A /* Jive.app */,
      );
      name = Products;
      sourceTree = "<group>";
    };
    83CBB9F71A601CBA00E9B192 /* Frameworks */ = {
      isa = PBXGroup;
      children = ();
      name = Frameworks;
      sourceTree = "<group>";
    };
    83CBB9F51A601CBA00E9B192 = {
      isa = PBXGroup;
      children = (
        83CBB9F71A601CBA00E9B192 /* Frameworks */,
        83CBB9F61A601CBA00E9B192 /* Products */,
      );
      indentWidth = 2;
      sourceTree = "<group>";
      tabWidth = 2;
    };
/* End PBXGroup section */

/* Begin PBXNativeTarget section */
    13B07F861A680F5B00A75B9A /* Jive */ = {
      isa = PBXNativeTarget;
      buildConfigurationList = 13B07F931A680F5B00A75B9A /* Build configuration list for PBXNativeTarget "Jive" */;
      buildPhases = (
        13B07F871A680F5B00A75B9A /* Sources */,
      );
      buildRules = ();
      dependencies = ();
      name = Jive;
      productName = Jive;
      productReference = 13B07F8E1A680F5B00A75B9A /* Jive.app */;
      productType = "com.apple.product-type.application";
    };
/* End PBXNativeTarget section */

/* Begin PBXProject section */
    83CBB9F71A601CBA00E9B193 /* Project object */ = {
      isa = PBXProject;
      attributes = { LastUpgradeCheck = 1500; };
      buildConfigurationList = 83CBB9FA1A601CBA00E9B192 /* Build configuration list for PBXProject "Jive" */;
      compatibilityVersion = "Xcode 14.0";
      developmentRegion = en;
      hasScannedForEncodings = 0;
      knownRegions = (en);
      mainGroup = 83CBB9F51A601CBA00E9B192;
      productRefGroup = 83CBB9F61A601CBA00E9B192 /* Products */;
      projectDirPath = "";
      projectRoot = "";
      targets = (
        13B07F861A680F5B00A75B9A /* Jive */,
      );
    };
/* End PBXProject section */

/* Begin PBXResourcesBuildPhase section */
/* End PBXResourcesBuildPhase section */

/* Begin PBXSourcesBuildPhase section */
    13B07F871A680F5B00A75B9A /* Sources */ = {
      isa = PBXSourcesBuildPhase;
      buildActionMask = 2147483647;
      files = ();
      runOnlyForDeploymentPostprocessing = 0;
    };
/* End PBXSourcesBuildPhase section */

/* Begin PBXTargetDependency section */
/* End PBXTargetDependency section */

/* Begin XCBuildConfiguration section */
    13B07F941A680F5B00A75B9A /* Debug */ = { isa = XCBuildConfiguration; buildSettings = { PRODUCT_NAME = Jive; }; name = Debug; };
    13B07F951A680F5B00A75B9A /* Release */ = { isa = XCBuildConfiguration; buildSettings = { PRODUCT_NAME = Jive; }; name = Release; };
    83CBB9FB1A601CBA00E9B192 /* Debug */ = { isa = XCBuildConfiguration; buildSettings = {}; name = Debug; };
    83CBB9FC1A601CBA00E9B192 /* Release */ = { isa = XCBuildConfiguration; buildSettings = {}; name = Release; };
/* End XCBuildConfiguration section */

/* Begin XCConfigurationList section */
    13B07F931A680F5B00A75B9A /* Build configuration list for PBXNativeTarget "Jive" */ = {
      isa = XCConfigurationList;
      buildConfigurations = (
        13B07F941A680F5B00A75B9A /* Debug */,
        13B07F951A680F5B00A75B9A /* Release */,
      );
      defaultConfigurationIsVisible = 0;
      defaultConfigurationName = Release;
    };
    83CBB9FA1A601CBA00E9B192 /* Build configuration list for PBXProject "Jive" */ = {
      isa = XCConfigurationList;
      buildConfigurations = (
        83CBB9FB1A601CBA00E9B192 /* Debug */,
        83CBB9FC1A601CBA00E9B192 /* Release */,
      );
      defaultConfigurationIsVisible = 0;
      defaultConfigurationName = Release;
    };
/* End XCConfigurationList section */
  };
  rootObject = 83CBB9F71A601CBA00E9B193 /* Project object */;
}
`;

function createScratchDir(name: string): string {
  const dir = path.join(process.cwd(), ".e2e", "plugin-test", `${name}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

describe("Expo Config Plugin: withPasskeyProvider (iOS/macOS)", () => {
  const baseConfig = {
    name: "Jive",
    slug: "jive-sh",
    version: "0.10.0",
    ios: { bundleIdentifier: "sh.jive.app", buildNumber: "42" },
    extra: { eas: { projectId: "test-project-id" } },
  };

  test("generates Info.plist with passkey-only AutoFill capabilities and App Group metadata", () => {
    const options = resolvePasskeyProviderOptions(baseConfig);
    expect(buildExtensionInfoPlist(options)).toMatchObject({
      CFBundleDisplayName: "Jive",
      JiveAppGroupIdentifier: "group.sh.jive.app",
      JiveAppIdentifierPrefix: "$(AppIdentifierPrefix)",
      NSFaceIDUsageDescription: "Verify your identity with Face ID before creating or signing in with a passkey.",
      NSExtension: {
        NSExtensionPointIdentifier: "com.apple.authentication-services-credential-provider-ui",
        NSExtensionPrincipalClass: "$(PRODUCT_MODULE_NAME).CredentialProviderViewController",
        NSExtensionAttributes: {
          ASCredentialProviderExtensionCapabilities: { ProvidesPasskeys: true, ProvidesPasswords: false, ShowsConfigurationUI: true },
        },
      },
    });
  });

  test("works out every option from the app's own configuration", () => {
    expect(resolvePasskeyProviderOptions(baseConfig)).toEqual({
      bundleIdentifier: "sh.jive.app",
      extensionName: "JiveCredentialProvider",
      extensionBundleIdentifier: "sh.jive.app.JiveCredentialProvider",
      appGroup: "group.sh.jive.app",
      keychainAccessGroup: "$(AppIdentifierPrefix)group.sh.jive.app",
      displayName: "Jive",
      iosDeploymentTarget: "17.0",
      macOsDeploymentTarget: "14.0",
      marketingVersion: "0.10.0",
      buildNumber: "42",
      androidServiceName: "sh.jive.passkeyprovider.JiveCredentialProviderService",
      androidActivityName: "sh.jive.passkeyprovider.JivePasskeyActivity",
      androidCredentialProviderXmlName: "jive_credential_provider",
    });
    expect(resolvePasskeyProviderOptions({ name: "Other", slug: "other" })).toMatchObject({
      bundleIdentifier: "sh.jive.app",
      displayName: "Other",
      marketingVersion: "1.0.0",
      buildNumber: "1",
    });
    expect(resolvePasskeyProviderOptions(baseConfig, { bundleIdentifier: "com.example", displayName: "Example" })).toMatchObject({
      extensionBundleIdentifier: "com.example.JiveCredentialProvider",
      appGroup: "group.com.example",
      displayName: "Example",
    });
  });

  test("merges AutoFill, App Group, and Keychain Access Group entitlements idempotently", () => {
    const options = resolvePasskeyProviderOptions(baseConfig);
    const extEntitlements = buildExtensionEntitlements(options);
    expect(extEntitlements).toEqual({
      "com.apple.developer.authentication-services.autofill-credential-provider": true,
      "com.apple.security.application-groups": ["group.sh.jive.app"],
      "keychain-access-groups": ["$(AppIdentifierPrefix)group.sh.jive.app"],
    });

    const once = mergeMainAppEntitlements({ "aps-environment": "production" }, options);
    expect(once).toEqual({
      "aps-environment": "production",
      "com.apple.developer.authentication-services.autofill-credential-provider": true,
      "com.apple.security.application-groups": ["group.sh.jive.app"],
      "keychain-access-groups": ["$(AppIdentifierPrefix)$(PRODUCT_BUNDLE_IDENTIFIER)", "$(AppIdentifierPrefix)group.sh.jive.app"],
    });

    const twice = mergeMainAppEntitlements(once, options);
    expect(twice).toEqual(once);

    expect<unknown>(mergeMainAppInfoPlist({ CFBundleName: "Jive" }, options)).toEqual({
      CFBundleName: "Jive",
      JiveAppGroupIdentifier: "group.sh.jive.app",
      JiveAppIdentifierPrefix: "$(AppIdentifierPrefix)",
      NSFaceIDUsageDescription: "Verify your identity with Face ID before creating or signing in with a passkey.",
    });
  });

  test("registers the extension in extra.eas.build.experimental.ios.appExtensions idempotently", () => {
    const options = resolvePasskeyProviderOptions(baseConfig);
    const once = mergeEasAppExtensions(baseConfig, options);
    const extension = {
      targetName: "JiveCredentialProvider",
      bundleIdentifier: "sh.jive.app.JiveCredentialProvider",
      entitlements: {
        "com.apple.developer.authentication-services.autofill-credential-provider": true,
        "com.apple.security.application-groups": ["group.sh.jive.app"],
        "keychain-access-groups": ["$(AppIdentifierPrefix)group.sh.jive.app"],
      },
    };
    expect<unknown>(once).toEqual({
      ...baseConfig,
      extra: { eas: { projectId: "test-project-id", build: { experimental: { ios: { appExtensions: [extension] } } } } },
    });
    expect(mergeEasAppExtensions(once, options)).toEqual(once);
  });

  test("configures the Xcode project target with iOS 17+, macOS 14+, Mac Catalyst, and Swift sources idempotently", () => {
    const scratch = createScratchDir("xcode");
    try {
      const pbxPath = path.join(scratch, "project.pbxproj");
      fs.writeFileSync(pbxPath, MINIMAL_PBXPROJ, "utf8");
      const proj = xcode.project(pbxPath);
      proj.parseSync();

      const options = resolvePasskeyProviderOptions(baseConfig);
      configureXcodeProject(proj, options);
      configureXcodeProject(proj, options); // second run must stay idempotent

      const targets = Object.values(proj.pbxNativeTargetSection()).flatMap((target) =>
        typeof target === "string" || target.name !== '"JiveCredentialProvider"' ? [] : [target],
      );
      expect(targets).toMatchObject([{ productType: '"com.apple.product-type.app-extension"' }]);

      const configurationsOf = ({ buildConfigurationList }: { readonly buildConfigurationList: string }) =>
        Object.entries(proj.pbxXCConfigurationList())
          .filter(([uuid]) => uuid === buildConfigurationList)
          .flatMap(([, list]) => list.buildConfigurations.map(({ value }) => value));
      const configured = targets.flatMap(configurationsOf);
      const settings = Object.entries(proj.pbxXCBuildConfigurationSection())
        .filter(([uuid]) => configured.includes(uuid))
        .map(([, { buildSettings }]) => buildSettings);
      const expected = {
        PRODUCT_BUNDLE_IDENTIFIER: '"sh.jive.app.JiveCredentialProvider"',
        IPHONEOS_DEPLOYMENT_TARGET: "17.0",
        MACOSX_DEPLOYMENT_TARGET: "14.0",
        SUPPORTS_MACCATALYST: "YES",
        CODE_SIGN_ENTITLEMENTS: '"JiveCredentialProvider/JiveCredentialProvider.entitlements"',
        INFOPLIST_FILE: '"JiveCredentialProvider/JiveCredentialProvider-Info.plist"',
        APPLICATION_EXTENSION_API_ONLY: "YES",
      };
      expect(settings).toMatchObject([expected, expected]);

      const serialized = proj.writeSync();
      for (const swiftFile of IOS_EXTENSION_SWIFT_FILES) {
        expect(serialized).toContain(swiftFile);
      }
      expect(serialized).toContain("AuthenticationServices.framework");
      expect(serialized).toContain("LocalAuthentication.framework");
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });

  test("asks for no newer iOS than Expo's own module, or Expo would leave the passkey module out of the app", () => {
    for (const podspec of ["modules/passkey-provider/ios/JivePasskeyProvider.podspec", "node_modules/expo-modules-core/ExpoModulesCore.podspec"]) {
      expect(fs.readFileSync(podspec, "utf8")).toContain(":ios => '16.4'");
    }
  });

  test("writes valid Info.plist, entitlements, and all Swift extension files to ios/", () => {
    const scratch = createScratchDir("ios-files");
    try {
      const options = resolvePasskeyProviderOptions(baseConfig);
      writeExtensionFilesToIosProject(scratch, options);

      const extDir = path.join(scratch, "JiveCredentialProvider");
      for (const swiftFile of IOS_EXTENSION_SWIFT_FILES) {
        expect(fs.existsSync(path.join(extDir, swiftFile))).toBe(true);
      }

      const parse = (file: string): unknown => plist.parse(fs.readFileSync(path.join(extDir, file), "utf8"));
      expect(parse("JiveCredentialProvider-Info.plist")).toEqual(buildExtensionInfoPlist(options));
      expect(parse("JiveCredentialProvider.entitlements")).toEqual(buildExtensionEntitlements(options));
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });
});

describe("Expo Config Plugin: withPasskeyProvider (Android)", () => {
  const baseConfig = {
    name: "Jive",
    slug: "jive-sh",
    version: "0.10.0",
    android: { package: "sh.jive.app" },
  };

  test("generates Android CredentialProviderService XML metadata for TYPE_PUBLIC_KEY_CREDENTIAL", () => {
    const xml = buildCredentialProviderXml();
    expect(xml).toContain("<credential-provider");
    expect(xml).toContain('name="androidx.credentials.TYPE_PUBLIC_KEY_CREDENTIAL"');

    const scratch = createScratchDir("android-xml");
    try {
      const options = resolvePasskeyProviderOptions(baseConfig);
      const writtenPath = writeAndroidCredentialProviderXml(scratch, options);
      expect(writtenPath.endsWith(path.join("app", "src", "main", "res", "xml", "jive_credential_provider.xml"))).toBe(true);
      expect(fs.readFileSync(writtenPath, "utf8")).toBe(xml);
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });

  test("wires CredentialProviderService and continuation Activity into AndroidManifest.xml idempotently", () => {
    const options = resolvePasskeyProviderOptions(baseConfig);
    const name = "android:name" as const;
    const otherService = { $: { [name]: ".OtherService" } };
    const manifest: AndroidConfig.Manifest.AndroidManifest = {
      manifest: {
        $: { "xmlns:android": "http://schemas.android.com/apk/res/android" },
        queries: [],
        application: [{ $: { [name]: ".MainApplication" }, service: [otherService] }],
      },
    };

    const once = mergeAndroidManifest(manifest, options);
    const twice = mergeAndroidManifest(once, options);

    // As text, since the generated file keeps the order.
    expect(JSON.stringify(twice.manifest.$)).toBe(
      '{"xmlns:android":"http://schemas.android.com/apk/res/android","xmlns:tools":"http://schemas.android.com/tools"}',
    );
    const targetApi = { "tools:targetApi": "34" };
    expect<unknown>(AndroidConfig.Manifest.getMainApplicationOrThrow(twice)).toEqual({
      $: { [name]: ".MainApplication" },
      service: [
        otherService,
        {
          $: {
            [name]: "sh.jive.passkeyprovider.JiveCredentialProviderService",
            "android:enabled": "true",
            "android:exported": "true",
            "android:label": "Jive",
            "android:permission": "android.permission.BIND_CREDENTIAL_PROVIDER_SERVICE",
            ...targetApi,
          },
          "intent-filter": [{ action: [{ $: { [name]: "android.service.credentials.CredentialProviderService" } }] }],
          "meta-data": [{ $: { [name]: "android.credentials.provider", "android:resource": "@xml/jive_credential_provider" } }],
        },
      ],
      activity: [
        {
          $: {
            [name]: "sh.jive.passkeyprovider.JivePasskeyActivity",
            "android:configChanges": "keyboard|keyboardHidden|orientation|screenLayout|screenSize|smallestScreenSize|density|uiMode",
            "android:exported": "false",
            "android:excludeFromRecents": "true",
            "android:theme": "@android:style/Theme.DeviceDefault.Dialog.NoActionBar",
            ...targetApi,
          },
        },
      ],
    });
  });

  test("top-level plugin attaches EAS appExtensions and runs once cleanly", () => {
    const history = { pluginHistory: { "jive-passkey-provider": { name: "jive-passkey-provider" } } };
    const extension = { targetName: "JiveCredentialProvider" };
    const configured = { extra: { eas: { build: { experimental: { ios: { appExtensions: [extension] } } } } }, _internal: history };
    const once = plugin(baseConfig, {});
    expect(once).toMatchObject(configured);
    expect(plugin(once, {})).toMatchObject(configured);
  });
});
