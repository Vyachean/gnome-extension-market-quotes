#!/usr/bin/env bash
set -euo pipefail
report_failure() {
  local status="$1"
  printf 'distribution-settings failed at line %s: %s (status %s)\n' "$LINENO" "$BASH_COMMAND" "$status" >&2
  for log in "$profile"/evidence/*.log; do
    [[ -f "$log" ]] || continue
    printf '\n--- %s ---\n' "$log" >&2
    tail -n 80 "$log" >&2
  done
}
trap 'status=$?; report_failure "$status"' ERR

candidate=/input/market-quotes.shell-extension.zip
prior=/release/market-quotes-v1.1.6.zip
fixture=/opt/bitcoin-test/compiled/distribution-settings-smoke.js
profile=
test -f "$candidate"
test -f "$prior"
test -f "$fixture"
python3 - "$prior" <<'PY'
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

profile="$(mktemp -d)"
trap 'rm -rf "$profile"' EXIT
export XDG_DATA_HOME="$profile/data"
export XDG_CONFIG_HOME="$profile/config"
export XDG_CACHE_HOME="$profile/cache"
export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/1000}"
export GSETTINGS_BACKEND=dconf
export DCONF_PROFILE="$profile/dconf-profile"
export GSETTINGS_SCHEMA_DIR=/opt/bitcoin-test/schemas
install -d -m 0700 "$XDG_DATA_HOME" "$XDG_CONFIG_HOME" "$XDG_CACHE_HOME"
printf 'user-db:user\n' > "$DCONF_PROFILE"

uuid=market-quotes@vyachean.github.io
schema=org.gnome.shell.extensions.market-quotes
original=/org/gnome/shell/extensions/bitcoin-markets/
fork=/org/gnome/shell/extensions/market-quotes/
settings_dir="$XDG_DATA_HOME/gnome-shell/extensions/$uuid"
mkdir -p "$profile/evidence"

archive_hash() {
  unzip -p "$1" extension.js | sha256sum | cut -d' ' -f1
}

install_archive() {
  local archive="$1" force="$2" reported
  if [[ "$force" == yes ]]; then
    reported="$(gnome-extensions install --force --print-uuid "$archive")"
  else
    reported="$(gnome-extensions install --print-uuid "$archive")"
  fi
  [[ "$reported" == "$uuid" ]]
  export GSETTINGS_SCHEMA_DIR="$settings_dir/schemas"
  test -f "$GSETTINGS_SCHEMA_DIR/gschemas.compiled"
  gsettings set org.gnome.shell enabled-extensions "['$uuid']"
}

launch_and_assert() {
  local name="$1" hash="$2"
  printf 'Launching Shell for %s (%s)\n' "$name" "$hash"
  export MARKET_QUOTES_EXPECTED_HASH="$hash"
  timeout --kill-after=5s 45s gnome-shell --headless --virtual-monitor 1280x720 \
    --wayland-display "market-quotes-$name" --automation-script "$fixture"
  grep -Fx "MARKET_QUOTES_DCONF_SHELL_OK $uuid 116 $hash" "$profile/evidence/$name.log"
}

# Root group syntax mirrors dconf dump output; loaded below the two extension paths.
dconf load "$original" <<'EOF'
[/]
first-run=false
indicators=["{\"api\":\"coinbase\",\"coin\":\"BTC\",\"currency\":\"GEL\",\"show_base_currency\":true}", "legacy-invalid-entry"]
EOF
dconf load "$fork" <<'EOF'
[/]
first-run=true
indicators=["fork-backup-fixture"]
EOF
dconf dump "$original" > "$profile/evidence/original.before"
dconf dump "$fork" > "$profile/evidence/fork.before"
cp "$profile/evidence/original.before" "$profile/evidence/backup.ini"
cp "$profile/evidence/fork.before" "$profile/evidence/fork-backup.ini"
dconf load "$fork" < "$profile/evidence/backup.ini"
cmp "$profile/evidence/original.before" <(dconf dump "$original")
test "$(gsettings get "$schema" first-run)" = false
raw="$(gsettings get "$schema" indicators)"
[[ "$raw" == *legacy-invalid-entry* && "$raw" == *show_base_currency* ]]
install_archive "$prior" no
prior_hash="$(archive_hash "$prior")"
launch_and_assert original "$prior_hash" > "$profile/evidence/original.log" 2>&1
dconf dump "$original" > "$profile/evidence/original.after"
dconf dump "$fork" > "$profile/evidence/fork.after-original"
cmp "$profile/evidence/original.before" "$profile/evidence/original.after"
cmp "$profile/evidence/backup.ini" "$profile/evidence/fork.after-original"

install_archive "$candidate" yes
candidate_hash="$(archive_hash "$candidate")"
launch_and_assert candidate "$candidate_hash" > "$profile/evidence/candidate.log" 2>&1
dconf dump "$original" > "$profile/evidence/original.after-candidate"
dconf dump "$fork" > "$profile/evidence/fork.after-candidate"
cmp "$profile/evidence/original.before" "$profile/evidence/original.after-candidate"
cmp "$profile/evidence/backup.ini" "$profile/evidence/fork.after-candidate"

install_archive "$prior" yes
launch_and_assert rollback "$prior_hash" > "$profile/evidence/rollback.log" 2>&1
dconf dump "$original" > "$profile/evidence/original.after-rollback"
dconf dump "$fork" > "$profile/evidence/fork.after-rollback"
cmp "$profile/evidence/original.before" "$profile/evidence/original.after-rollback"
cmp "$profile/evidence/backup.ini" "$profile/evidence/fork.after-rollback"
echo MARKET_QUOTES_SETTINGS_TRANSFER_SMOKE_OK
echo MARKET_QUOTES_RESTART_SETTINGS_SMOKE_OK
echo MARKET_QUOTES_DCONF_DISTRIBUTION_SMOKE_OK
