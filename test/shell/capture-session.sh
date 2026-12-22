#!/usr/bin/env bash
set -euo pipefail

# Keep screenshot settings isolated from any dconf state left by earlier runs,
# while allowing Shell and the separately launched preferences process to share
# the same session database.
capture_dconf_dir="$(mktemp -d "${TMPDIR:-/tmp}/market-quotes-capture.XXXXXX")"
chmod 0700 "$capture_dconf_dir"
trap 'rm -rf "$capture_dconf_dir"' EXIT
export XDG_RUNTIME_DIR="$capture_dconf_dir"
export XDG_CONFIG_HOME="$capture_dconf_dir/config"
install -d -m 0700 "$XDG_RUNTIME_DIR/dconf"
install -d -m 0700 "$XDG_CONFIG_HOME/dconf"
printf 'user-db:user\n' > "$capture_dconf_dir/profile"
export DCONF_PROFILE="$capture_dconf_dir/profile"

set_and_verify() {
  local schema="$1" key="$2" value="$3"
  gsettings set "$schema" "$key" "$value"
  local actual
  actual="$(gsettings get "$schema" "$key")"
  printf 'Appearance %s %s actual=%s expected=%s\n' "$schema" "$key" "$actual" "$value"
  [[ "$actual" == "$value" ]]
}

set_and_verify org.gnome.desktop.interface gtk-theme "'Adwaita'"
set_and_verify org.gnome.desktop.interface color-scheme "'prefer-dark'"
set_and_verify org.gnome.desktop.interface enable-animations false
set_and_verify org.gnome.desktop.interface text-scaling-factor 1.0
set_and_verify org.gnome.desktop.background color-shading-type "'solid'"
set_and_verify org.gnome.desktop.background primary-color "'#202124'"
set_and_verify org.gnome.desktop.background picture-uri "''"
set_and_verify org.gnome.desktop.background picture-uri-dark "''"
exec "$@"
