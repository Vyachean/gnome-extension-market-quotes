#!/usr/bin/env bash
# Reproduce the existing CI image and marker checks with a disposable build context.
set -euo pipefail
cd "$(dirname "$0")/.."
command -v docker >/dev/null || { echo 'Docker is required for the isolated GNOME 51 test.' >&2; exit 1; }
test -f dist/market-quotes.shell-extension.zip.sha256 || { echo 'Run npm run build && npm run package first.' >&2; exit 1; }
test -f build/test/shell/shell-smoke.js || { echo 'Run npm run build first.' >&2; exit 1; }
(cd dist && sha256sum -c market-quotes.shell-extension.zip.sha256)
context="$(mktemp -d)"
trap 'rm -rf "$context"' EXIT
cp test/shell/Dockerfile test/shell/entrypoint.sh test/shell/run.sh "$context/"
mkdir "$context/compiled"
cp build/test/shell/*.js "$context/compiled/"
docker build -t market-quotes-shell-test:local "$context"
mkdir -p test-results
set -o pipefail
docker run --rm --network none -v "$PWD/dist:/input:ro" market-quotes-shell-test:local 2>&1 | tee test-results/shell.log
grep -Fx 'MARKET_QUOTES_PREFS_SMOKE_OK' test-results/shell.log
test "$(grep -Fxc 'MARKET_QUOTES_LOCALE_SMOKE_OK' test-results/shell.log)" -eq 4
grep -Fx 'MARKET_QUOTES_SHELL_SMOKE_OK' test-results/shell.log
