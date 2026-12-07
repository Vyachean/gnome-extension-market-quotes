"""Build deterministic extension ZIP from an isolated staging directory."""
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import stat
import sys

stage, output = map(Path, sys.argv[1:])
files = sorted(path for path in stage.rglob("*") if path.is_file())
with ZipFile(output, "w") as archive:
    for path in files:
        if path.is_symlink():
            raise SystemExit(f"Unexpected symlink: {path}")
        name = path.relative_to(stage).as_posix()
        if not name.endswith((".js", ".json", ".css", ".xml", ".compiled", ".mo")) and name != "LICENSE":
            raise SystemExit(f"Unexpected staged file: {name}")
        info = ZipInfo(name, (1980, 1, 1, 0, 0, 0))
        info.create_system = 3
        info.external_attr = (stat.S_IFREG | 0o644) << 16
        archive.writestr(info, path.read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=9)
