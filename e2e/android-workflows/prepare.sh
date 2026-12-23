#!/usr/bin/env bash
set -euo pipefail

mkdir -p .e2e/android-workflows/registered .e2e/android-workflows/evidence .e2e-home .e2e/runner-temp
export HOME="$PWD/.e2e-home" TMPDIR="$PWD/.e2e/runner-temp"

# Read a published workflow definition with the same platform version the app renders.
platform=$(bun -e 'process.stdout.write(require("./package.json").dependencies["@jive-sh/workflow-platform"])')
(
  cd .e2e/android-workflows/registered
  printf '{"private":true,"type":"module"}\n' > package.json
  bun add --exact jive-agentic-workflow-comment-answering@0.4.0 "@jive-sh/workflow-platform@$platform" effect@4.1.7
  bun -e 'import { commentAnswering } from "jive-agentic-workflow-comment-answering/workflows"; await Bun.write("../comment-answering.json", JSON.stringify(commentAnswering.graph));'
)
sha256sum .e2e/android-workflows/comment-answering.json

# This checkout is disposable. Route only the test build to the fixture and enable WebView inspection.
sed -i 's|https://u.expo.dev/e882dece-57c7-4915-aade-baafb77f0a0c|http://127.0.0.1:8765/updates|' app.json
sed -i 's|https://jive.sh/install-links.json|http://127.0.0.1:8765/install-links.json|' src/appBuildUpdate/newerBuild.ts
sed -i '/^import .*@jive-sh\/server-client/ s/, convexUrl//' src/server.ts
sed -i '/^import .*@jive-sh\/server-client/ a\const convexUrl = "http://127.0.0.1:8765";' src/server.ts
sed -i 's|^import { convexUrl } from "@jive-sh/server-client";|const convexUrl = "http://127.0.0.1:8765";|' src/liveQueries.ts
sed -i 's|^import { convexSiteUrl } from "@jive-sh/server-client";|const convexSiteUrl = "http://127.0.0.1:8765";|' src/deviceCheckIn/checkIns.ts
sed -i '/readStoredToken: async () =>/c\  readStoredToken: async () => "android-workflows-fixture",' src/device/index.ts
sed -i '/dom={{/ s/dom={{/dom={{ webviewDebuggingEnabled: true,/' src/workflowDiagram/index.tsx
grep -Fq 'webviewDebuggingEnabled: true' src/workflowDiagram/index.tsx

bunx expo prebuild --platform android --no-install --clean
sed -i 's/<application /<application android:usesCleartextTraffic="true" /' android/app/src/main/AndroidManifest.xml
grep -Fq 'android:usesCleartextTraffic="true"' android/app/src/main/AndroidManifest.xml
(
  cd android
  build_apk() { ./gradlew assembleRelease -PreactNativeArchitectures=x86_64 --no-daemon "$@"; }
  log=../.e2e/android-workflows/evidence/gradle.log
  if ! build_apk 2>&1 | tee "$log"; then
    # The CI runner can fail to resolve this published plugin before Gradle compiles any code.
    if ! grep -Fq "could not resolve plugin artifact 'org.gradle.toolchains.foojay-resolver-convention:" "$log"; then exit 1; fi
    build_apk --refresh-dependencies --info
  fi
)
bunx expo export --platform android --output-dir .e2e/android-workflows/update
