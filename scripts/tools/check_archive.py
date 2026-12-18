"""Verify the exact release layout and Extstream-compatible ZIP bounds."""
import json
import stat
import sys
import xml.etree.ElementTree as ET
from pathlib import Path, PurePosixPath
from zipfile import ZIP_DEFLATED, ZIP_STORED, ZipFile

SCHEMA = "org.gnome.shell.extensions.market-quotes"
DOMAIN = "gnome-shell-market-quotes"
UUID = "market-quotes@vyachean.github.io"
SOURCE = Path(__file__).resolve().parents[2] / "src"
EXPECTED = {
    "LICENSE", "metadata.json", "stylesheet.css", "schemas/gschemas.compiled",
    f"schemas/{SCHEMA}.gschema.xml",
}
EXPECTED.update(
    path.relative_to(SOURCE).with_suffix(".js").as_posix()
    for path in SOURCE.rglob("*.ts") if not path.name.endswith(".d.ts")
)
EXPECTED.update(f"locale/{lang}/LC_MESSAGES/{DOMAIN}.mo" for lang in ("de", "es", "pt_BR", "ru"))
path = Path(sys.argv[1])
if path.stat().st_size > 32 * 1024 * 1024:
    raise SystemExit("Archive exceeds compressed size limit")
with ZipFile(path) as archive:
    entries = archive.infolist()
    names = [entry.filename for entry in entries]
    if len(names) != len(set(names)) or set(names) != EXPECTED:
        raise SystemExit(f"Unexpected release layout; missing={sorted(EXPECTED - set(names))}; extra={sorted(set(names) - EXPECTED)}")
    if len(entries) > 4096 or sum(entry.file_size for entry in entries) > 128 * 1024 * 1024:
        raise SystemExit("Archive exceeds extraction limits")
    for entry in entries:
        name = entry.filename
        path = PurePosixPath(name)
        mode = entry.external_attr >> 16
        if (
            path.is_absolute() or ".." in path.parts or name != path.as_posix()
            or stat.S_IFMT(mode) != stat.S_IFREG or mode & 0o7777 != 0o644
            or entry.flag_bits & 1 or entry.compress_type not in (ZIP_STORED, ZIP_DEFLATED)
        ):
            raise SystemExit(f"Unsafe archive entry: {name}")
        if entry.file_size == 0:
            raise SystemExit(f"Empty archive entry: {name}")
    if archive.testzip() is not None:
        raise SystemExit("Corrupt archive")
    if archive.getinfo("metadata.json").file_size > 64 * 1024:
        raise SystemExit("Metadata exceeds size limit")
    metadata = json.loads(archive.read("metadata.json"))
    package = json.loads((SOURCE.parent.parent / "package.json").read_text(encoding="utf-8"))
    if not isinstance(metadata, dict) or metadata.get("uuid") != UUID or metadata.get("settings-schema") != SCHEMA or metadata.get("gettext-domain") != DOMAIN or metadata.get("shell-version") != ["51"]:
        raise SystemExit("Unexpected extension identity or compatibility")
    for field in ("name", "description"):
        value = metadata.get(field)
        if not isinstance(value, str) or not value.strip():
            raise SystemExit(f"Missing metadata field: {field}")
    if metadata.get("version-name") != package.get("version"):
        raise SystemExit("Packaged version-name does not match package.json version")
    schema = ET.fromstring(archive.read(f"schemas/{SCHEMA}.gschema.xml"))
    identities = [(node.get("id"), node.get("path")) for node in schema.findall("schema")]
    if identities != [(SCHEMA, "/org/gnome/shell/extensions/market-quotes/")]:
        raise SystemExit("Unexpected settings schema identity or path")
print("Archive structure, exact runtime contents and metadata validated")
