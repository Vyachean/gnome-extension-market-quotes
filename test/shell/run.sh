#!/usr/bin/env bash
set -euo pipefail
[[ "$(id -u)" == 1000 ]]
version="$(gnome-shell --version)"
echo "$version"
[[ "$version" =~ ^GNOME\ Shell\ 51([.]|$) ]]
archive=/input/market-quotes.shell-extension.zip
test -f "$archive"
release=/release/market-quotes-v1.1.6.zip
test -f "$release"
python3 - "$release" <<'PY'
import json, sys, zipfile, xml.etree.ElementTree as ET
with zipfile.ZipFile(sys.argv[1]) as archive:
    metadata = json.loads(archive.read('metadata.json'))
    assert metadata['uuid'] == 'market-quotes@vyachean.github.io'
    assert metadata['version-name'] == '1.1.6'
    assert metadata['settings-schema'] == 'org.gnome.shell.extensions.market-quotes'
    assert archive.read('LICENSE').startswith(b'The MIT License')
    schema = ET.fromstring(archive.read('schemas/org.gnome.shell.extensions.market-quotes.gschema.xml'))
    node = schema.find("schema[@id='org.gnome.shell.extensions.market-quotes']")
    assert node is not None and node.get('path') == '/org/gnome/shell/extensions/market-quotes/'
PY
echo MARKET_QUOTES_RELEASE_PACKAGE_SMOKE_OK
directory="$(mktemp -d)"
trap 'rm -rf "$directory"' EXIT
mkdir -p "$directory/src" "$directory/test/shell"
unzip -q "$archive" -d "$directory/src"
cp /opt/bitcoin-test/compiled/*.js "$directory/test/shell/"
export GSETTINGS_SCHEMA_DIR="$directory/src/schemas"
timeout --kill-after=5s 45s dbus-run-session -- env LC_ALL=C.UTF-8 GSETTINGS_BACKEND=memory G_DEBUG=fatal-criticals GDK_BACKEND=x11 GTK_A11Y=none GSK_RENDERER=cairo xvfb-run -a gjs -m "$directory/test/shell/prefs-smoke.js"
for spec in 'ru:Индикаторы' 'de:Indikatoren' 'es:Indicadores' 'pt_BR:Indicadores'; do
  language="${spec%%:*}"
  expected="${spec#*:}"
  timeout --kill-after=5s 30s dbus-run-session -- env LC_ALL=en_US.UTF-8 LANGUAGE="$language" GSETTINGS_BACKEND=memory G_DEBUG=fatal-criticals GDK_BACKEND=x11 GTK_A11Y=none GSK_RENDERER=cairo xvfb-run -a gjs -m "$directory/test/shell/locale-smoke.js" "$directory/src/locale" "$expected"
done
timeout --kill-after=10s 120s dbus-run-session -- env GSETTINGS_BACKEND=memory gnome-shell-test-tool --headless --disable-animations --extension "$archive" "$directory/test/shell/shell-smoke.js"
# Exercise the README's explicit dconf dump/load against distinct original and fork paths.
# All writes are inside this disposable container's private dconf database.
timeout --kill-after=5s 20s dbus-run-session -- env GSETTINGS_BACKEND=dconf GSETTINGS_SCHEMA_DIR="$directory/src/schemas" bash -euo pipefail -c '
  original=/org/gnome/shell/extensions/bitcoin-markets/
  fork=/org/gnome/shell/extensions/market-quotes/
  work="$(mktemp -d)"
  trap '\''rm -rf "$work"'\'' EXIT
  dconf reset -f "$original"
  dconf reset -f "$fork"
  dconf load "$original" <<'\''EOF'\''
[ ]
first-run=false
indicators=["{\"api\":\"kraken\",\"base\":\"BTC\",\"quote\":\"USD\"}", "legacy-invalid-entry"]
EOF
  dconf load "$fork" <<'\''EOF'\''
[ ]
first-run=true
indicators=["fork-backup-fixture"]
EOF
  dconf dump "$original" > "$work/original.before"
  dconf dump "$fork" > "$work/fork.before"
  cp "$work/original.before" "$work/backup.ini"
  cp "$work/fork.before" "$work/fork-backup.ini"
  dconf load "$fork" < "$work/backup.ini"
  dconf dump "$original" > "$work/original.after"
  cmp "$work/original.before" "$work/original.after"
  test "$(gsettings get org.gnome.shell.extensions.market-quotes first-run)" = false
  copied="$(gsettings get org.gnome.shell.extensions.market-quotes indicators)"
  [[ "$copied" == *legacy-invalid-entry* ]]
  [[ "$copied" == *kraken* ]]
  dconf dump "$fork" > "$work/fork.after"
  test -s "$work/fork-backup.ini"
  echo MARKET_QUOTES_SETTINGS_TRANSFER_SMOKE_OK
'
# A second real GNOME Shell launch verifies the copied dconf data remains readable
# after Shell exits and starts again. The candidate and public prior release can share
# a version during development, so this does not claim an in-place version upgrade.
timeout --kill-after=10s 120s dbus-run-session -- env GSETTINGS_BACKEND=dconf bash -euo pipefail -c '
  gnome-shell-test-tool --headless --disable-animations --extension "$1" "$2"
  copied="$(gsettings get org.gnome.shell.extensions.market-quotes indicators)"
  [[ "$copied" == *legacy-invalid-entry* ]]
  [[ "$copied" == *kraken* ]]
  echo MARKET_QUOTES_RESTART_SETTINGS_SMOKE_OK
' _ "$archive" "$directory/test/shell/shell-smoke.js"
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
