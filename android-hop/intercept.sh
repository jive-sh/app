#!/usr/bin/env bash
# Points the production hosts at this machine on the emulator and trusts a certificate authority made for this job.
set -euo pipefail
mkdir -p android-hop/tls && cd android-hop/tls
openssl req -x509 -newkey rsa:2048 -nodes -days 2 -keyout ca.key -out ca.pem -subj "/CN=android-test" -addext "basicConstraints=critical,CA:TRUE" 2> /dev/null
openssl req -newkey rsa:2048 -nodes -keyout server.key -out server.csr -subj "/CN=u.expo.dev" 2> /dev/null
printf 'subjectAltName=DNS:u.expo.dev,DNS:api.jive.sh,DNS:exp.host,DNS:jive.sh\n' > san.ext
openssl x509 -req -in server.csr -CA ca.pem -CAkey ca.key -CAcreateserial -days 2 -extfile san.ext -out server.pem 2> /dev/null
HASH=$(openssl x509 -subject_hash_old -noout -in ca.pem)
printf '127.0.0.1 localhost\n::1 ip6-localhost\n10.0.2.2 u.expo.dev\n10.0.2.2 api.jive.sh\n10.0.2.2 exp.host\n10.0.2.2 jive.sh\n' > hosts
adb root; sleep 5; adb wait-for-device
adb push hosts /data/local/tmp/hosts
adb push ca.pem /data/local/tmp/$HASH.0
cat > setup.sh <<SETUP
set -x
mkdir -p /data/local/tmp/ca
cp /system/etc/security/cacerts/* /data/local/tmp/ca/
[ -d /apex/com.android.conscrypt/cacerts ] && cp /apex/com.android.conscrypt/cacerts/* /data/local/tmp/ca/
cp /data/local/tmp/$HASH.0 /data/local/tmp/ca/
chmod 755 /data/local/tmp/ca; chmod 644 /data/local/tmp/ca/* /data/local/tmp/hosts
chcon -R u:object_r:system_security_cacerts_file:s0 /data/local/tmp/ca || chcon -R u:object_r:system_file:s0 /data/local/tmp/ca
chcon u:object_r:system_file:s0 /data/local/tmp/hosts
readlink /proc/self/ns/mnt /proc/1/ns/mnt
mount --bind /data/local/tmp/hosts /system/etc/hosts
mount --bind /data/local/tmp/ca /system/etc/security/cacerts
[ -d /apex/com.android.conscrypt/cacerts ] && mount --bind /data/local/tmp/ca /apex/com.android.conscrypt/cacerts
setprop sys.boot_completed 0
stop
sleep 3
start
true
SETUP
adb push setup.sh /data/local/tmp/setup.sh
# zygote starts again with these mounts, so every app has them.
adb shell sh /data/local/tmp/setup.sh
timeout 400 bash -c 'until [ "$(adb shell getprop sys.boot_completed | tr -d "\r")" = 1 ]; do sleep 3; done'
for p in $(adb shell pidof zygote64 netd | tr -d '\r'); do
  echo "process $p: $(adb shell cat /proc/$p/cmdline | tr -d '\0') hosts=$(adb shell "nsenter -t $p -m cat /system/etc/hosts 2>/dev/null || cat /proc/$p/root/system/etc/hosts" | grep -c 10.0.2.2)"
done
