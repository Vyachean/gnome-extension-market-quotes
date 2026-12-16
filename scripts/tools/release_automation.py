"""Pure helpers for the guarded release preparation workflows."""
from __future__ import annotations

import json
import re
from pathlib import Path

STABLE = re.compile(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\Z")


def next_version(current: str, bump: str) -> str:
    match = STABLE.fullmatch(current)
    if match is None or bump not in {"patch", "minor", "major"}:
        raise ValueError("Expected a stable SemVer version and patch/minor/major bump")
    major, minor, patch = map(int, match.groups())
    if bump == "major":
        major, minor, patch = major + 1, 0, 0
    elif bump == "minor":
        minor, patch = minor + 1, 0
    else:
        patch += 1
    return f"{major}.{minor}.{patch}"


def update_versions(root: Path, version: str) -> None:
    if STABLE.fullmatch(version) is None:
        raise ValueError("Only stable SemVer versions can be prepared")
    package_path = root / "package.json"
    lock_path = root / "package-lock.json"
    package = json.loads(package_path.read_text(encoding="utf-8"))
    lock = json.loads(lock_path.read_text(encoding="utf-8"))
    if package.get("version") != lock.get("version") or lock.get("version") != lock.get("packages", {}).get("", {}).get("version"):
        raise ValueError("Package and lockfile versions are inconsistent")
    if version <= package["version"]:
        raise ValueError("Prepared version must be monotonic")
    package["version"] = version
    lock["version"] = version
    lock["packages"][""]["version"] = version
    package_path.write_text(json.dumps(package, indent=2) + "\n", encoding="utf-8")
    lock_path.write_text(json.dumps(lock, indent=2) + "\n", encoding="utf-8")


def release_allowed(*, intentional_version_change: bool, ci_success: bool, ci_skipped: bool,
                    tag_exists: bool, release_exists: bool, published: bool,
                    retry: bool = False, source_is_current_master: bool = True) -> bool:
    if not ci_success or ci_skipped or published or not source_is_current_master:
        return False
    if retry:
        return tag_exists and not release_exists
    return intentional_version_change and not tag_exists and not release_exists

