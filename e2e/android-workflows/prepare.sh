#!/usr/bin/env bash
set -euo pipefail

mkdir -p .e2e/android-workflows/registered .e2e/android-workflows/evidence .e2e-home .e2e/runner-temp
export HOME="$PWD/.e2e-home" TMPDIR="$PWD/.e2e/runner-temp"

# Extract the registered graph with the workflow's own compatible platform. The app renders it with its pinned version.
(
  cd .e2e/android-workflows/registered
  printf '{"private":true,"type":"module"}\n' > package.json
  bun add --exact jive-agentic-workflow-comment-answering@0.4.0 @jive-sh/workflow-platform@1.18.1 effect@4.1.7
  bun -e 'import { commentAnswering } from "jive-agentic-workflow-comment-answering/workflows"; await Bun.write("../comment-answering.json", JSON.stringify(commentAnswering.graph));'
)
sha256sum .e2e/android-workflows/comment-answering.json

# This checkout is disposable. Route only the test build to the fixture and enable WebView inspection.
sed -i 's|https://u.expo.dev/e882dece-57c7-4915-aade-baafb77f0a0c|http://127.0.0.1:8765/updates|' app.json
grep -Fq '127.0.0.1:8765' app.json
sed -i 's|https://jive.sh/install-links.json|http://127.0.0.1:8765/install-links.json|' src/appBuildUpdate/newerBuild.ts
grep -Fq '127.0.0.1:8765' src/appBuildUpdate/newerBuild.ts
sed -i 's|^import { convexUrl } from "@jive-sh/server-client";|const convexUrl = "http://127.0.0.1:8765";|' src/convex/coreServer.ts
grep -Fq '127.0.0.1:8765' src/convex/coreServer.ts
sed -i 's|^import { convexSiteUrl } from "@jive-sh/server-client";|const convexSiteUrl = "http://127.0.0.1:8765";|' src/deviceCheckIn/checkIns.ts
grep -Fq '127.0.0.1:8765' src/deviceCheckIn/checkIns.ts
# The passkey provider's native code asks Jive's server by itself, at the address the app gives it.
for file in src/sessionState.ts src/passkeyProvider/usePasskeyProviderSync.ts; do
  sed -i 's|serverUrl: convexUrl|serverUrl: "http://127.0.0.1:8765"|' "$file"
  grep -Fq 'serverUrl: "http://127.0.0.1:8765"' "$file"
done
# Without this the app opens signed out, and never asks the fixture for anything.
sed -i '/getStoredToken: async () =>/c\  getStoredToken: async () => Option.some("android-workflows-fixture"),' src/device/index.ts
grep -Fq 'android-workflows-fixture' src/device/index.ts
sed -i '/dom={{/ s/dom={{/dom={{ webviewDebuggingEnabled: true,/' src/workflowDiagram/index.tsx
grep -Fq 'webviewDebuggingEnabled: true' src/workflowDiagram/index.tsx

sed -i '1i\import "./e2e/android-workflows/storageProbe";' index.ts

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
