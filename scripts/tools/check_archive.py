"""Validate the extension archive without installing it."""
import json
import sys
import xml.etree.ElementTree as ET
from pathlib import PurePosixPath
from zipfile import ZipFile

REQUIRED = {
    "metadata.json",
    "extension.js",
    "prefs.js",
    "stylesheet.css",
    "schemas/gschemas.compiled",
    "schemas/org.gnome.shell.extensions.bitcoin-markets-vyachean.gschema.xml",
    "locale/de/LC_MESSAGES/gnome-shell-bitcoin-markets-vyachean.mo",
    "locale/es/LC_MESSAGES/gnome-shell-bitcoin-markets-vyachean.mo",
    "locale/pt_BR/LC_MESSAGES/gnome-shell-bitcoin-markets-vyachean.mo",
    "locale/ru/LC_MESSAGES/gnome-shell-bitcoin-markets-vyachean.mo",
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
    if metadata["uuid"] != "bitcoin-markets@vyachean.github.io":
        raise SystemExit("Unexpected extension UUID")
    if metadata["settings-schema"] != "org.gnome.shell.extensions.bitcoin-markets-vyachean":
        raise SystemExit("Unexpected settings schema")
    if metadata["gettext-domain"] != "gnome-shell-bitcoin-markets-vyachean":
        raise SystemExit("Unexpected gettext domain")
    if "schemas/org.gnome.shell.extensions.bitcoin-markets.gschema.xml" in entries:
        raise SystemExit("Upstream schema unexpectedly bundled")
    schema = ET.fromstring(archive.read("schemas/org.gnome.shell.extensions.bitcoin-markets-vyachean.gschema.xml"))
    identities = [(node.get("id"), node.get("path")) for node in schema.findall("schema")]
    if identities != [("org.gnome.shell.extensions.bitcoin-markets-vyachean", "/org/gnome/shell/extensions/bitcoin-markets-vyachean/")]:
        raise SystemExit("Unexpected settings schema identity or path")
    if not metadata["shell-version"]:
        raise SystemExit("Missing shell compatibility versions")
    for name in ("extension.js", "prefs.js"):
        if not archive.read(name).strip():
            raise SystemExit(f"Empty entry point: {name}")
print("Archive structure and metadata validated")
