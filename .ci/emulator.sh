#!/usr/bin/env bash
# The pipeline's "Workflows diagram on Android" job (.github/workflows/pipeline.yml), as one command for tools/on-github.ts:
# it builds the fixture APK and the update, starts the same emulator, and runs e2e/android-workflows/run.ts.
# With "boot" it only starts the emulator.
set -euo pipefail

sudo rm -rf /usr/share/dotnet /opt/ghc /usr/local/.ghcup
export JAVA_HOME="$JAVA_HOME_17_X64"
export PATH="$JAVA_HOME/bin:$PATH"
if [ "${1:-}" != boot ]; then
  bash e2e/android-workflows/prepare.sh > prepare.log 2>&1 || { tail -80 prepare.log; exit 1; }
  tail -3 prepare.log
fi

echo 'KERNEL=="kvm", GROUP="kvm", MODE="0666", OPTIONS+="static_node=kvm"' | sudo tee /etc/udev/rules.d/99-kvm.rules
sudo udevadm control --reload-rules
sudo udevadm trigger --name-match=kvm
df -h . | tail -1

SDK="$ANDROID_HOME"
TOOLS="$SDK/cmdline-tools/latest/bin"
IMAGE="system-images;android-35;google_apis;x86_64"
export ANDROID_AVD_HOME="$HOME/.android/avd"
mkdir -p "$ANDROID_AVD_HOME"
(yes 2>/dev/null || true) | "$TOOLS/sdkmanager" --licenses > sdk.log 2>&1 || true
"$TOOLS/sdkmanager" --install platform-tools emulator "platforms;android-35" "$IMAGE" >> sdk.log 2>&1 || { tail -20 sdk.log; exit 1; }
export PATH="$SDK/platform-tools:$SDK/emulator:$PATH"
echo no | "$TOOLS/avdmanager" create avd --force --name test --package "$IMAGE" --device pixel_6 > avd.log 2>&1 || { cat avd.log; exit 1; }
printf 'hw.cpu.ncore=4\nhw.ramSize=3072M\n' >> "$ANDROID_AVD_HOME/test.avd/config.ini"
ls -la /dev/kvm
nohup "$SDK/emulator/emulator" -avd test -no-window -gpu swiftshader_indirect -no-snapshot -noaudio -no-boot-anim > emulator.log 2>&1 &
EMULATOR=$!
booted=""
for _ in $(seq 1 300); do
  booted="$(timeout 10 adb shell getprop sys.boot_completed 2>/dev/null | tr -d '\r' || true)"
  if [ "$booted" = 1 ]; then break; fi
  if ! kill -0 "$EMULATOR" 2>/dev/null; then echo "The emulator stopped"; break; fi
  sleep 2
done
if [ "$booted" != 1 ]; then tail -60 emulator.log; exit 1; fi
adb shell input keyevent 82
for scale in window_animation_scale transition_animation_scale animator_duration_scale; do adb shell settings put global "$scale" 0.0; done
echo "The emulator is up"
if [ "${1:-}" = boot ]; then exit 0; fi

HOME="$PWD/.e2e-home" TMPDIR="$PWD/.e2e/runner-temp" bun e2e/android-workflows/run.ts
echo "The emulator job passed"
