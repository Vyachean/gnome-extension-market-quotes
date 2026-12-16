import json
import tempfile
import unittest
from pathlib import Path

from release_automation import next_version, release_allowed, update_versions


class ReleaseAutomationTests(unittest.TestCase):
    def test_bumps_and_rejects_invalid_or_prerelease(self):
        self.assertEqual(next_version("1.2.3", "patch"), "1.2.4")
        self.assertEqual(next_version("1.2.3", "minor"), "1.3.0")
        self.assertEqual(next_version("1.2.3", "major"), "2.0.0")
        for version, bump in (("01.2.3", "patch"), ("1.2.3-rc.1", "patch"), ("1.2.3", "foo")):
            with self.assertRaises(ValueError):
                next_version(version, bump)

    def test_updates_only_version_fields_and_rejects_stale(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            pkg = {"version": "1.0.0", "x": 5}
            lock = {"version": "1.0.0", "packages": {"": {"version": "1.0.0"}, "dep": {"version": "4.2.0"}}}
            (root / "package.json").write_text(json.dumps(pkg))
            (root / "package-lock.json").write_text(json.dumps(lock))
            update_versions(root, "1.1.0")
            updated = json.loads((root / "package-lock.json").read_text())
            self.assertEqual(updated["packages"]["dep"], {"version": "4.2.0"})
            with self.assertRaises(ValueError):
                update_versions(root, "1.1.0")

    def test_gates_cover_noop_failures_retries_and_draft_only(self):
        base = dict(ci_success=True, ci_skipped=False, tag_exists=False, release_exists=False, published=False)
        self.assertTrue(release_allowed(**base, intentional_version_change=True))
        self.assertFalse(release_allowed(**base, intentional_version_change=False))
        self.assertFalse(release_allowed(**{**base, "ci_success": False}, intentional_version_change=True))
        self.assertFalse(release_allowed(**{**base, "ci_skipped": True}, intentional_version_change=True))
        self.assertFalse(release_allowed(**{**base, "published": True}, intentional_version_change=True))
        self.assertFalse(release_allowed(**{**base, "release_exists": True}, intentional_version_change=True))
        self.assertFalse(release_allowed(**base, intentional_version_change=True, source_is_current_master=False))
        self.assertTrue(release_allowed(**{**base, "tag_exists": True}, intentional_version_change=False, retry=True))
        self.assertFalse(release_allowed(**{**base, "tag_exists": True}, intentional_version_change=False))


if __name__ == "__main__":
    unittest.main()
