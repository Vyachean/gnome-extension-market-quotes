#!/usr/bin/env bash
# Report local prerequisites, or show relevant lines from an existing test log.
set -euo pipefail
if (( $# > 1 )); then echo "Usage: $0 [shell-log]" >&2; exit 2; fi
if (( $# == 1 )); then
  test -r "$1" || { echo "Cannot read log: $1" >&2; exit 1; }
  if ! grep -Ei 'market.quotes|error|warning|critical|failed|timeout' -- "$1"; then
    echo 'No matching lines; inspect the complete log for context.'
  fi
  exit 0
fi
for tool in node npm gjs gnome-shell docker dbus-run-session glib-compile-schemas xgettext zip unzip; do
  if command -v "$tool" >/dev/null 2>&1; then
    printf '%-22s %s\n' "$tool" "$(command -v "$tool")"
  else
    printf '%-22s unavailable\n' "$tool"
  fi
done
for tool in node gjs gnome-shell; do
  if command -v "$tool" >/dev/null 2>&1; then "$tool" --version; fi
done
