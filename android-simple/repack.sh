#!/usr/bin/env bash
# repack.sh <export dir> <out.apk>: the 0.5.0 APK with the export's bundle and a newer embedded manifest, test-signed.
set -euo pipefail
BT=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)
W=$(mktemp -d -p .); cp old.apk "$W/app.apk"; mkdir -p "$W/assets"
cp "$1"/$(node -p 'JSON.parse(require("fs").readFileSync(process.argv[1]+"/metadata.json")).fileMetadata.android.bundle' "$1") "$W/assets/index.android.bundle"
unzip -p old.apk assets/app.manifest > "$W/assets/app.manifest"
node -e '
const fs = require("fs"), f = process.argv[1], m = JSON.parse(fs.readFileSync(f)), meta = JSON.parse(fs.readFileSync(process.argv[2] + "/metadata.json")).fileMetadata.android;
const embedded = new Set((m.assets || []).map((a) => a.packagerHash)), exported = meta.assets.map((a) => a.path.split("/").pop());
console.log("NOTE  embedded assets", JSON.stringify([...embedded]), "exported assets", JSON.stringify(exported));
const missing = exported.filter((h) => !embedded.has(h));
console.log(missing.length === 0 ? "PASS  every asset the export names is already in the APK" : "NOTE  assets only in the export: " + JSON.stringify(missing));
m.id = require("crypto").randomUUID(); m.commitTime = Number(process.env.COMMIT_TIME || Date.now()); fs.writeFileSync(f, JSON.stringify(m));
' "$W/assets/app.manifest" "$1"
(cd "$W" && zip -q -d app.apk 'META-INF/*.SF' 'META-INF/*.RSA' 'META-INF/*.MF' assets/index.android.bundle assets/app.manifest && zip -q -0 -X app.apk assets/index.android.bundle assets/app.manifest)
"$BT/zipalign" -P 16 -f 4 "$W/app.apk" "$W/aligned.apk"
[ -f test.keystore ] || keytool -genkeypair -keystore test.keystore -storepass android -keypass android -alias t -keyalg RSA -keysize 2048 -validity 2 -dname CN=android-simple 2> /dev/null
"$BT/apksigner" sign --ks test.keystore --ks-pass pass:android --out "$2" "$W/aligned.apk"
"$BT/apksigner" verify "$2" && echo "NOTE  $2 repacked and verified"
