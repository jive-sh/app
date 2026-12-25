"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { AndroidConfig, withAndroidManifest, withDangerousMod } = require("@expo/config-plugins");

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
 * Idempotently wires `JiveCredentialProviderService` and `JivePasskeyActivity` into `AndroidManifest.xml`
 * with `BIND_CREDENTIAL_PROVIDER_SERVICE`, `android.service.credentials.CredentialProviderService` intent filter,
 * and `android.credentials.provider` XML metadata.
 */
function mergeAndroidManifest(androidManifest, options) {
  const manifest = androidManifest.manifest || {};
  manifest.$ = {
    ...(manifest.$ || {}),
    "xmlns:tools": manifest.$?.["xmlns:tools"] || "http://schemas.android.com/tools",
  };
  androidManifest.manifest = manifest;

  const mainApplication = AndroidConfig.Manifest.getMainApplicationOrThrow(androidManifest);

  const services = Array.isArray(mainApplication.service) ? [...mainApplication.service] : [];
  const serviceEntry = {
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
  };

  const existingServiceIdx = services.findIndex(
    (entry) => entry?.$?.["android:name"] === options.androidServiceName,
  );
  if (existingServiceIdx >= 0) {
    services[existingServiceIdx] = serviceEntry;
  } else {
    services.push(serviceEntry);
  }
  mainApplication.service = services;

  const activities = Array.isArray(mainApplication.activity) ? [...mainApplication.activity] : [];
  const activityEntry = {
    $: {
      "android:name": options.androidActivityName,
      "android:exported": "false",
      "android:excludeFromRecents": "true",
      "android:theme": "@android:style/Theme.DeviceDefault.Dialog.NoActionBar",
      "tools:targetApi": "34",
    },
  };

  const existingActivityIdx = activities.findIndex(
    (entry) => entry?.$?.["android:name"] === options.androidActivityName,
  );
  if (existingActivityIdx >= 0) {
    activities[existingActivityIdx] = activityEntry;
  } else {
    activities.push(activityEntry);
  }
  mainApplication.activity = activities;

  return androidManifest;
}

function writeAndroidCredentialProviderXml(androidProjectRoot, options) {
  const xmlDir = path.join(androidProjectRoot, "app", "src", "main", "res", "xml");
  fs.mkdirSync(xmlDir, { recursive: true });
  const filePath = path.join(xmlDir, `${options.androidCredentialProviderXmlName}.xml`);
  fs.writeFileSync(filePath, buildCredentialProviderXml(), "utf8");
  return filePath;
}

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
