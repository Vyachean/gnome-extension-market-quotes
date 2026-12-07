#!/usr/bin/env bash
set -euo pipefail
[[ "$(id -u)" == 1000 ]]
version="$(gnome-shell --version)"
echo "$version"
[[ "$version" =~ ^GNOME\ Shell\ 51([.]|$) ]]
archive=/input/gnome-shell-bitcoin-markets.zip
test -f "$archive"
directory="$(mktemp -d)"
trap 'rm -rf "$directory"' EXIT
unzip -q "$archive" -d "$directory"
timeout --kill-after=5s 45s dbus-run-session -- env LC_ALL=C.UTF-8 GSETTINGS_BACKEND=memory G_DEBUG=fatal-criticals GDK_BACKEND=x11 GTK_A11Y=none GSK_RENDERER=cairo xvfb-run -a gjs -m /opt/bitcoin-test/prefs-smoke.js "$directory"
timeout --kill-after=10s 120s dbus-run-session -- env GSETTINGS_BACKEND=memory gnome-shell-test-tool --headless --disable-animations --extension "$archive" /opt/bitcoin-test/shell-smoke.js
