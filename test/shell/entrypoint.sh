#!/usr/bin/env bash
set -euo pipefail
install -d -m 0755 /run/dbus
dbus-uuidgen --ensure=/etc/machine-id
dbus-daemon --system --fork --nopidfile
export DBUS_SYSTEM_BUS_ADDRESS=unix:path=/run/dbus/system_bus_socket
# Only in the disposable container: use Shell's fallback instead of logind.
[[ "$(cat /proc/1/comm)" != systemd ]]
if [[ -d /run/systemd/seats ]]; then
  rmdir /run/systemd/seats
fi
exec runuser -u shelltest -- bash /opt/bitcoin-test/run.sh
