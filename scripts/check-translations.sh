#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
temp=$(mktemp -d)
trap 'rm -rf -- "$temp"' EXIT
find build/src -name '*.js' -type f | LC_ALL=C sort > "$temp/sources"
xgettext --language=JavaScript --from-code=UTF-8 --keyword= --keyword=_ --keyword=translate --keyword=gettext --sort-output --no-location --files-from="$temp/sources" --output="$temp/messages.pot"
# Both directions: new strings must be catalogued and removed strings must not linger.
msgcmp --use-untranslated res/locale/gnome-shell-bitcoin-markets.pot "$temp/messages.pot"
msgcmp --use-untranslated "$temp/messages.pot" res/locale/gnome-shell-bitcoin-markets.pot
for language in de es pt_BR ru; do
  po="res/locale/$language/$language.po"
  msgcmp "$po" "$temp/messages.pot"
  msgcmp --use-untranslated "$temp/messages.pot" "$po"
  msgfmt --check "$po" -o "$temp/$language.mo"
done
echo "Translation catalogs complete: de es pt_BR ru"
