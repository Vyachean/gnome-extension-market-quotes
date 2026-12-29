#!/usr/bin/env bash
set -euo pipefail
[[ "$(id -u)" == 1000 ]]
version="$(gnome-shell --version)"
echo "$version"
[[ "$version" =~ ^GNOME\ Shell\ 51([.]|$) ]]
archive=/input/market-quotes.shell-extension.zip
test -f "$archive"
directory="$(mktemp -d)"
trap 'rm -rf "$directory"' EXIT
mkdir -p "$directory/src" "$directory/test/shell"
unzip -q "$archive" -d "$directory/src"
cp /opt/bitcoin-test/compiled/*.js "$directory/test/shell/"
export GSETTINGS_SCHEMA_DIR="$directory/src/schemas"
# Capture mode writes an expanded-preferences PNG from its own Xvfb run; otherwise nothing is written.
expanded_capture_dir=""
if [[ "${CAPTURE_SCREENSHOTS:-0}" == 1 ]]; then
  expanded_capture_dir=/output
  mkdir -p "$expanded_capture_dir"
fi
# Exact owner GSettings rows exported by the GTK test; the Shell test and the scheduler replay them.
owner_rows="$directory/evidence/owner-cadence-rows.json"
mkdir -p "$directory/evidence"
timeout --kill-after=5s 60s dbus-run-session -- env LC_ALL=C.UTF-8 MARKET_QUOTES_OWNER_ROWS_FILE="$owner_rows" GSETTINGS_BACKEND=memory G_DEBUG=fatal-criticals GDK_BACKEND=x11 GTK_A11Y=none GSK_RENDERER=cairo PREFS_EXPANDED_CAPTURE_DIR="$expanded_capture_dir" xvfb-run -a gjs -m "$directory/test/shell/prefs-smoke.js"
test -s "$owner_rows"
# Separate GJS run: the production PollLoop consumes the parsed exported rows (no Shell process).
timeout --kill-after=5s 60s env G_DEBUG=fatal-criticals MARKET_QUOTES_OWNER_ROWS_FILE="$owner_rows" gjs -m "$directory/test/shell/owner-scheduler-run.js"
for spec in 'ru:Индикаторы' 'de:Indikatoren' 'es:Indicadores' 'pt_BR:Indicadores'; do
  language="${spec%%:*}"
  expected="${spec#*:}"
  timeout --kill-after=5s 60s dbus-run-session -- env LC_ALL=en_US.UTF-8 LANGUAGE="$language" GSETTINGS_BACKEND=memory G_DEBUG=fatal-criticals GDK_BACKEND=x11 GTK_A11Y=none GSK_RENDERER=cairo xvfb-run -a gjs -m "$directory/test/shell/locale-smoke.js" "$directory/src/locale" "$expected" "$language"
  timeout --kill-after=10s 120s dbus-run-session -- env LC_ALL=en_US.UTF-8 LANGUAGE="$language" MARKET_QUOTES_LOCALE_DIRECTORY="$directory/src/locale" MARKET_QUOTES_TEST_LANGUAGE="$language" GSETTINGS_BACKEND=memory MARKET_QUOTES_OWNER_ROWS_FILE="$owner_rows" gnome-shell-test-tool --headless --disable-animations --extension "$archive" "$directory/test/shell/locale-popup-smoke.js"
done
shell_log="$directory/evidence/shell-smoke.log"
shell_status=0
timeout --kill-after=10s 120s dbus-run-session -- env GSETTINGS_BACKEND=memory MARKET_QUOTES_OWNER_ROWS_FILE="$owner_rows" gnome-shell-test-tool --headless --disable-animations --extension "$archive" "$directory/test/shell/shell-smoke.js" >"$shell_log" 2>&1 || shell_status=$?
cat "$shell_log"
cache_root="$(sed -n 's/^MARKET_QUOTES_NATIVE_CACHE_ROOT //p' "$shell_log" | tail -n 1)"
if [[ -n "$cache_root" && "$cache_root" == "$HOME"/market-quotes-native-* && -f "$cache_root/.market-quotes-native-fixture" ]]; then
  find "$cache_root" -mindepth 1 -maxdepth 2 -printf 'Native fixture cleanup after Shell exit: %P uid=%U type=%y\n'
  rm -rf -- "$cache_root"
fi
if [[ "$shell_status" != 0 ]]; then
  exit "$shell_status"
fi
if [[ "${CAPTURE_SCREENSHOTS:-0}" == 1 ]]; then
  output=/output
  mkdir -p "$output"
  export SCREENSHOT_CAPTURE_DIR="$output"
  capture_status=0
  timeout --kill-after=10s 120s dbus-run-session -- env LC_ALL=en_US.UTF-8 TZ=UTC GSETTINGS_BACKEND=dconf GDK_BACKEND=x11 GTK_A11Y=none GSK_RENDERER=cairo bash /opt/bitcoin-test/capture-session.sh gnome-shell-test-tool --headless --disable-animations --extension "$archive" "$directory/test/shell/capture-screenshots.js" || capture_status=$?
  if [[ "$capture_status" == 124 ]]; then
    printf '%s\n' 'Screenshot capture timed out after 120 seconds.'
  elif [[ "$capture_status" == 137 ]]; then
    printf '%s\n' 'Screenshot capture was killed after the timeout grace period.'
  elif [[ "$capture_status" == 0 ]]; then
    printf '%s\n' 'Screenshot capture process exited successfully.'
  else
    printf 'Screenshot capture process failed with exit status=%s.\n' "$capture_status"
  fi
  if [[ -f "$output/checkpoints.log" ]]; then
    printf '%s\n' 'Screenshot checkpoints persisted by the Shell test:'
    cat "$output/checkpoints.log"
  else
    printf '%s\n' 'No screenshot checkpoint was written before the Shell test exited.'
  fi
  exit "$capture_status"
fi
timeout --kill-after=10s 150s dbus-run-session -- env GSETTINGS_BACKEND=dconf bash /opt/bitcoin-test/distribution-settings.sh
