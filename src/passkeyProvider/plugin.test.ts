import fs from "node:fs";
import path from "node:path";
import { describe, expect, test } from "bun:test";
import plist from "@expo/plist";

// eslint-disable-next-line @typescript-eslint/no-require-imports
const xcode = require("xcode");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const plugin = require("../../plugins/withPasskeyProvider");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const {
  IOS_EXTENSION_SWIFT_FILES,
  resolvePasskeyProviderOptions,
} = require("../../plugins/passkeyProvider/constants");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const {
  buildExtensionEntitlements,
  buildExtensionInfoPlist,
  configureXcodeProject,
  mergeEasAppExtensions,
  mergeMainAppEntitlements,
  mergeMainAppInfoPlist,
  writeExtensionFilesToIosProject,
} = require("../../plugins/passkeyProvider/ios");
// eslint-disable-next-line @typescript-eslint/no-require-imports
const {
  buildCredentialProviderXml,
  mergeAndroidManifest,
  writeAndroidCredentialProviderXml,
} = require("../../plugins/passkeyProvider/android");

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
    const infoPlist = buildExtensionInfoPlist(options);

    expect(infoPlist.JiveAppGroupIdentifier).toBe("group.sh.jive.app");
    expect(infoPlist.JiveAppIdentifierPrefix).toBe("$(AppIdentifierPrefix)");
    expect(infoPlist.NSExtension.NSExtensionPointIdentifier).toBe(
      "com.apple.authentication-services-credential-provider-ui",
    );
    expect(infoPlist.NSExtension.NSExtensionPrincipalClass).toBe(
      "$(PRODUCT_MODULE_NAME).CredentialProviderViewController",
    );
    expect(infoPlist.NSExtension.NSExtensionAttributes.ASCredentialProviderExtensionCapabilities).toEqual({
      ProvidesPasskeys: true,
      ProvidesPasswords: false,
      ShowsConfigurationUI: true,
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
    expect(once["aps-environment"]).toBe("production");
    expect(once["com.apple.developer.authentication-services.autofill-credential-provider"]).toBe(true);
    expect(once["com.apple.security.application-groups"]).toEqual(["group.sh.jive.app"]);
    expect(once["keychain-access-groups"]).toEqual([
      "$(AppIdentifierPrefix)$(PRODUCT_BUNDLE_IDENTIFIER)",
      "$(AppIdentifierPrefix)group.sh.jive.app",
    ]);

    const twice = mergeMainAppEntitlements(once, options);
    expect(twice).toEqual(once);

    const mainPlist = mergeMainAppInfoPlist({ CFBundleName: "Jive" }, options);
    expect(mainPlist.JiveAppGroupIdentifier).toBe("group.sh.jive.app");
    expect(mainPlist.JiveAppIdentifierPrefix).toBe("$(AppIdentifierPrefix)");
  });

  test("registers the extension in extra.eas.build.experimental.ios.appExtensions idempotently", () => {
    const options = resolvePasskeyProviderOptions(baseConfig);
    const once = mergeEasAppExtensions(baseConfig, options);
    const twice = mergeEasAppExtensions(once, options);

    const extensions = twice.extra.eas.build.experimental.ios.appExtensions;
    expect(extensions).toHaveLength(1);
    expect(extensions[0]).toEqual({
      targetName: "JiveCredentialProvider",
      bundleIdentifier: "sh.jive.app.JiveCredentialProvider",
      entitlements: {
        "com.apple.developer.authentication-services.autofill-credential-provider": true,
        "com.apple.security.application-groups": ["group.sh.jive.app"],
        "keychain-access-groups": ["$(AppIdentifierPrefix)group.sh.jive.app"],
      },
    });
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

      const nativeTargets = proj.pbxNativeTargetSection();
      const matchingTargets = Object.entries(nativeTargets).filter(
        ([key, val]) =>
          !key.endsWith("_comment")
          && typeof val === "object"
          && val !== null
          && String((val as { name?: string }).name || "").replace(/^"|"$/g, "") === "JiveCredentialProvider",
      );
      expect(matchingTargets).toHaveLength(1);

      const target = matchingTargets[0]![1] as {
        productType: string;
        buildConfigurationList: string;
        buildPhases: Array<{ comment: string }>;
      };
      expect(target.productType).toBe('"com.apple.product-type.app-extension"');

      const configList = proj.pbxXCConfigurationList()[target.buildConfigurationList];
      const buildConfigs = proj.pbxXCBuildConfigurationSection();
      for (const ref of configList.buildConfigurations) {
        const settings = buildConfigs[ref.value].buildSettings;
        expect(settings.PRODUCT_BUNDLE_IDENTIFIER).toBe('"sh.jive.app.JiveCredentialProvider"');
        expect(settings.IPHONEOS_DEPLOYMENT_TARGET).toBe("17.0");
        expect(settings.MACOSX_DEPLOYMENT_TARGET).toBe("14.0");
        expect(settings.SUPPORTS_MACCATALYST).toBe("YES");
        expect(settings.CODE_SIGN_ENTITLEMENTS).toBe('"JiveCredentialProvider/JiveCredentialProvider.entitlements"');
        expect(settings.INFOPLIST_FILE).toBe('"JiveCredentialProvider/JiveCredentialProvider-Info.plist"');
        expect(settings.APPLICATION_EXTENSION_API_ONLY).toBe("YES");
      }

      const serialized = proj.writeSync();
      for (const swiftFile of IOS_EXTENSION_SWIFT_FILES) {
        expect(serialized).toContain(swiftFile);
      }
      expect(serialized).toContain("AuthenticationServices.framework");
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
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

      const parsedPlist = plist.parse(fs.readFileSync(path.join(extDir, "JiveCredentialProvider-Info.plist"), "utf8")) as Record<string, any>;
      expect(parsedPlist.NSExtension.NSExtensionAttributes.ASCredentialProviderExtensionCapabilities.ProvidesPasskeys).toBe(true);
      expect(parsedPlist.NSExtension.NSExtensionAttributes.ASCredentialProviderExtensionCapabilities.ProvidesPasswords).toBe(false);

      const parsedEntitlements = plist.parse(fs.readFileSync(path.join(extDir, "JiveCredentialProvider.entitlements"), "utf8")) as Record<string, any>;
      expect(parsedEntitlements["com.apple.developer.authentication-services.autofill-credential-provider"]).toBe(true);
      expect(parsedEntitlements["com.apple.security.application-groups"]).toEqual(["group.sh.jive.app"]);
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
    const manifest = {
      manifest: {
        $: { "xmlns:android": "http://schemas.android.com/apk/res/android" },
        application: [{ $: { "android:name": ".MainApplication" } }],
      },
    };

    const once = mergeAndroidManifest(manifest, options);
    const twice = mergeAndroidManifest(once, options);

    expect(twice.manifest.$["xmlns:tools"]).toBe("http://schemas.android.com/tools");
    const app = twice.manifest.application[0];
    expect(app.service).toHaveLength(1);
    expect(app.service[0].$["android:name"]).toBe("sh.jive.passkeyprovider.JiveCredentialProviderService");
    expect(app.service[0].$["android:permission"]).toBe("android.permission.BIND_CREDENTIAL_PROVIDER_SERVICE");
    expect(app.service[0].$["tools:targetApi"]).toBe("34");
    expect(app.service[0]["intent-filter"][0].action[0].$["android:name"]).toBe(
      "android.service.credentials.CredentialProviderService",
    );
    expect(app.service[0]["meta-data"][0].$).toEqual({
      "android:name": "android.credentials.provider",
      "android:resource": "@xml/jive_credential_provider",
    });

    expect(app.activity).toHaveLength(1);
    expect(app.activity[0].$["android:name"]).toBe("sh.jive.passkeyprovider.JivePasskeyActivity");
    expect(app.activity[0].$["android:exported"]).toBe("false");
  });

  test("top-level plugin attaches EAS appExtensions and runs once cleanly", () => {
    const result = plugin(baseConfig);
    expect(result.extra.eas.build.experimental.ios.appExtensions).toHaveLength(1);
    expect(result._internal?.pluginHistory?.["jive-passkey-provider"]).toBeDefined();
  });
});
