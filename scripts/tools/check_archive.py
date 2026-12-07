"""Validate the extension archive without installing it."""
import json
import sys
from pathlib import PurePosixPath
from zipfile import ZipFile

REQUIRED = {
    "metadata.json",
    "extension.js",
    "prefs.js",
    "stylesheet.css",
    "schemas/gschemas.compiled",
    "schemas/org.gnome.shell.extensions.bitcoin-markets.gschema.xml",
    "locale/de/LC_MESSAGES/gnome-shell-bitcoin-markets.mo",
    "locale/es/LC_MESSAGES/gnome-shell-bitcoin-markets.mo",
    "locale/pt_BR/LC_MESSAGES/gnome-shell-bitcoin-markets.mo",
    "locale/ru/LC_MESSAGES/gnome-shell-bitcoin-markets.mo",
}

with ZipFile(sys.argv[1]) as archive:
    entries = archive.namelist()
    if len(entries) != len(set(entries)):
        raise SystemExit("Duplicate archive entries")
    for entry in entries:
        path = PurePosixPath(entry)
        if path.is_absolute() or ".." in path.parts:
            raise SystemExit(f"Unsafe archive path: {entry}")
    missing = REQUIRED - set(entries)
    if missing:
        raise SystemExit(f"Missing required entries: {sorted(missing)}")
    corrupt = archive.testzip()
    if corrupt:
        raise SystemExit(f"Corrupt archive entry: {corrupt}")
    metadata = json.loads(archive.read("metadata.json"))
    if metadata["uuid"] != "bitcoin-markets@ottoallmendinger.github.com":
        raise SystemExit("Unexpected extension UUID")
    if metadata["settings-schema"] != "org.gnome.shell.extensions.bitcoin-markets":
        raise SystemExit("Unexpected settings schema")
    if not metadata["shell-version"]:
        raise SystemExit("Missing shell compatibility versions")
    for name in ("extension.js", "prefs.js"):
        if not archive.read(name).strip():
            raise SystemExit(f"Empty entry point: {name}")
print("Archive structure and metadata validated")
