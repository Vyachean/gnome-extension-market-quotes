import json
import subprocess
import tempfile
import unittest
from pathlib import Path

from release_automation import next_version, release_action, update_versions, validate_sha, version_tuple


class ReleaseAutomationTests(unittest.TestCase):
    def test_bumps_and_rejects_invalid_or_prerelease(self):
        self.assertEqual(next_version("1.2.3", "patch"), "1.2.4")
        self.assertEqual(next_version("1.2.3", "minor"), "1.3.0")
        self.assertEqual(next_version("1.2.3", "major"), "2.0.0")
        for version, bump in (("01.2.3", "patch"), ("1.2.3-rc.1", "patch"), ("1.2.3", "foo")):
            with self.assertRaises(ValueError):
                next_version(version, bump)

    def test_sha_is_full_lowercase_commit_sha(self):
        self.assertEqual(validate_sha("a" * 40), "a" * 40)
        for sha in ("a" * 39, "a" * 41, "A" * 40, "z" * 40, ""):
            with self.assertRaises(ValueError):
                validate_sha(sha)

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

    def test_workflow_gate_noop_retry_partial_failures_and_immutable_states(self):
        common = dict(retry=False, tag_exists=False, tag_sha_matches=False, release_state="absent", ci_success=True, source_is_current_master=True)
        self.assertEqual(release_action(old_version="1.2.3", version="1.2.3", **common), "noop")
        self.assertEqual(release_action(old_version="1.2.3", version="1.2.4", **common), "prepare")
        # Pre-tag, tag-only, and draft/asset-upload retries all remain recoverable.
        for tag_exists, tag_match, release_state in ((False, False, "absent"), (True, True, "absent"), (True, True, "draft")):
            self.assertEqual(release_action(old_version=None, version="1.2.4", retry=True, tag_exists=tag_exists, tag_sha_matches=tag_match, release_state=release_state, ci_success=True, source_is_current_master=True), "retry")
        bad = [
            dict(version="1.2.2", retry=False, tag_exists=False, tag_sha_matches=False, release_state="absent", ci_success=True, source_is_current_master=True),
            dict(version="1.2.4", retry=False, tag_exists=False, tag_sha_matches=False, release_state="error", ci_success=True, source_is_current_master=True),
            dict(version="1.2.4", retry=False, tag_exists=False, tag_sha_matches=False, release_state="published", ci_success=True, source_is_current_master=True),
            dict(version="1.2.4", retry=False, tag_exists=True, tag_sha_matches=False, release_state="absent", ci_success=True, source_is_current_master=True),
            dict(version="1.2.4", retry=True, tag_exists=True, tag_sha_matches=False, release_state="draft", ci_success=True, source_is_current_master=True),
            dict(version="1.2.4", retry=True, tag_exists=False, tag_sha_matches=False, release_state="published", ci_success=True, source_is_current_master=True),
            dict(version="1.2.4", retry=False, tag_exists=False, tag_sha_matches=False, release_state="absent", ci_success=False, source_is_current_master=True),
            dict(version="1.2.4", retry=False, tag_exists=False, tag_sha_matches=False, release_state="absent", ci_success=True, source_is_current_master=False),
        ]
        for case in bad:
            case.setdefault("old_version", "1.2.3")
            with self.assertRaises(ValueError, msg=str(case)):
                release_action(**case)

    def test_version_only_check_is_enforced_by_release_workflow_gate(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            subprocess.run(["git", "init", "-q", str(root)], check=True)
            subprocess.run(["git", "-C", str(root), "config", "user.email", "test@example.invalid"], check=True)
            subprocess.run(["git", "-C", str(root), "config", "user.name", "test"], check=True)
            (root / "package.json").write_text('{"version":"1.0.0","name":"x"}\n')
            (root / "package-lock.json").write_text('{"version":"1.0.0","packages":{"":{"version":"1.0.0"}}}\n')
            subprocess.run(["git", "-C", str(root), "add", "."], check=True)
            subprocess.run(["git", "-C", str(root), "commit", "-qm", "before"], check=True)
            before = subprocess.check_output(["git", "-C", str(root), "rev-parse", "HEAD"], text=True).strip()
            (root / "package.json").write_text('{"version":"1.0.1","name":"x"}\n')
            (root / "package-lock.json").write_text('{"version":"1.0.1","packages":{"":{"version":"1.0.1"}}}\n')
            subprocess.run(["git", "-C", str(root), "add", "."], check=True)
            subprocess.run(["git", "-C", str(root), "commit", "-qm", "version"], check=True)
            after = subprocess.check_output(["git", "-C", str(root), "rev-parse", "HEAD"], text=True).strip()
            # Exercise the same CLI command used in release.yml.
            script = Path(__file__).with_name("release_automation.py")
            subprocess.run(["python3", str(script), "verify-version-only", before, after], cwd=root, check=True)
            (root / "package.json").write_text('{"version":"1.0.1","name":"edited"}\n')
            subprocess.run(["git", "-C", str(root), "add", "."], check=True)
            subprocess.run(["git", "-C", str(root), "commit", "-qm", "manual edit"], check=True)
            edited = subprocess.check_output(["git", "-C", str(root), "rev-parse", "HEAD"], text=True).strip()
            with self.assertRaises(subprocess.CalledProcessError):
                subprocess.run(["python3", str(script), "verify-version-only", before, edited], cwd=root, check=True, capture_output=True)

    def test_workflow_source_sha_is_explicit(self):
        ci = Path(".github/workflows/ci.yml").read_text()
        release = Path(".github/workflows/release.yml").read_text()
        self.assertIn("source_sha:", ci)
        self.assertIn("ref: ${{ needs.source.outputs.sha }}", ci)
        self.assertIn("with:\n      source_sha: ${{ needs.input.outputs.sha }}", release)
        self.assertIn("from scripts.tools.release_automation import release_action", release)
        self.assertIn("verify-version-only", release)
        self.assertIn("gh api -i", release)
        prepare = Path(".github/workflows/prepare-version.yml").read_text()
        self.assertIn("gh auth setup-git", prepare)
        self.assertIn("--base master --json headRefName", prepare)


if __name__ == "__main__":
    unittest.main()
