import json
import os
import stat
import subprocess
import tempfile
import unittest
from unittest import mock
from pathlib import Path

from release_automation import next_version, publish_release, release_action, update_versions, validate_sha, verify_tag_mutation, version_tuple


class ReleaseAutomationTests(unittest.TestCase):
    def test_invoked_release_cli_uses_paginated_exact_lookup_and_refuses_published_mutation(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            log = root / "calls"
            state = root / "state.json"
            state.write_text(json.dumps([[{"id": 7, "tag_name": "v1.2.4", "draft": True}], []]))
            gh = root / "gh"
            gh.write_text("""#!/usr/bin/env python3
import json, os, pathlib, sys
log=pathlib.Path(os.environ['GH_LOG']); log.open('a').write(json.dumps(sys.argv[1:])+'\\n')
if sys.argv[1:3] == ['api','--paginate']:
 print(pathlib.Path(os.environ['GH_STATE']).read_text()); raise SystemExit
if sys.argv[1:3] == ['release','create']:
 pathlib.Path(os.environ['GH_STATE']).write_text(json.dumps([[{'id':8,'tag_name':sys.argv[3],'draft':True}]])); raise SystemExit
if sys.argv[1:3] == ['release','upload']: raise SystemExit(0)
raise SystemExit('unexpected gh command: '+repr(sys.argv[1:]))
""")
            gh.chmod(gh.stat().st_mode | stat.S_IXUSR)
            env = dict(os.environ, PATH=f"{root}:{os.environ['PATH']}", GH_LOG=str(log), GH_STATE=str(state))
            script = Path(__file__).with_name("release_automation.py")
            common = ["python3", str(script)]
            lookup = subprocess.run([*common, "lookup-release", "owner/repo", "v1.2.4"], env=env, text=True, capture_output=True)
            self.assertEqual((lookup.returncode, lookup.stdout.strip()), (0, "draft"))
            resume = subprocess.run([*common, "resume-release", "owner/repo", "v1.2.4", "retry", "one.zip"], env=env, text=True, capture_output=True)
            self.assertEqual(resume.returncode, 0, resume.stderr)
            calls = [json.loads(line) for line in log.read_text().splitlines()]
            self.assertEqual(sum(call[:2] == ["api", "--paginate"] for call in calls), 3)
            self.assertEqual(calls[-1], ["release", "upload", "v1.2.4", "one.zip", "--clobber"])
            state.write_text(json.dumps([[{"id": 7, "tag_name": "v1.2.4", "draft": False}]]))
            failed = subprocess.run([*common, "resume-release", "owner/repo", "v1.2.4", "retry", "one.zip"], env=env, text=True, capture_output=True)
            self.assertNotEqual(failed.returncode, 0)
            self.assertEqual(len(log.read_text().splitlines()), 5)

    def test_invoked_release_cli_creates_missing_draft_then_uploads(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            log, state = root / "calls", root / "state.json"
            state.write_text("[[]]")
            gh = root / "gh"
            gh.write_text("""#!/usr/bin/env python3
import json, os, pathlib, sys
pathlib.Path(os.environ['GH_LOG']).open('a').write(json.dumps(sys.argv[1:])+'\\n')
if sys.argv[1:3] == ['api','--paginate']:
 print(pathlib.Path(os.environ['GH_STATE']).read_text()); raise SystemExit
if sys.argv[1:3] == ['release','create']:
 pathlib.Path(os.environ['GH_STATE']).write_text(json.dumps([[{'id':8,'tag_name':sys.argv[3],'draft':True}]])); raise SystemExit
if sys.argv[1:3] == ['release','upload']: raise SystemExit(0)
raise SystemExit('unexpected gh command')
""")
            gh.chmod(gh.stat().st_mode | stat.S_IXUSR)
            env = dict(os.environ, PATH=f"{root}:{os.environ['PATH']}", GH_LOG=str(log), GH_STATE=str(state))
            script = Path(__file__).with_name("release_automation.py")
            result = subprocess.run(["python3", str(script), "resume-release", "owner/repo", "v1.2.4", "prepare", "zip", "sha"], env=env, text=True, capture_output=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            calls = [json.loads(line) for line in log.read_text().splitlines()]
            self.assertEqual(calls[1][:4], ["release", "create", "v1.2.4", "--verify-tag"])
            self.assertEqual(calls[-1], ["release", "upload", "v1.2.4", "zip", "sha", "--clobber"])

    def test_release_lookup_rejects_duplicates_and_bad_records(self):
        with mock.patch("release_automation.subprocess.check_output", return_value=json.dumps([[{"id": 1, "tag_name": "v1.2.4", "draft": True}], [{"id": 2, "tag_name": "v1.2.4", "draft": True}]])):
            from release_automation import exact_release
            with self.assertRaises(ValueError): exact_release("owner/repo", "v1.2.4")
        with mock.patch("release_automation.subprocess.check_output", return_value=json.dumps([[{"id": "1", "tag_name": "v9.9.9", "draft": False}]])):
            with self.assertRaises(ValueError): exact_release("owner/repo", "v1.2.4")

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

    def test_immediate_tag_mutation_gate_restores_prepare_equality_and_retry_monotonicity(self):
        sha = "a" * 40
        advanced_master = "b" * 40
        with self.assertRaisesRegex(ValueError, "Master advanced"):
            verify_tag_mutation(action="prepare", sha=sha, master_sha=advanced_master,
                                stable_tags=["v1.2.3"], tag="v1.2.4")
        # Historical retry is allowed after master advances, provided the stable tag
        # ordering is still valid at the last gate before the push.
        verify_tag_mutation(action="retry", sha=sha, master_sha=advanced_master,
                            stable_tags=["v1.2.3"], tag="v1.2.4")
        with self.assertRaisesRegex(ValueError, "exceed every existing stable tag"):
            verify_tag_mutation(action="retry", sha=sha, master_sha=advanced_master,
                                stable_tags=["v1.2.3", "v1.2.5"], tag="v1.2.4")

    def test_tag_workflow_runs_mutation_gate_directly_before_push(self):
        workflow = Path(".github/workflows/release.yml").read_text()
        block = workflow.split("- name: Create or verify immutable tag", 1)[1].split("- name: Create or resume draft", 1)[0]
        self.assertIn("verify_tag_mutation", block)
        self.assertLess(block.index("verify_tag_mutation"), block.index('git push origin "$SHA:refs/tags/$TAG"'))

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

    def test_publish_requires_exact_draft_assets_and_is_idempotently_guarded(self):
        assets = [
            {"name": "extension.zip", "digest": "sha256:" + "a" * 64},
            {"name": "extension.zip.sha256", "digest": "sha256:" + "b" * 64},
        ]
        draft = {"id": 8, "tag_name": "v1.2.4", "draft": True, "assets": assets}
        with mock.patch("release_automation.exact_release", side_effect=[draft, draft]), mock.patch("release_automation.subprocess.run") as run:
            publish_release("owner/repo", "v1.2.4", {a["name"]: a["digest"] for a in assets})
            run.assert_called_once_with(["gh", "release", "edit", "v1.2.4", "--draft=false"], check=True)
        for bad_row in (
            {**draft, "draft": False},
            {**draft, "assets": assets[:1]},
            {**draft, "assets": [assets[0], {**assets[1], "digest": "sha256:" + "c" * 64}]},
        ):
            with mock.patch("release_automation.exact_release", return_value=bad_row), mock.patch("release_automation.subprocess.run") as run:
                with self.assertRaises(ValueError):
                    publish_release("owner/repo", "v1.2.4", {a["name"]: a["digest"] for a in assets})
                run.assert_not_called()
        changed = {**draft, "id": 9}
        with mock.patch("release_automation.exact_release", side_effect=[draft, changed]), mock.patch("release_automation.subprocess.run") as run:
            with self.assertRaisesRegex(ValueError, "identity changed"):
                publish_release("owner/repo", "v1.2.4", {a["name"]: a["digest"] for a in assets})
            run.assert_not_called()

    def test_release_workflow_requires_explicit_label_and_exact_runtime_ci(self):
        workflow = Path(".github/workflows/release.yml").read_text()
        ci = Path(".github/workflows/ci.yml").read_text()
        self.assertIn("release:publish", workflow)
        self.assertIn("needs.validate.outputs.publish == 'true'", workflow)
        self.assertIn("needs: [input, validate, checks]", workflow)
        self.assertIn("GNOME Shell 51 integration", ci)
        self.assertIn("market-quotes.shell-extension.zip.sha256", workflow)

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

    def test_prepare_branch_reuse_and_pushed_branch_recovery_with_real_git(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            remote, work = root / "remote.git", root / "work"
            subprocess.run(["git", "init", "--bare", "-q", str(remote)], check=True)
            subprocess.run(["git", "clone", "-q", str(remote), str(work)], check=True)
            def git(*args):
                return subprocess.check_output(["git", "-C", str(work), *args], text=True).strip()
            git("config", "user.email", "test@example.invalid")
            git("config", "user.name", "test")
            (work / "package.json").write_text('{"version":"1.0.0"}\n')
            (work / "package-lock.json").write_text('{"version":"1.0.0","packages":{"":{"version":"1.0.0"}}}\n')
            git("add", "."); git("commit", "-qm", "base"); git("branch", "-M", "master"); git("push", "-u", "origin", "master")
            git("switch", "-c", "release/version-1.0.1")
            (work / "package.json").write_text('{"version":"1.0.1"}\n')
            (work / "package-lock.json").write_text('{"version":"1.0.1","packages":{"":{"version":"1.0.1"}}}\n')
            git("add", "."); git("commit", "-qm", "version"); git("push", "-u", "origin", "release/version-1.0.1")
            # Advance master and return with a clean checkout, as the workflow does before reusing a PR branch.
            git("switch", "master")
            (work / "README.md").write_text("master advance\n")
            git("add", "README.md"); git("commit", "-qm", "advance"); git("push", "origin", "master")
            git("fetch", "origin", "master"); git("fetch", "origin", "release/version-1.0.1")
            git("switch", "-C", "release/version-1.0.1", "FETCH_HEAD")
            self.assertEqual(git("status", "--porcelain"), "")
            git("rebase", "origin/master")
            self.assertEqual(git("status", "--porcelain"), "")
            # Simulate a fresh runner recovering a pushed branch whose PR creation failed.
            recovery = root / "recovery"
            subprocess.run(["git", "clone", "-q", str(remote), str(recovery)], check=True)
            def recover(*args):
                return subprocess.check_output(["git", "-C", str(recovery), *args], text=True).strip()
            recover("config", "user.email", "test@example.invalid"); recover("config", "user.name", "test")
            recover("fetch", "origin", "master"); recover("fetch", "origin", "release/version-1.0.1")
            recover("switch", "-C", "release/version-1.0.1", "FETCH_HEAD")
            self.assertEqual(recover("status", "--porcelain"), "")
            recover("rebase", "origin/master")
            self.assertEqual(recover("status", "--porcelain"), "")

    def test_workflow_source_sha_is_explicit(self):
        ci = Path(".github/workflows/ci.yml").read_text()
        release = Path(".github/workflows/release.yml").read_text()
        self.assertIn("workflow_call:\n    inputs:\n      source_sha:", ci)
        self.assertNotIn("workflow_dispatch:\n    inputs:\n      source_sha:", ci)
        self.assertIn("ref: ${{ needs.source.outputs.sha }}", ci)
        self.assertIn("with:\n      source_sha: ${{ needs.input.outputs.sha }}", release)
        self.assertIn("from scripts.tools.release_automation import release_action", release)
        self.assertIn("verify-version-only", release)
        self.assertNotIn("workflow_dispatch:\n    inputs:\n      source_sha:", release)
        self.assertIn('sha="$EVENT_SHA"', release)
        prepare = Path(".github/workflows/prepare-version.yml").read_text()
        self.assertIn("gh auth setup-git", prepare)
        self.assertIn("gh api --paginate --slurp", prepare)
        self.assertNotIn("Calculate and apply version", prepare)
        self.assertIn("retry_sha", release)


if __name__ == "__main__":
    unittest.main()
