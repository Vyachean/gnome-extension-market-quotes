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
  msgfmt --check "$po" -o "$dir/gnome-shell-bitcoin-markets-vyachean.mo"
done
python3 scripts/tools/package.py "$stage" dist/gnome-shell-bitcoin-markets.zip
python3 scripts/tools/check_archive.py dist/gnome-shell-bitcoin-markets.zip
(cd dist && sha256sum gnome-shell-bitcoin-markets.zip > gnome-shell-bitcoin-markets.zip.sha256)
