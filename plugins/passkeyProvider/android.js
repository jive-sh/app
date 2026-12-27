"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require("@expo/config-plugins");

/** @typedef {import("./constants").PasskeyProviderOptions} PasskeyProviderOptions */
/** @typedef {import("@expo/config-types").ExpoConfig} ExpoConfig */

const TOOLS_NAMESPACE = "http://schemas.android.com/tools";

/**
 * Generates the Android 14+ `<credential-provider>` XML metadata declaring support for
 * `androidx.credentials.TYPE_PUBLIC_KEY_CREDENTIAL` (passkeys).
 */
function buildCredentialProviderXml() {
  return [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<credential-provider xmlns:android="http://schemas.android.com/apk/res/android">',
    "    <capabilities>",
    '        <capability name="androidx.credentials.TYPE_PUBLIC_KEY_CREDENTIAL" />',
    "    </capabilities>",
    "</credential-provider>",
    "",
  ].join("\n");
}

/**
 * The entries with `entry` in place of the one of its name, or at their end when there is none. A manifest without any
 * entry of its kind has no list of them.
 *
 * @template {{ $: { "android:name": string } }} Entry
 * @param {ReadonlyArray<Entry>} entries
 * @param {Entry} entry
 * @returns {Array<Entry>}
 */
function withEntry(entries = [], entry) {
  /** @param {Entry} other */
  const isNamed = (other) => other.$["android:name"] === entry.$["android:name"];
  return entries.some(isNamed) ? entries.map((other) => (isNamed(other) ? entry : other)) : [...entries, entry];
}

/**
 * Idempotently wires `JiveCredentialProviderService` and `JivePasskeyActivity` into `AndroidManifest.xml`
 * with `BIND_CREDENTIAL_PROVIDER_SERVICE`, `android.service.credentials.CredentialProviderService` intent filter,
 * and `android.credentials.provider` XML metadata.
 *
 * @param {import("@expo/config-plugins").AndroidManifest} androidManifest
 * @param {PasskeyProviderOptions} options
 */
function mergeAndroidManifest(androidManifest, options) {
  const { manifest } = androidManifest;
  manifest.$ = "xmlns:tools" in manifest.$ ? { ...manifest.$ } : { ...manifest.$, "xmlns:tools": TOOLS_NAMESPACE };

  const mainApplication = AndroidConfig.Manifest.getMainApplicationOrThrow(androidManifest);
  mainApplication.service = withEntry(mainApplication.service, {
    $: {
      "android:name": options.androidServiceName,
      "android:enabled": "true",
      "android:exported": "true",
      "android:label": options.displayName,
      "android:permission": "android.permission.BIND_CREDENTIAL_PROVIDER_SERVICE",
      "tools:targetApi": "34",
    },
    "intent-filter": [
      {
        action: [
          {
            $: {
              "android:name": "android.service.credentials.CredentialProviderService",
            },
          },
        ],
      },
    ],
    "meta-data": [
      {
        $: {
          "android:name": "android.credentials.provider",
          "android:resource": `@xml/${options.androidCredentialProviderXmlName}`,
        },
      },
    ],
  });
  mainApplication.activity = withEntry(mainApplication.activity, {
    $: {
      "android:name": options.androidActivityName,
      // It holds one request and one open prompt, so turning or folding the phone must not start it over.
      "android:configChanges": "keyboard|keyboardHidden|orientation|screenLayout|screenSize|smallestScreenSize|density|uiMode",
      "android:exported": "false",
      "android:excludeFromRecents": "true",
      "android:theme": "@android:style/Theme.DeviceDefault.Dialog.NoActionBar",
      "tools:targetApi": "34",
    },
  });
  return androidManifest;
}

/**
 * @param {string} androidProjectRoot
 * @param {PasskeyProviderOptions} options
 */
function writeAndroidCredentialProviderXml(androidProjectRoot, options) {
  const xmlDir = path.join(androidProjectRoot, "app", "src", "main", "res", "xml");
  fs.mkdirSync(xmlDir, { recursive: true });
  const filePath = path.join(xmlDir, `${options.androidCredentialProviderXmlName}.xml`);
  fs.writeFileSync(filePath, buildCredentialProviderXml(), "utf8");
  return filePath;
}

/**
 * @param {ExpoConfig} config
 * @param {PasskeyProviderOptions} options
 */
function withAndroidPasskeyProvider(config, options) {
  config = withAndroidManifest(config, (modConfig) => {
    modConfig.modResults = mergeAndroidManifest(modConfig.modResults, options);
    return modConfig;
  });

  config = withDangerousMod(config, [
    "android",
    async (modConfig) => {
      writeAndroidCredentialProviderXml(modConfig.modRequest.platformProjectRoot, options);
      return modConfig;
    },
  ]);

  return config;
}

module.exports = {
  buildCredentialProviderXml,
  mergeAndroidManifest,
  writeAndroidCredentialProviderXml,
  withAndroidPasskeyProvider,
};
