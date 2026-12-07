#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
stage=$(mktemp -d)
trap 'rm -rf -- "$stage"' EXIT
bash scripts/check-translations.sh
cp -R build/src/. "$stage/"
cp src/metadata.json res/stylesheet.css LICENSE "$stage/"
mkdir -p "$stage/schemas" dist
cp res/schemas/*.gschema.xml "$stage/schemas/"
glib-compile-schemas --strict "$stage/schemas"
for po in res/locale/*/*.po; do
  lang=$(basename "$(dirname "$po")")
  dir="$stage/locale/$lang/LC_MESSAGES"
  mkdir -p "$dir"
  msgfmt --check "$po" -o "$dir/gnome-shell-market-quotes.mo"
done
python3 scripts/tools/package.py "$stage" dist/market-quotes.shell-extension.zip
python3 scripts/tools/check_archive.py dist/market-quotes.shell-extension.zip
(cd dist && sha256sum market-quotes.shell-extension.zip > market-quotes.shell-extension.zip.sha256)
