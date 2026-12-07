"""Validate release identity without executing project dependencies."""
import json
import re
import sys
from pathlib import Path

VERSION = re.compile(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)(-[0-9A-Za-z]+([.-][0-9A-Za-z]+)*)?")


def verify(package, lock, metadata, tag=None):
    version = package.get("version")
    if not isinstance(version, str) or not VERSION.fullmatch(version):
        raise ValueError("Invalid package version")
    if lock.get("version") != version or lock.get("packages", {}).get("", {}).get("version") != version:
        raise ValueError("Package and lockfile versions differ")
    if tag is not None and tag != f"v{version}":
        raise ValueError("Tag and package version differ")
    if "version" in metadata and (type(metadata["version"]) is not int or metadata["version"] <= 0):
        raise ValueError("GNOME metadata version must be a positive integer")


def main():
    root = Path(__file__).resolve().parents[2]
    package, lock, metadata = (
        json.loads((root / path).read_text(encoding="utf-8"))
        for path in ("package.json", "package-lock.json", "src/metadata.json")
    )
    if len(sys.argv) > 2:
        raise SystemExit("Usage: check_version.py [release-tag]")
    try:
        verify(package, lock, metadata, sys.argv[1] if len(sys.argv) == 2 else None)
    except ValueError as error:
        raise SystemExit(str(error)) from error
    print("Version identity validated")


if __name__ == "__main__":
    main()
