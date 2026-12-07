"""Offline tests for the release installer. No real GNOME settings are changed."""
from __future__ import annotations

import hashlib
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from zipfile import ZipFile

SPEC = importlib.util.spec_from_file_location("updater", Path(__file__).resolve().parents[1] / "bitcoin-markets-update.py")
assert SPEC is not None and SPEC.loader is not None
updater = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(updater)


def fixture(label: str, extra: str | None = None, major: str = "51") -> tuple[bytes, bytes]:
    buffer = io.BytesIO()
    with ZipFile(buffer, "w") as archive:
        for name in sorted(updater.REQUIRED):
            if name == "metadata.json":
                archive.writestr(name, json.dumps({"uuid": updater.UUID, "settings-schema": updater.SCHEMA, "shell-version": [major]}))
            else:
                archive.writestr(name, label)
        if extra:
            archive.writestr(extra, "unexpected")
    data = buffer.getvalue()
    return data, (hashlib.sha256(data).hexdigest() + "  " + updater.ARCHIVE + "\n").encode()


class InstallerTests(unittest.TestCase):
    def test_update_and_rollback(self):
        with tempfile.TemporaryDirectory() as temp:
            installation = updater.Installation(Path(temp))
            with installation.locked():
                installation.install(*fixture("one"), "v1.0.0", "51")
                self.assertEqual(installation.installed_tag(), "v1.0.0")
                installation.install(*fixture("two"), "v1.1.0", "51")
                self.assertEqual(installation.installed_tag(), "v1.1.0")
                installation.rollback("51")
                self.assertEqual(installation.installed_tag(), "v1.0.0")
                self.assertEqual((installation.current / "extension.js").read_text(), "one")
                installation.rollback("51")
                self.assertEqual(installation.installed_tag(), "v1.1.0")

    def test_invalid_archive_preserves_existing(self):
        with tempfile.TemporaryDirectory() as temp:
            installation = updater.Installation(Path(temp))
            with installation.locked():
                installation.install(*fixture("one"), "v1.0.0", "51")
                data, checksum = fixture("two")
                for invalid in [(data, b"invalid"), fixture("two", "../escape"), fixture("two", major="50")]:
                    with self.assertRaises(ValueError):
                        installation.install(*invalid, "v1.1.0", "51")
                    self.assertEqual(installation.installed_tag(), "v1.0.0")
                self.assertFalse(installation.previous.exists())

    def test_interrupted_transaction_recovers(self):
        with tempfile.TemporaryDirectory() as temp:
            installation = updater.Installation(Path(temp))
            with installation.locked():
                installation.install(*fixture("one"), "v1.0.0", "51")
                installation.current.rename(installation.pending)
            with installation.locked():
                self.assertEqual(installation.installed_tag(), "v1.0.0")
                self.assertFalse(installation.pending.exists())

    def test_rejects_untrusted_download_urls_and_tags(self):
        for url in ("http://github.com/", "https://github.com.evil.test/", "https://user@github.com/"):
            with self.assertRaises(ValueError):
                updater.checked_url(url)
        for tag in ("../v1.0.0", "v1.0", "v1.0.0/other"):
            with self.assertRaises(ValueError):
                updater.tag_value(tag)


if __name__ == "__main__":
    unittest.main()
