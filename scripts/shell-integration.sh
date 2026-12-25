#!/usr/bin/env bash
# Reproduce the existing CI image and marker checks with a disposable build context.
set -euo pipefail
cd "$(dirname "$0")/.."
command -v docker >/dev/null || { echo 'Docker is required for the isolated GNOME 51 test.' >&2; exit 1; }
test -f dist/market-quotes.shell-extension.zip.sha256 || { echo 'Run npm run build && npm run package first.' >&2; exit 1; }
test -f build/test/shell/shell-smoke.js || { echo 'Run npm run build first.' >&2; exit 1; }
(cd dist && sha256sum -c market-quotes.shell-extension.zip.sha256)
context="$(mktemp -d)"
release="$(mktemp -d)"
trap 'rm -rf "$context" "$release"' EXIT
curl --fail --silent --show-error --location --proto '=https' --proto-redir '=https' --max-time 60 --max-filesize 20971520 \
  https://github.com/Vyachean/gnome-extension-market-quotes/releases/download/v1.1.6/market-quotes.shell-extension.zip \
  -o "$release/market-quotes-v1.1.6.zip"
printf '%s  %s\n' 9315e35dca00466bec810320f6d433dfd3d4b8e7674b04e3adc77bf4b1114366 "$release/market-quotes-v1.1.6.zip" | sha256sum -c -
chmod 0755 "$release"
chmod 0644 "$release/market-quotes-v1.1.6.zip"
cp test/shell/Dockerfile test/shell/entrypoint.sh test/shell/run.sh test/shell/capture-session.sh test/shell/distribution-settings.sh "$context/"
mkdir "$context/compiled"
cp build/test/shell/*.js "$context/compiled/"
chmod 0755 "$context" "$context/compiled"
docker build -t market-quotes-shell-test:local "$context"
mkdir -p test-results
set -o pipefail
docker run --rm --network none -v "$PWD/dist:/input:ro" -v "$release:/release:ro" market-quotes-shell-test:local 2>&1 | tee test-results/shell.log
grep -Fx 'MARKET_QUOTES_PREFS_SMOKE_OK' test-results/shell.log
test "$(grep -Fxc 'MARKET_QUOTES_LOCALE_SMOKE_OK' test-results/shell.log)" -eq 4
grep -Fx 'MARKET_QUOTES_SHELL_SMOKE_OK' test-results/shell.log
grep -F 'MARKET_QUOTES_NATIVE_LIFECYCLE_OK ' test-results/shell.log
grep -Fx 'MARKET_QUOTES_RELEASE_PACKAGE_SMOKE_OK' test-results/shell.log
grep -Fx 'MARKET_QUOTES_DCONF_DISTRIBUTION_SMOKE_OK' test-results/shell.log
