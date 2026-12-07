#!/usr/bin/env python3
"""Install verified Bitcoin Markets release archives for the current GNOME user."""
from __future__ import annotations

import argparse
import contextlib
import fcntl
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import stat
import subprocess
import sys
import tempfile
from typing import Iterator
from urllib.parse import urlsplit
from urllib.request import HTTPRedirectHandler, Request, build_opener
from zipfile import ZipFile

REPO = "Vyachean/gnome-shell-bitcoin-markets"
UUID = "bitcoin-markets@ottoallmendinger.github.com"
ARCHIVE = "gnome-shell-bitcoin-markets.zip"
CHECKSUM = ARCHIVE + ".sha256"
SCHEMA = "org.gnome.shell.extensions.bitcoin-markets"
MARKER = ".bitcoin-markets-release"
MAX_ARCHIVE = 32 * 1024 * 1024
MAX_EXPANDED = 64 * 1024 * 1024
MAX_ENTRIES = 512
MAX_METADATA = 64 * 1024
TAG = re.compile(r"v(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)\.(?:0|[1-9][0-9]*)(?:-[0-9A-Za-z]+(?:[.-][0-9A-Za-z]+)*)?\Z")
REQUIRED = {
    "metadata.json", "extension.js", "prefs.js", "stylesheet.css", "LICENSE",
    "schemas/gschemas.compiled",
    f"schemas/{SCHEMA}.gschema.xml",
}
HOSTS = {"api.github.com", "github.com", "release-assets.githubusercontent.com", "objects.githubusercontent.com"}


def checked_url(url: str) -> str:
    parts = urlsplit(url)
    if parts.scheme != "https" or parts.hostname not in HOSTS or parts.username or parts.password or parts.port not in (None, 443):
        raise ValueError("Unexpected GitHub download URL")
    return url


class GitHubRedirect(HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return super().redirect_request(req, fp, code, msg, headers, checked_url(newurl))


def download(url: str, limit: int) -> bytes:
    request = Request(checked_url(url), headers={"User-Agent": "Bitcoin-Markets-Updater", "Accept": "application/vnd.github+json" if url.startswith("https://api.github.com/") else "application/octet-stream"})
    with build_opener(GitHubRedirect()).open(request, timeout=30) as response:
        content = response.read(limit + 1)
    if len(content) > limit:
        raise ValueError("Download exceeds size limit")
    return content


def tag_value(value: object) -> str:
    if not isinstance(value, str) or len(value) > 100 or TAG.fullmatch(value) is None:
        raise ValueError("Invalid release tag")
    return value


def latest_tag() -> str:
    value = json.loads(download(f"https://api.github.com/repos/{REPO}/releases/latest", 2 * 1024 * 1024))
    if not isinstance(value, dict) or value.get("draft") is not False or value.get("prerelease") is not False:
        raise ValueError("No published stable release found")
    return tag_value(value.get("tag_name"))


def shell_major() -> str:
    version = subprocess.check_output(["gnome-shell", "--version"], text=True, timeout=10)
    match = re.fullmatch(r"GNOME Shell (\d+)(?:\.[^\s]+)?\s*", version)
    if match is None:
        raise ValueError("Cannot determine GNOME Shell version")
    return match.group(1)


def read_limited(path: Path, limit: int) -> bytes:
    with path.open("rb") as stream:
        value = stream.read(limit + 1)
    if len(value) > limit:
        raise ValueError(f"File too large: {path.name}")
    return value


def verify_metadata(raw: bytes, major: str) -> None:
    metadata = json.loads(raw)
    if not isinstance(metadata, dict):
        raise ValueError("Invalid extension metadata")
    if metadata.get("uuid") != UUID or metadata.get("settings-schema") != SCHEMA:
        raise ValueError("Unexpected extension identity")
    versions = metadata.get("shell-version")
    if not isinstance(versions, list) or not all(isinstance(version, str) for version in versions) or major not in versions:
        raise ValueError(f"Archive does not support GNOME Shell {major}")


def safe_entries(archive: ZipFile) -> list:
    entries = archive.infolist()
    if len(entries) > MAX_ENTRIES or sum(info.file_size for info in entries) > MAX_EXPANDED:
        raise ValueError("Archive exceeds extraction limits")
    names = set()
    for info in entries:
        name = info.filename
        parts = PurePosixPath(name)
        kind = stat.S_IFMT(info.external_attr >> 16)
        if (
            not name or name != info.orig_filename or parts.is_absolute()
            or any(part in ("", ".", "..") for part in name.rstrip("/").split("/"))
            or "\\" in name or name in names or MARKER in parts.parts
            or kind not in (0, stat.S_IFREG, stat.S_IFDIR)
            or (kind == stat.S_IFDIR and not info.is_dir())
            or info.flag_bits & 1
        ):
            raise ValueError("Unsafe or duplicate ZIP entry")
        names.add(name)
    if not REQUIRED.issubset(names):
        raise ValueError("Required extension files missing")
    return entries


def stage_archive(content: bytes, checksum: bytes, stage: Path, tag: str, major: str) -> None:
    expected = re.fullmatch(rb"([0-9a-fA-F]{64}) [ *]gnome-shell-bitcoin-markets\.zip\n?", checksum)
    if expected is None or hashlib.sha256(content).hexdigest().encode("ascii") != expected.group(1).lower():
        raise ValueError("Archive SHA256 verification failed")
    from io import BytesIO
    with ZipFile(BytesIO(content)) as archive:
        entries = safe_entries(archive)
        info = archive.getinfo("metadata.json")
        if info.file_size > MAX_METADATA:
            raise ValueError("Metadata too large")
        verify_metadata(archive.read(info), major)
        for info in entries:
            target = stage.joinpath(*PurePosixPath(info.filename).parts)
            if info.is_dir():
                target.mkdir(parents=True, exist_ok=True)
            else:
                target.parent.mkdir(parents=True, exist_ok=True)
                with archive.open(info) as source, target.open("xb") as destination:
                    shutil.copyfileobj(source, destination)
    (stage / MARKER).write_text(tag + "\n", encoding="utf-8")


def require_directory(path: Path) -> None:
    if path.is_symlink() or (path.exists() and not path.is_dir()):
        raise ValueError(f"Unsafe installation path: {path}")


class Installation:
    def __init__(self, data: Path):
        self.extensions = data / "gnome-shell" / "extensions"
        self.current = self.extensions / UUID
        self.state = data / "bitcoin-markets-updater"
        self.previous = self.state / "previous"
        self.pending = self.state / "pending"

    @contextlib.contextmanager
    def locked(self) -> Iterator[None]:
        self.extensions.mkdir(parents=True, exist_ok=True)
        self.state.mkdir(parents=True, exist_ok=True, mode=0o700)
        require_directory(self.extensions)
        require_directory(self.state)
        lock_fd = os.open(self.state / "lock", os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
        with os.fdopen(lock_fd, "w") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX)
            self.recover()
            yield

    def recover(self) -> None:
        for path in (self.current, self.previous, self.pending):
            require_directory(path)
        if not self.pending.exists():
            return
        if not self.current.exists():
            self.pending.rename(self.current)
        else:
            if self.previous.exists():
                shutil.rmtree(self.previous)
            self.pending.rename(self.previous)

    def installed_tag(self) -> str | None:
        marker = self.current / MARKER
        if not marker.is_file():
            return None
        if marker.is_symlink():
            raise ValueError("Unsafe version marker")
        return tag_value(read_limited(marker, 1024).decode("utf-8").strip())

    def replace(self, candidate: Path) -> None:
        if self.pending.exists():
            raise ValueError("Incomplete installation transaction")
        if self.current.exists():
            self.current.rename(self.pending)
        try:
            candidate.rename(self.current)
        except OSError:
            self.recover()
            raise
        self.recover()

    def install(self, content: bytes, checksum: bytes, tag: str, major: str) -> None:
        with tempfile.TemporaryDirectory(prefix="stage-", dir=self.state) as temporary:
            stage = Path(temporary) / "extension"
            stage.mkdir()
            stage_archive(content, checksum, stage, tag, major)
            self.replace(stage)

    def rollback(self, major: str) -> None:
        if not self.previous.exists():
            raise ValueError("No previous installation to restore")
        verify_metadata(read_limited(self.previous / "metadata.json", MAX_METADATA), major)
        self.replace(self.previous)


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    for command in ("install", "update"):
        sub.add_parser(command)
    sub.add_parser("check")
    sub.add_parser("rollback")
    local = sub.add_parser("install-local", help="Install an explicitly downloaded release")
    local.add_argument("archive", type=Path)
    local.add_argument("checksum", type=Path)
    local.add_argument("--tag", required=True)
    args = parser.parse_args()
    if os.geteuid() == 0:
        raise ValueError("Run as the desktop user, never as root")
    data = Path(os.environ.get("XDG_DATA_HOME") or Path.home() / ".local/share")
    if not data.is_absolute():
        raise ValueError("XDG_DATA_HOME must be absolute")
    installation = Installation(data)
    with installation.locked():
        if args.command == "check":
            current = installation.installed_tag() or "unmanaged or not installed"
            print(f"Installed: {current}\nLatest stable: {latest_tag()}")
            return 0
        major = shell_major()
        if args.command == "rollback":
            installation.rollback(major)
        elif args.command == "install-local":
            installation.install(read_limited(args.archive, MAX_ARCHIVE), read_limited(args.checksum, 1024), tag_value(args.tag), major)
        else:
            tag = latest_tag()
            if installation.installed_tag() == tag:
                print(f"Already installed: {tag}")
                return 0
            base = f"https://github.com/{REPO}/releases/download/{tag}/"
            installation.install(download(base + ARCHIVE, MAX_ARCHIVE), download(base + CHECKSUM, 1024), tag, major)
        print("Installation changed. Log out and back in to reload GNOME Shell.")
        print(f"Enable if necessary: gnome-extensions enable {UUID}")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        print(f"Error: {error}", file=sys.stderr)
        raise SystemExit(1) from error
