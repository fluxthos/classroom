#!/usr/bin/env bash
# build.sh - build the Pizarra WebView shell into tools/android-shell/out/pizarra.apk, signed with the TWA keystore.
#
# Usage: bash tools/android-shell/build.sh [--doctor | --test | --help]
#   (no option)  Gradle assembleRelease, signed with the same keystore and alias that signed the canvas TWA, then check that the APK's
#                signer is that key. Same package id and key + a higher versionCode: `adb install -r` updates the TWA in place (AC18).
#   --test       run the JVM unit tests only (Gradle testDebugUnitTest); they read canvas/shell-bridge.contract.json
#   --doctor     report what is installed and what is missing; builds nothing
#
# Identity, version and the start URL are in shell.config.json (nothing secret). Signing comes from tools/twa-build: the keystore path
# and alias are the ones `node ../twa-build/write-manifests.js --print keystore|alias` print, the passwords are read from the shell
# like the TWA build does, never from a file:
#   PROBE_TWA_KEYSTORE            keystore path; default <home>/.classroom-probe-keys/probe-twa.jks (outside the repo)
#   BUBBLEWRAP_KEYSTORE_PASSWORD  keystore password (asked for on a terminal when unset)
#   BUBBLEWRAP_KEY_PASSWORD       key password; default: the keystore password
#
# Prerequisites (nothing here installs them): Node 18+, JDK 17 and the Android SDK (platform android-36, build-tools). The ones
# bubblewrap downloaded into ~/.bubblewrap for the TWA build are found through ~/.bubblewrap/config.json; JAVA_HOME and ANDROID_HOME win
# when set. Gradle itself comes from the wrapper in this directory and fetches its dependencies on the first run.
# Exit: 0 ok | 1 a build step failed | 2 usage or missing keystore | 3 a prerequisite is missing
set -u
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SELF="$HERE/$(basename "${BASH_SOURCE[0]}")"
cd "$HERE" || exit 2

die() { code="$1"; shift; echo "build.sh: $*" >&2; exit "$code"; }
usage() { sed -n '2,/^set -u/p' "$SELF" | sed '$d' | sed 's/^# \{0,1\}//'; }
have() { command -v "$1" >/dev/null 2>&1; }
file_exists() { node -e 'process.exit(require("fs").existsSync(process.argv[1]) ? 0 : 1)' "$1"; }

need_node() {
  have node || die 3 "node not found (Node 18 or newer is required)"
  node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)' || die 3 "Node 18 or newer is required (found $(node -v))"
}

# Sets JAVA_HOME and ANDROID_HOME for Gradle from the same places the TWA build looks.
resolve_toolchain() {
  local java
  java="$(node ../twa-build/toolchain.js java)" || exit 3
  JAVA_HOME="$(node -e 'const p = require("path"); process.stdout.write(p.dirname(p.dirname(process.argv[1])))' "$java")"
  ANDROID_HOME="$(node -e '
    const fs = require("fs"), os = require("os"), path = require("path"), e = process.env;
    let p = e.ANDROID_HOME || e.ANDROID_SDK_ROOT;
    if (!p) { try { p = JSON.parse(fs.readFileSync(path.join(os.homedir(), ".bubblewrap", "config.json"), "utf8")).androidSdkPath; } catch (_) { /* none */ } }
    if (!p) process.exit(3);
    process.stdout.write(p);
  ')" || die 3 "Android SDK not found: set ANDROID_HOME, or let bubblewrap download it (see tools/twa-build/build.sh --doctor)"
  export JAVA_HOME ANDROID_HOME
}

gradle() { ./gradlew --no-daemon --console=plain "$@"; }

cmd_doctor() {
  local missing=0 keystore
  need_node
  echo "node       $(node -v)"
  if resolve_toolchain 2>/dev/null; then echo "JAVA_HOME  $JAVA_HOME"; echo "ANDROID_HOME $ANDROID_HOME"; else echo "toolchain  MISSING (JDK 17 / Android SDK not found)"; missing=1; fi
  [ -f gradlew ] && echo "gradlew    ok" || { echo "gradlew    MISSING"; missing=1; }
  keystore="$(node ../twa-build/write-manifests.js --print keystore)" || exit 2
  if file_exists "$keystore"; then echo "keystore   $keystore"; else echo "keystore   absent: $keystore  (bash ../twa-build/build.sh --init-keystore; a new key cannot update the installed TWA)"; missing=1; fi
  [ -n "${BUBBLEWRAP_KEYSTORE_PASSWORD:-}" ] && echo "BUBBLEWRAP_KEYSTORE_PASSWORD set" || echo "BUBBLEWRAP_KEYSTORE_PASSWORD not set (asked for on a terminal)"
  [ -n "${BUBBLEWRAP_KEY_PASSWORD:-}" ] && echo "BUBBLEWRAP_KEY_PASSWORD set" || echo "BUBBLEWRAP_KEY_PASSWORD not set (the keystore password is used)"
  [ "$missing" -eq 0 ] || return 3
  echo "ok"
}

cmd_test() {
  need_node
  resolve_toolchain
  gradle testDebugUnitTest || die 1 "the JVM tests failed (report: app/build/reports/tests/testDebugUnitTest/index.html)"
}

cmd_build() {
  need_node
  resolve_toolchain
  local keystore alias ks_pass key_pass
  keystore="$(node ../twa-build/write-manifests.js --print keystore)" || exit 2
  alias="$(node ../twa-build/write-manifests.js --print alias)" || exit 2
  file_exists "$keystore" || die 2 "keystore not found: $keystore (the TWA key; without it the APK cannot update the installed app)"
  ks_pass="${BUBBLEWRAP_KEYSTORE_PASSWORD:-}"
  if [ -z "$ks_pass" ]; then
    [ -t 0 ] || die 2 "BUBBLEWRAP_KEYSTORE_PASSWORD is not set and there is no terminal to ask on"
    read -r -s -p "Keystore password: " ks_pass; echo
  fi
  key_pass="${BUBBLEWRAP_KEY_PASSWORD:-$ks_pass}"

  rm -f out/pizarra.apk
  PIZARRA_KEYSTORE="$keystore" PIZARRA_KEY_ALIAS="$alias" PIZARRA_KEYSTORE_PASSWORD="$ks_pass" PIZARRA_KEY_PASSWORD="$key_pass" \
    gradle assembleRelease || die 1 "Gradle failed (output above)"
  [ -f app/build/outputs/apk/release/app-release.apk ] || die 1 "Gradle reported success but app/build/outputs/apk/release/app-release.apk is missing"
  mkdir -p out || die 1 "cannot create out/"
  cp app/build/outputs/apk/release/app-release.apk out/pizarra.apk || die 1 "cannot copy the APK to out/pizarra.apk"

  # AC18: the APK must be signed by the key that signed the TWA, or Android refuses to install it over the installed app.
  node -e '
    const path = require("path");
    const { apkCertFingerprints } = require(path.resolve("../twa-build/toolchain.js"));
    const known = Object.values(require(path.resolve("../twa-build/fingerprints.json")));
    const got = apkCertFingerprints(path.resolve("out/pizarra.apk"));
    console.log("signer SHA-256 " + got.join(", "));
    if (!got.every((fp) => known.includes(fp))) { console.error("build.sh: the APK is not signed with the key recorded in tools/twa-build/fingerprints.json"); process.exit(1); }
  ' || die 1 "signer check failed"
  local version
  version="$(node -e 'const c = require("./shell.config.json"); process.stdout.write(c.packageId + " " + c.versionName + " (" + c.versionCode + ")")')"
  echo "-> tools/android-shell/out/pizarra.apk  $version"
  cat <<'EOF'

Install over the installed canvas TWA (same id, same key, higher versionCode): adb install -r tools/android-shell/out/pizarra.apk
Export lessons from the TWA first: they live in Chrome's storage, not in the shell's (build guide).
EOF
}

case "${1:-}" in
  "") cmd_build ;;
  --test) cmd_test ;;
  --doctor) cmd_doctor ;;
  -h|--help) usage ;;
  *) usage >&2; die 2 "unknown option: $1" ;;
esac
