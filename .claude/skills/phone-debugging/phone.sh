#!/usr/bin/env bash
# phone.sh - debug and control an Android phone over adb (install, launch, crash capture, logs, screenshots, input, TWA link state).
#
# Usage: bash .claude/skills/phone-debugging/phone.sh <command> [args]   (run from the repo root; `help` lists commands)
#
# Environment:
#   PHONE_ADB       adb executable; default: adb on PATH, else $ANDROID_HOME/platform-tools, else ~/.bubblewrap/android_sdk/platform-tools
#   ANDROID_SERIAL  target device when several are attached (adb honours it itself)
#   PHONE_OUT       where screenshots and log dumps go; default .tlk/scratch (git-ignored)
# Exit: 0 ok | 1 the adb command failed | 2 usage error | 3 no usable device or adb missing
set -u
export MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'   # Git Bash must not rewrite /sdcard/... style arguments
OUT="${PHONE_OUT:-.tlk/scratch}"

die() { code="$1"; shift; echo "phone.sh: $*" >&2; exit "$code"; }

find_adb() {
  if [ -n "${PHONE_ADB:-}" ]; then ADB="$PHONE_ADB"; return; fi
  if command -v adb >/dev/null 2>&1; then ADB=adb; return; fi
  local d
  for d in "${ANDROID_HOME:-}" "${ANDROID_SDK_ROOT:-}" "$HOME/.bubblewrap/android_sdk" "$HOME/AppData/Local/Android/Sdk"; do
    [ -n "$d" ] || continue
    for f in "$d/platform-tools/adb.exe" "$d/platform-tools/adb"; do
      if [ -x "$f" ]; then ADB="$f"; return; fi
    done
  done
  die 3 "adb not found: set PHONE_ADB, or install platform-tools (bubblewrap downloads them into ~/.bubblewrap/android_sdk)"
}
find_adb

sh() { "$ADB" shell "$@" | tr -d '\r'; }   # device shell, CRs stripped

# Fails with an actionable message unless exactly one authorised device is attached.
need_device() {
  local lines n
  lines="$("$ADB" devices | tr -d '\r' | sed 1d | grep -v '^$' || true)"
  n="$(printf '%s\n' "$lines" | grep -c . || true)"
  [ "$n" -ge 1 ] || die 3 "no device: plug it in by USB and enable Developer options > USB debugging"
  if printf '%s\n' "$lines" | grep -q unauthorized; then
    die 3 "device is unauthorized: accept the 'Allow USB debugging?' prompt on the phone (tick Always allow); if none shows, unplug/replug or Developer options > Revoke USB debugging authorizations"
  fi
  if printf '%s\n' "$lines" | grep -q offline; then die 3 "device is offline: replug the cable, or run: $ADB kill-server"; fi
  if [ "$n" -gt 1 ] && [ -z "${ANDROID_SERIAL:-}" ]; then die 3 "several devices attached: set ANDROID_SERIAL to one of: $(printf '%s\n' "$lines" | awk '{print $1}' | tr '\n' ' ')"; fi
}

launcher_component() {  # $1 = package -> "pkg/.Activity" of its LAUNCHER activity
  local c
  c="$(sh cmd package resolve-activity --brief -c android.intent.category.LAUNCHER "$1" | tail -1)"
  case "$c" in */*) printf '%s\n' "$c" ;; *) die 1 "no launcher activity for $1 (is it installed?)" ;; esac
}

cmd_status() {
  "$ADB" devices -l | tr -d '\r'
  need_device
  echo "model:   $(sh getprop ro.product.model)"
  echo "android: $(sh getprop ro.build.version.release) (sdk $(sh getprop ro.build.version.sdk))"
  echo "screen:  $(sh dumpsys power | grep -m1 -oE 'mWakefulness=[A-Za-z]+')  $(sh wm size | tail -1)"
  echo "focus:   $(sh dumpsys activity activities | grep -m1 -E 'topResumedActivity' | sed 's/^ *//')"
  echo "browsers/webview: $(sh pm list packages | grep -E 'android.chrome|webview|browser|emmx|brave|opera|firefox' | sed 's/package://' | tr '\n' ' ')"
  echo "default browser (hosts a TWA unless Chrome is forced): $(sh cmd package resolve-activity --brief -a android.intent.action.VIEW -d https://example.com | tail -1 | cut -d/ -f1)"
  echo "locked:  $(sh dumpsys window | grep -m1 -oE 'isKeyguardShowing=[a-z]+')"
}

cmd_install() {  # <apk>
  [ -f "${1:-}" ] || die 2 "usage: install <apk>"
  need_device; "$ADB" install -r "$1" | tr -d '\r'
}

cmd_uninstall() { [ -n "${1:-}" ] || die 2 "usage: uninstall <package>"; need_device; sh pm uninstall "$1"; }
cmd_clear()     { [ -n "${1:-}" ] || die 2 "usage: clear <package>  (wipes the app's data)"; need_device; sh pm clear "$1"; }
cmd_stop()      { [ -n "${1:-}" ] || die 2 "usage: stop <package>"; need_device; sh am force-stop "$1"; }

cmd_launch() {  # <package>
  [ -n "${1:-}" ] || die 2 "usage: launch <package>"
  need_device
  local comp; comp="$(launcher_component "$1")" || exit 1
  sh am start -W -n "$comp"
}

# Cold-start the app and report what the crash/ANR buffers say. The answer to "app does not start".
cmd_crash() {  # <package> [wait-seconds]
  local pkg="${1:-}" wait="${2:-5}" comp
  [ -n "$pkg" ] || die 2 "usage: crash <package> [wait-seconds]"
  need_device; mkdir -p "$OUT"
  comp="$(launcher_component "$pkg")" || exit 1
  sh input keyevent KEYCODE_WAKEUP; sh wm dismiss-keyguard >/dev/null 2>&1 || true
  "$ADB" logcat -c
  sh am force-stop "$pkg"
  sh am start -W -n "$comp"
  sleep "$wait"
  "$ADB" logcat -d -v threadtime | tr -d '\r' > "$OUT/phone-full.log"
  echo "---- crash buffer ----"
  "$ADB" logcat -d -b crash -v threadtime | tr -d '\r' | cut -c1-400 | head -60
  echo "---- ANR / process death for $pkg ----"
  grep -E "ANR in $pkg|Process $pkg .*has died|am_crash|am_anr" "$OUT/phone-full.log" | cut -c1-300 | head -10
  echo "---- state ----"
  echo "pid: $(sh pidof "$pkg" || true)"
  echo "full log: $OUT/phone-full.log ($(wc -l < "$OUT/phone-full.log") lines)"
  echo "If a class name looks obfuscated (R.u, a.b), map it with: grep -n -- '-> <name>:' <build>/app/build/outputs/mapping/release/mapping.txt"
}

cmd_logs() {  # <package> [seconds]   live log of one app's process for N seconds (default 10), app must be running
  local pkg="${1:-}" secs="${2:-10}" pid
  [ -n "$pkg" ] || die 2 "usage: logs <package> [seconds]"
  need_device; pid="$(sh pidof "$pkg" | awk '{print $1}')"
  [ -n "$pid" ] || die 1 "$pkg is not running (use: crash $pkg)"
  timeout "$secs" "$ADB" logcat -v threadtime --pid="$pid" | tr -d '\r' || true
}

cmd_grep() {  # <regex> [lines]   search the whole current log buffer
  [ -n "${1:-}" ] || die 2 "usage: grep <regex> [lines]"
  need_device; "$ADB" logcat -d -v threadtime | tr -d '\r' | grep -E "$1" | cut -c1-300 | tail -"${2:-40}"
}

cmd_shot() {  # [file]
  local f="${1:-$OUT/phone.png}"
  need_device; mkdir -p "$(dirname "$f")"
  "$ADB" exec-out screencap -p > "$f" || die 1 "screencap failed"
  echo "$f"
}

cmd_ui() {  # dump the visible UI tree (uiautomator) as XML on stdout
  need_device
  sh uiautomator dump /sdcard/phone-ui.xml >/dev/null && sh cat /sdcard/phone-ui.xml; echo
  sh rm /sdcard/phone-ui.xml
}

cmd_wake()  { need_device; sh input keyevent KEYCODE_WAKEUP; sh wm dismiss-keyguard; echo "$(sh dumpsys window | grep -m1 -oE 'isKeyguardShowing=[a-z]+')  (true = the user must unlock: a PIN/pattern cannot and must not be bypassed)"; }
cmd_tap()   { [ $# -eq 2 ] || die 2 "usage: tap <x> <y>";            need_device; sh input tap "$1" "$2"; }
cmd_swipe() { [ $# -ge 4 ] || die 2 "usage: swipe <x1> <y1> <x2> <y2> [ms]"; need_device; sh input swipe "$@"; }
cmd_text()  { [ -n "${1:-}" ] || die 2 "usage: text <string>  (no spaces: use %s)"; need_device; sh input text "$1"; }
cmd_key()   { [ -n "${1:-}" ] || die 2 "usage: key <KEYCODE_BACK|KEYCODE_HOME|KEYCODE_ENTER|...>"; need_device; sh input keyevent "$1"; }
cmd_open()  { [ -n "${1:-}" ] || die 2 "usage: open <url>  (opens in the default handler)"; need_device; sh am start -a android.intent.action.VIEW -d "$1"; }

# Digital Asset Links state of an installed TWA: "verified" means it runs fullscreen, anything else shows a URL bar.
cmd_links() {  # <package>
  [ -n "${1:-}" ] || die 2 "usage: links <package>"
  need_device
  sh pm get-app-links "$1"
  echo "(re-run verification: $ADB shell pm verify-app-links --re-verify $1)"
}

# Read-only look inside the page the phone's browser shows (Chrome, Edge, Brave and Samsung Internet all expose the same
# DevTools socket while USB debugging is on). A TWA runs in the default browser: `cdp list` shows its pages.
cmd_cdp() {  # list | <pageIndex> '<js expression>'
  need_device
  command -v node >/dev/null 2>&1 || die 3 "node not found"
  "$ADB" forward tcp:"${PHONE_CDP_PORT:-9222}" localabstract:chrome_devtools_remote >/dev/null || die 1 "cannot forward the DevTools socket (is a browser running?)"
  node "$(dirname "${BASH_SOURCE[0]}")/cdp.js" "$@"; local rc=$?
  "$ADB" forward --remove tcp:"${PHONE_CDP_PORT:-9222}" >/dev/null 2>&1 || true
  return $rc
}

# Tap a visible control by its text (from the uiautomator tree); more robust than hard-coded coordinates.
cmd_tapt() {  # <regex on the control's text>
  [ -n "${1:-}" ] || die 2 "usage: tapt <regex>"
  need_device
  local xy
  xy="$(cmd_ui | node -e '
    const x = require("fs").readFileSync(0, "utf8"), re = new RegExp(process.argv[1]);
    for (const m of x.matchAll(/<node [^>]*>/g)) {
      const t = (m[0].match(/text="([^"]*)"/) || [])[1] || "", b = (m[0].match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/) || []).map(Number);
      if (re.test(t) && b[3] > b[1] && b[4] > b[2]) { console.log(Math.round((b[1] + b[3]) / 2) + " " + Math.round((b[2] + b[4]) / 2)); break; }
    }' "$1")"
  [ -n "$xy" ] || die 1 "no visible control matches /$1/ (scroll it into view, or check: phone.sh ui)"
  sh input tap $xy; echo "tapped $xy"
}

cmd_apkinfo() {  # <apk>   package, sdk levels, launcher activity, signing certificate
  [ -f "${1:-}" ] || die 2 "usage: apkinfo <apk>"
  local bt="" d sdk
  for sdk in "$(dirname "$ADB")/.." "${ANDROID_HOME:-}" "${ANDROID_SDK_ROOT:-}" "$HOME/.bubblewrap/android_sdk"; do
    for d in "$sdk"/build-tools/*; do [ -d "$d" ] && bt="$d"; done   # glob sorts ascending: the last is the newest
    [ -n "$bt" ] && break
  done
  [ -n "$bt" ] || die 3 "no Android build-tools found"
  local aapt="$bt/aapt2" signer="$bt/apksigner"
  [ -e "$aapt" ] || aapt="$aapt.exe"
  [ -e "$signer" ] || signer="$signer.bat"
  "$aapt" dump badging "$1" 2>&1 | grep -E "^package|[sS]dkVersion|launchable-activity|uses-permission"
  "$signer" verify -v --print-certs "$1" 2>&1 | grep -E "^Verifies|v2 scheme|v3 scheme|DN|SHA-256"
}

cmd_help() { sed -n '2,/^set -u/p' "${BASH_SOURCE[0]}" | sed '$d' | sed 's/^# \{0,1\}//'
cat <<'EOF'

Commands:
  status                    device, Android version, screen, focused app, installed browsers
  install <apk>             adb install -r
  uninstall|clear|stop <pkg>
  launch <pkg>              start its launcher activity (am start -W)
  crash <pkg> [secs]        cold start, then print the crash buffer, ANRs and process state
  logs <pkg> [secs]         stream one running app's log
  grep <regex> [n]          search the whole log buffer
  shot [file]               screenshot to .tlk/scratch/phone.png (view it with the read tool)
  ui                        visible UI tree as XML (find tap coordinates and text)
  wake | tap x y | swipe x1 y1 x2 y2 [ms] | text <s> | key <KEYCODE_*> | open <url>
  links <pkg>               TWA / app-link verification state
  cdp list | cdp <i> '<js>' evaluate JS read-only in a browser page (referrer, scroll containers, on-screen text)
  tapt <regex>              tap the visible control whose text matches
  apkinfo <apk>             package id, sdk levels, signer fingerprint (host-side, no phone needed)
EOF
}

c="${1:-help}"; [ $# -gt 0 ] && shift
case "$c" in
  status|install|uninstall|clear|stop|launch|crash|logs|grep|shot|ui|wake|tap|tapt|swipe|text|key|open|links|cdp|apkinfo|help) "cmd_$c" "$@" ;;
  -h|--help) cmd_help ;;
  *) echo "phone.sh: unknown command '$c'" >&2; cmd_help >&2; exit 2 ;;
esac
