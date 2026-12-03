#!/usr/bin/env bash
# build.sh - build the TWA APKs with bubblewrap into tools/twa-build/out/: the diagnostic probe (control, lumio-id, lumio-debug) and the canvas.
#
# Usage: bash tools/twa-build/build.sh [--doctor | --init-keystore | --help | <variant-id> ...]
#   (no option)      write build/<variant>/twa-manifest.json from twa.config.json, then per variant
#                    `bubblewrap update` + `bubblewrap build`, and copy the signed APK to out/<variant>.apk
#   <variant-id> ...  build only these variants (ids in twa.config.json, e.g. lumio-debug); others in build/ and out/ are kept
#   --doctor         report what is installed and what is missing; builds nothing
#   --init-keystore  create the signing keystore with keytool (refuses to overwrite an existing one)
#
# Prerequisites (nothing here installs them): Node 18+, bubblewrap (npm i -g @bubblewrap/cli). On first run bubblewrap offers
# to download JDK 17 and the Android command-line tools into ~/.bubblewrap (about 1 GB); or set JAVA_HOME and ANDROID_HOME.
# Each variant's icon (probe/icon-512.png, canvas/icon-512.png; iconUrl in twa.config.json) must already be published
# (bubblewrap downloads it), so push the icon to master and wait for Pages first.
#
# Environment:
#   PROBE_TWA_KEYSTORE            keystore path; default <home>/.classroom-probe-keys/probe-twa.jks (outside the repo)
#   BUBBLEWRAP_KEYSTORE_PASSWORD  keystore password  } read from the shell, never from a file; bubblewrap
#   BUBBLEWRAP_KEY_PASSWORD       key password       } and keytool ask when they are unset
#
# The probe APKs are diagnostic builds for test boards only: never publish or distribute them (the lumio-id APK carries a third
# party's package id). The canvas APK (app.fluxthos.canvas) is the real app.
# Exit: 0 ok | 1 a build step failed | 2 usage or missing keystore | 3 a prerequisite is missing
set -u
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SELF="$HERE/$(basename "${BASH_SOURCE[0]}")"
cd "$HERE" || exit 2

INSTALL_HINT="install bubblewrap with: npm i -g @bubblewrap/cli
  It needs a JDK 17 and the Android SDK command-line tools; bubblewrap offers to download both into ~/.bubblewrap on first run.
  Or install them yourself and set JAVA_HOME and ANDROID_HOME."

die() { code="$1"; shift; echo "build.sh: $*" >&2; exit "$code"; }
usage() { sed -n '2,/^set -u/p' "$SELF" | sed '$d' | sed 's/^# \{0,1\}//'; }
have() { command -v "$1" >/dev/null 2>&1; }
file_exists() { node -e 'process.exit(require("fs").existsSync(process.argv[1]) ? 0 : 1)' "$1"; }

icon_reachable() { node -e 'fetch(process.argv[1], { method: "HEAD" }).then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))' "$1"; }

need_node() {
  have node || die 3 "node not found (Node 18 or newer is required)"
  node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)' || die 3 "Node 18 or newer is required (found $(node -v))"
}

cmd_doctor() {
  local missing=0 tools_missing=0 tool path
  need_node
  echo "node       $(node -v)"
  if have bubblewrap; then echo "bubblewrap $(command -v bubblewrap)"; else echo "bubblewrap MISSING"; tools_missing=1; fi
  for tool in java keytool apksigner-jar; do
    if path="$(node toolchain.js "$tool" 2>/dev/null)"; then echo "$tool  $path"; else echo "$tool  MISSING (not found via JAVA_HOME, ANDROID_HOME or ~/.bubblewrap/config.json)"; tools_missing=1; fi
  done
  local keystore; keystore="$(node write-manifests.js --print keystore)"
  if file_exists "$keystore"; then echo "keystore   $keystore"; else echo "keystore   absent: $keystore  (bash build.sh --init-keystore)"; missing=1; fi
  [ -n "${BUBBLEWRAP_KEYSTORE_PASSWORD:-}" ] && echo "BUBBLEWRAP_KEYSTORE_PASSWORD set" || echo "BUBBLEWRAP_KEYSTORE_PASSWORD not set (bubblewrap will ask)"
  [ -n "${BUBBLEWRAP_KEY_PASSWORD:-}" ] && echo "BUBBLEWRAP_KEY_PASSWORD set" || echo "BUBBLEWRAP_KEY_PASSWORD not set (bubblewrap will ask)"
  local id url
  for id in $(node write-manifests.js --print variants); do
    url="$(node write-manifests.js --print icon --variant "$id")"
    if icon_reachable "$url"; then echo "icon       $id published: $url"; else echo "icon       $id NOT reachable: $url (push the icon and wait for Pages)"; missing=1; fi
  done
  [ "$tools_missing" -ne 0 ] && { echo; echo "Toolchain missing: $INSTALL_HINT"; }
  [ "$tools_missing" -ne 0 ] || [ "$missing" -ne 0 ] && return 3
  echo "ok"
}

cmd_init_keystore() {
  need_node
  local keytool keystore alias
  keytool="$(node toolchain.js keytool)" || exit 3
  keystore="$(node write-manifests.js --print keystore)" || exit 2
  alias="$(node write-manifests.js --print alias)" || exit 2
  file_exists "$keystore" && die 2 "keystore already exists: $keystore (a new key invalidates the published fingerprints; move the old one away deliberately)"
  mkdir -p "$(dirname "$keystore")" || die 2 "cannot create the keystore directory for $keystore"
  local pass=()
  [ -n "${BUBBLEWRAP_KEYSTORE_PASSWORD:-}" ] && pass+=(-storepass:env BUBBLEWRAP_KEYSTORE_PASSWORD)
  [ -n "${BUBBLEWRAP_KEY_PASSWORD:-}" ] && pass+=(-keypass:env BUBBLEWRAP_KEY_PASSWORD)
  "$keytool" -genkeypair -keystore "$keystore" -alias "$alias" -keyalg RSA -keysize 2048 -validity 10000 \
    -dname "CN=Probe diagnostic, O=classroom probe" "${pass[@]+"${pass[@]}"}" || die 1 "keytool failed"
  echo "created $keystore (alias $alias). Keep it outside the repository and back it up: it signs both APKs."
  echo "next: bash build.sh"
}

# On Windows the Gradle daemon outlives the build and keeps files under build/ open, so the next `bubblewrap update` fails with
# "EBUSY: resource busy or locked, unlink ...classes.dex". Stop it after every variant. Only daemons that run from a JDK under
# ~/.bubblewrap are stopped, never one belonging to Android Studio or another project. (If Gradle's JVM dies with "insufficient
# memory ... G1 virtual space", the machine is out of commit memory, not the build: see the build guide.)
stop_gradle_daemons() {
  have powershell || return 0
  powershell -NoProfile -NonInteractive -Command "Get-CimInstance Win32_Process -Filter \"Name='java.exe'\" | Where-Object { \$_.ExecutablePath -like '*\\.bubblewrap\\*' -and \$_.CommandLine -like '*GradleDaemon*' } | ForEach-Object { Stop-Process -Id \$_.ProcessId -Force }" >/dev/null 2>&1 || true
  sleep 2
}

cmd_build() {
  need_node
  local all_ids wanted id
  all_ids="$(node write-manifests.js --print variants)" || exit 2
  wanted="${*:-$all_ids}"
  for id in $wanted; do
    case " $all_ids " in *" $id "*) ;; *) die 2 "unknown variant: $id (have: $all_ids)" ;; esac
  done
  have bubblewrap || die 3 "bubblewrap not found: $INSTALL_HINT"
  # bubblewrap runs `jarsigner` by bare name. It copies process.env into a plain object and writes "<jdk>\bin;" + env.Path into a
  # key named `Path`. Git Bash exports `PATH`, so the copy holds both keys, `Path` reads "<jdk>\bin;undefined", and the child
  # process uses it: the AAB signing step fails with "'jarsigner' is not recognized". win-path-case.js renames the variable to
  # `Path` before bubblewrap starts. The JDK is on PATH too, so bubblewrap's own edit finds the same tools.
  local java jdkbin
  java="$(node toolchain.js java)" || exit 3
  jdkbin="$(node -e 'process.stdout.write(require("path").dirname(process.argv[1]))' "$java")" || exit 3
  file_exists "$jdkbin/jarsigner.exe" || file_exists "$jdkbin/jarsigner" || die 3 "jarsigner not found next to java ($java): the JDK is incomplete"
  have cygpath && jdkbin="$(cygpath -u "$jdkbin")"
  export PATH="$jdkbin:$PATH"
  if have cygpath; then export NODE_OPTIONS="${NODE_OPTIONS:-} --require $(cygpath -w "$HERE/win-path-case.js")"; fi
  stop_gradle_daemons
  local keystore; keystore="$(node write-manifests.js --print keystore)" || exit 2
  file_exists "$keystore" || die 2 "keystore not found: $keystore (create it with: bash build.sh --init-keystore)"
  local url
  for id in $wanted; do
    url="$(node write-manifests.js --print icon --variant "$id")" || exit 2
    icon_reachable "$url" || die 3 "icon not reachable: $url (bubblewrap downloads it; push the icon to master and wait for Pages)"
  done

  # Generated tree, rebuilt from twa.config.json on every run: start clean so a half-deleted project from a failed run cannot linger.
  for id in $wanted; do
    rm -rf "build/$id" || die 1 "cannot clear build/$id: a file is locked. End java.exe in Task Manager, then rerun"
  done
  node write-manifests.js || die 1 "could not write the manifests"
  mkdir -p out || die 1 "cannot create out/"
  for id in $wanted; do
    echo "== $id"
    (cd "build/$id" && bubblewrap update --skipVersionUpgrade && bubblewrap build --skipPwaValidation)
    rc=$?
    stop_gradle_daemons
    [ "$rc" -eq 0 ] || die 1 "bubblewrap failed for $id (output above)"
    [ -f "build/$id/app-release-signed.apk" ] || die 1 "bubblewrap reported success but build/$id/app-release-signed.apk is missing"
    cp "build/$id/app-release-signed.apk" "out/$id.apk" || die 1 "cannot copy the APK to out/$id.apk"
    echo "-> out/$id.apk"
  done
  cat <<'EOF'

APKs are in tools/twa-build/out/. Next (build guide):
  node tools/twa-build/update-fingerprints.js                 record the certificate SHA-256 in fingerprints.json
  node tools/twa-build/make-assetlinks.js                     write out/assetlinks.json
  commit that file as .well-known/assetlinks.json in fluxthos/fluxthos.github.io, wait out the Pages cache (10 min)
  node tools/twa-build/check-assetlinks.js --url https://fluxthos.github.io/.well-known/assetlinks.json \
       --apk app.fluxthos.probe=tools/twa-build/out/control.apk --apk com.smarttech.lumio=tools/twa-build/out/lumio-id.apk \
       --apk com.smarttech.lumio.debug=tools/twa-build/out/lumio-debug.apk --apk app.fluxthos.canvas=tools/twa-build/out/canvas.apk
Test boards only: never publish or distribute the probe APKs (control, lumio-id, lumio-debug).
EOF
}

case "${1:-}" in
  ""|[a-z]*) cmd_build "$@" ;;
  --doctor) cmd_doctor ;;
  --init-keystore) cmd_init_keystore ;;
  -h|--help) usage ;;
  *) usage >&2; die 2 "unknown option: $1" ;;
esac
