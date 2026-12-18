import json
import os
import stat
import subprocess
import tempfile
import unittest
from unittest import mock
from pathlib import Path

from release_automation import approved_publication, exact_release, flatten_paginated_rows, next_version, parse_recovery_intent, publish_release, recovery_intent, release_action, update_versions, validate_sha, verify_tag_mutation, version_tuple, wait_for_exact_release


class ReleaseAutomationTests(unittest.TestCase):
    def test_recovery_intent_schema_and_bounds(self):
        valid = {"schema_version": 1, "source_sha": "a" * 40, "publish": True}
        self.assertEqual(parse_recovery_intent(valid), valid)
        invalid = [
            {**valid, "extra": False}, {key: value for key, value in valid.items() if key != "publish"},
            {**valid, "schema_version": True}, {**valid, "source_sha": "abc"},
            {**valid, "publish": "true"}, [], None,
        ]
        for value in invalid:
            with self.subTest(value=value), self.assertRaises(ValueError):
                parse_recovery_intent(value)
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "intent.json"
            path.write_text(json.dumps(valid), encoding="utf-8")
            self.assertEqual(recovery_intent(path), valid)
            path.write_bytes(b" " * 4097)
            with self.assertRaises(ValueError):
                recovery_intent(path)
            path.write_text('{"schema_version":1,"source_sha":"' + "a" * 40 + '","publish":false,"publish":true}')
            with self.assertRaises(ValueError):
                recovery_intent(path)

    def test_recovery_workflow_uses_reviewed_intent_and_no_label_event(self):
        workflow = Path(".github/workflows/release.yml").read_text()
        self.assertIn(".github/release-recovery.json", workflow)
        self.assertNotIn("pull_request_target:", workflow)
        self.assertGreaterEqual(workflow.count("ref: ${{ github.sha }}"), 3)
        self.assertIn("select_release_input.py", workflow)
        self.assertIn("fetch-depth: 0", workflow)
        self.assertNotIn("git diff --name-only", workflow)
        self.assertIn("INTENT_PUBLISH", workflow)
        self.assertIn("needs.validate.outputs.publish == 'true'", workflow)
        self.assertIn("git merge-base --is-ancestor \"$SOURCE_SHA\" origin/master", workflow)

    def test_input_selection_in_shallow_git_checkout(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            origin = root / "origin"
            seed = root / "seed"
            subprocess.run(["git", "init", "-q", str(seed)], check=True)

            def git(repo: Path, *args: str) -> str:
                return subprocess.check_output(["git", "-C", str(repo), *args], text=True).strip()

            git(seed, "config", "user.name", "Test")
            git(seed, "config", "user.email", "test@example.invalid")
            (seed / "tracked").write_text("base\n")
            git(seed, "add", ".")
            git(seed, "commit", "-qm", "base")
            base = git(seed, "rev-parse", "HEAD")
            (seed / ".github").mkdir()
            (seed / ".github/release-recovery.json").write_text("{}\n")
            git(seed, "add", ".")
            git(seed, "commit", "-qm", "add recovery intent")
            changed = git(seed, "rev-parse", "HEAD")
            (seed / "tracked").write_text("ordinary change\n")
            git(seed, "commit", "-qam", "ordinary change")
            unchanged = git(seed, "rev-parse", "HEAD")
            git(seed, "rm", ".github/release-recovery.json")
            git(seed, "commit", "-qm", "delete recovery intent")
            deleted = git(seed, "rev-parse", "HEAD")
            subprocess.run(["git", "clone", "-q", "--bare", str(seed), str(origin)], check=True)

            selector = Path(__file__).with_name("select_release_input.py")

            def select(after: str, before: str, fetch_before: bool = True) -> subprocess.CompletedProcess[str]:
                checkout = root / f"checkout-{after[:8]}-{before[:8]}"
                subprocess.run(["git", "clone", "-q", "--depth=1", f"file://{origin}", str(checkout)], check=True)
                subprocess.run(["git", "-C", str(checkout), "fetch", "-q", "origin", after], check=True)
                subprocess.run(["git", "-C", str(checkout), "checkout", "-q", after], check=True)
                if fetch_before:
                    subprocess.run(["git", "-C", str(checkout), "fetch", "-q", "origin", before], check=True)
                return subprocess.run(["python3", str(selector), before, after], cwd=checkout, text=True, capture_output=True)

            for after, before, expected in ((changed, base, "true"), (unchanged, changed, "false"), (deleted, unchanged, "true")):
                with self.subTest(after=after):
                    result = select(after, before)
                    self.assertEqual((result.returncode, result.stdout.strip()), (0, expected), result.stderr)
            missing = select(changed, "f" * 40, fetch_before=False)
            self.assertNotEqual(missing.returncode, 0)
            self.assertIn("unavailable or invalid", missing.stderr)
            workflow = Path(".github/workflows/release.yml").read_text()
            self.assertIn("fetch-depth: 0", workflow)
            self.assertIn("select_release_input.py", workflow)

    def test_approved_publication_cli_accepts_production_paginated_shape(self):
        sha = "a" * 40
        row = {"merge_commit_sha": sha, "merged_at": "2026-12-18T00:00:00Z", "base": {"ref": "master"},
               "labels": [{"name": "release:publish"}]}
        script = Path(__file__).with_name("release_automation.py")

        def run_cli(response):
            return subprocess.run(
                ["python3", str(script), "approved-publication", sha],
                input=json.dumps(response), text=True, capture_output=True,
            )

        # gh api --paginate --slurp returns an array of page arrays, including
        # the empty page arrays used by the production workflow.
        approved = run_cli([[row], [], [{**row, "merge_commit_sha": "b" * 40}]])
        self.assertEqual((approved.returncode, approved.stdout.strip()), (0, "true"), approved.stderr)
        unapproved = run_cli([[{**row, "labels": [{"name": "enhancement"}]}]])
        self.assertEqual((unapproved.returncode, unapproved.stdout.strip()), (0, "false"), unapproved.stderr)
        malformed = run_cli([row])
        self.assertNotEqual(malformed.returncode, 0)
        self.assertIn("Malformed associated PR response", malformed.stderr)

        workflow = Path(".github/workflows/release.yml").read_text()
        self.assertIn('prs="$(gh api --paginate --slurp', workflow)
        self.assertIn('approved-publication "$SOURCE_SHA" <<<"$prs"', workflow)
        self.assertNotIn("flatten_paginated_rows(sys.stdin.read())", workflow)

    def test_historical_source_helper_is_not_executed(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = root / "source"
            tooling = root / "tooling"
            (source / "scripts/tools").mkdir(parents=True)
            (tooling / "scripts/tools").mkdir(parents=True)
            (source / "scripts/tools/release_automation.py").write_text("raise SystemExit('old helper must not run')\n")
            trusted = Path(__file__).with_name("release_automation.py")
            (tooling / "scripts/tools/release_automation.py").symlink_to(trusted)
            gh = root / "gh"
            gh.write_text("#!/usr/bin/env python3\nprint('[[]]')\n")
            gh.chmod(gh.stat().st_mode | stat.S_IXUSR)
            env = dict(os.environ, PATH=f"{root}:{os.environ['PATH']}")
            result = subprocess.run(
                ["python3", "../tooling/scripts/tools/release_automation.py", "lookup-release", "owner/repo", "v1.1.0"],
                cwd=source, env=env, text=True, capture_output=True,
            )
            self.assertEqual(result.returncode, 0, result.stderr)
            self.assertEqual(result.stdout.strip(), "absent")

    def test_invoked_release_cli_uses_paginated_exact_lookup_and_refuses_published_mutation(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            log = root / "calls"
            state = root / "state.json"
            asset = root / "one.zip"
            asset.write_bytes(b"one")
            digest = "sha256:" + __import__("hashlib").sha256(asset.read_bytes()).hexdigest()
            state.write_text(json.dumps([[{"id": 7, "tag_name": "v1.2.4", "draft": True, "assets": [{"id": 11, "name": "one.zip", "digest": digest}]}], []]))
            gh = root / "gh"
            gh.write_text("""#!/usr/bin/env python3
import json, os, pathlib, sys
log=pathlib.Path(os.environ['GH_LOG']); log.open('a').write(json.dumps(sys.argv[1:])+'\\n')
if sys.argv[1:3] == ['api','--paginate']:
 print(pathlib.Path(os.environ['GH_STATE']).read_text()); raise SystemExit
if sys.argv[1:3] == ['release','create']:
 pathlib.Path(os.environ['GH_STATE']).write_text(json.dumps([[{'id':8,'tag_name':sys.argv[3],'draft':True,'assets':json.loads(os.environ['GH_ASSETS'])}]])); print('https://github.com/o/r/releases/tag/untagged-42e372132f5bf9e3d589'); raise SystemExit
if sys.argv[1] == 'api' and (('/assets?' in sys.argv[2]) or (len(sys.argv) > 3 and sys.argv[2] == 'repos/owner/repo/releases/assets/11')): raise SystemExit(0)
raise SystemExit('unexpected gh command: '+repr(sys.argv[1:]))
""")
            gh.chmod(gh.stat().st_mode | stat.S_IXUSR)
            env = dict(os.environ, PATH=f"{root}:{os.environ['PATH']}", GH_LOG=str(log), GH_STATE=str(state))
            script = Path(__file__).with_name("release_automation.py")
            common = ["python3", str(script)]
            lookup = subprocess.run([*common, "lookup-release", "owner/repo", "v1.2.4"], env=env, text=True, capture_output=True)
            self.assertEqual((lookup.returncode, lookup.stdout.strip()), (0, "draft"))
            resume = subprocess.run([*common, "resume-release", "owner/repo", "v1.2.4", "retry", str(asset)], env=env, text=True, capture_output=True)
            self.assertEqual(resume.returncode, 0, resume.stderr)
            calls = [json.loads(line) for line in log.read_text().splitlines()]
            self.assertEqual(sum(call[:2] == ["api", "--paginate"] for call in calls), 4)
            self.assertIn(["api", "https://uploads.github.com/repos/owner/repo/releases/7/assets?name=one.zip", "--method", "POST"], [call[:4] for call in calls])
            state.write_text(json.dumps([[{"id": 7, "tag_name": "v1.2.4", "draft": False, "assets": [{"id": 11, "name": "one.zip", "digest": digest}]}]]))
            failed = subprocess.run([*common, "resume-release", "owner/repo", "v1.2.4", "retry", str(asset)], env=env, text=True, capture_output=True)
            self.assertNotEqual(failed.returncode, 0)
            self.assertEqual(len(log.read_text().splitlines()), 7)

    def test_invoked_release_cli_creates_missing_draft_then_uploads(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            log, state = root / "calls", root / "state.json"
            zip_asset, checksum_asset = root / "zip", root / "sha"
            zip_asset.write_bytes(b"zip")
            checksum_asset.write_bytes(b"sha")
            state.write_text("[[]]")
            gh = root / "gh"
            gh.write_text("""#!/usr/bin/env python3
import json, os, pathlib, sys
pathlib.Path(os.environ['GH_LOG']).open('a').write(json.dumps(sys.argv[1:])+'\\n')
if sys.argv[1:3] == ['api','--paginate']:
 print(pathlib.Path(os.environ['GH_STATE']).read_text()); raise SystemExit
if sys.argv[1:3] == ['release','create']:
 pathlib.Path(os.environ['GH_STATE']).write_text(json.dumps([[{'id':8,'tag_name':sys.argv[3],'draft':True,'assets':json.loads(os.environ['GH_ASSETS'])}]])); print('https://github.com/o/r/releases/tag/untagged-42e372132f5bf9e3d589'); raise SystemExit
if sys.argv[1] == 'api' and (('/assets?' in sys.argv[2]) or ('/releases/assets/' in sys.argv[2])): raise SystemExit(0)
raise SystemExit('unexpected gh command')
""")
            gh.chmod(gh.stat().st_mode | stat.S_IXUSR)
            import hashlib
            env = dict(os.environ, PATH=f"{root}:{os.environ['PATH']}", GH_LOG=str(log), GH_STATE=str(state), GH_ASSETS=json.dumps([
                {"id": index, "name": path.name, "digest": "sha256:" + hashlib.sha256(path.read_bytes()).hexdigest()}
                for index, path in enumerate((zip_asset, checksum_asset), 1)
            ]))
            script = Path(__file__).with_name("release_automation.py")
            result = subprocess.run(["python3", str(script), "resume-release", "owner/repo", "v1.2.4", "prepare", str(zip_asset), str(checksum_asset)], env=env, text=True, capture_output=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            calls = [json.loads(line) for line in log.read_text().splitlines()]
            self.assertEqual(calls[1][:4], ["release", "create", "v1.2.4", "--verify-tag"])
            self.assertIn(["api", f"https://uploads.github.com/repos/owner/repo/releases/8/assets?name={checksum_asset.name}", "--method", "POST"], [call[:4] for call in calls])

    def test_create_url_then_lagging_paginated_listing_resumes_exact_draft_id(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            log, state, counter = root / "calls", root / "state.json", root / "count"
            asset = root / "extension.zip"
            asset.write_bytes(b"validated archive")
            state.write_text("[[]]")
            gh = root / "gh"
            gh.write_text("""#!/usr/bin/env python3
import json, os, pathlib, sys
args=sys.argv[1:]
pathlib.Path(os.environ['GH_LOG']).open('a').write(json.dumps(args)+'\\n')
if args[:2] == ['api','--paginate']:
 count=int(pathlib.Path(os.environ['GH_COUNT']).read_text()) if pathlib.Path(os.environ['GH_COUNT']).exists() else 0
 pathlib.Path(os.environ['GH_COUNT']).write_text(str(count+1))
 if count < 2: print('[[]]')
 else: print(json.dumps([[{'id':42,'tag_name':'v1.1.0','draft':True,'assets':[{'id':77,'name':'extension.zip','digest':'sha256:3652341e67bf95e8f1e74b3c6f52c9b9714142c4eb393ee94f02d94eef9dcf70'}]}]]))
 raise SystemExit
if args[:2] == ['release','create']:
 print('https://github.com/o/r/releases/tag/untagged-42e372132f5bf9e3d589'); raise SystemExit
if args[:2] == ['api','https://uploads.github.com/repos/owner/repo/releases/42/assets?name=extension.zip'] or (len(args) > 2 and args[1] == 'repos/owner/repo/releases/assets/77'): raise SystemExit(0)
raise SystemExit('unexpected command: '+repr(args))
""")
            gh.chmod(gh.stat().st_mode | stat.S_IXUSR)
            env = dict(os.environ, PATH=f"{root}:{os.environ['PATH']}", GH_LOG=str(log), GH_STATE=str(state), GH_COUNT=str(counter))
            script = Path(__file__).with_name("release_automation.py")
            result = subprocess.run(["python3", str(script), "resume-release", "owner/repo", "v1.1.0", "retry", str(asset)], env=env, text=True, capture_output=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            calls = [json.loads(line) for line in log.read_text().splitlines()]
            self.assertEqual(calls[1][:3], ["release", "create", "v1.1.0"])
            self.assertEqual(sum(call[:2] == ["api", "--paginate"] for call in calls), 5)
            self.assertIn(["api", "https://uploads.github.com/repos/owner/repo/releases/42/assets?name=extension.zip", "--method", "POST"], [call[:4] for call in calls])

    def test_release_lookup_rejects_duplicates_and_bad_records(self):
        with mock.patch("release_automation.subprocess.check_output", return_value=json.dumps([[{"id": 1, "tag_name": "v1.2.4", "draft": True}], [{"id": 2, "tag_name": "v1.2.4", "draft": True}]])):
            with self.assertRaises(ValueError): exact_release("owner/repo", "v1.2.4")
        with mock.patch("release_automation.subprocess.check_output", return_value=json.dumps([[{"id": "1", "tag_name": "v9.9.9", "draft": False}]])):
            with self.assertRaises(ValueError): exact_release("owner/repo", "v1.2.4")

    def test_create_then_eventually_visible_draft_and_real_associated_pr_rest_shape(self):
        draft = {"id": 42, "tag_name": "v1.1.0", "draft": True, "assets": []}
        with mock.patch("release_automation.exact_release", side_effect=[None, draft]), mock.patch("release_automation.time.sleep") as sleep:
            self.assertEqual(wait_for_exact_release("owner/repo", "v1.1.0", attempts=3, delay=0.01), draft)
            sleep.assert_called_once_with(0.01)
        sha = "a" * 40
        associated = [{"number": 43, "merged_at": "2026-12-18T04:00:00Z", "merge_commit_sha": sha,
                       "base": {"ref": "master"}, "labels": [{"id": 1, "name": "release:publish"}]}]
        self.assertTrue(approved_publication(associated, sha))
        self.assertFalse(approved_publication([{**associated[0], "merged_at": None}], sha))
        self.assertFalse(approved_publication([{**associated[0], "merge_commit_sha": "b" * 40}], sha))

    def test_candidate_tag_is_excluded_from_monotonicity_only_when_sha_matches(self):
        sha = "a" * 40
        verify_tag_mutation(action="retry", sha=sha, master_sha="b" * 40,
                            stable_tags=["v1.1.0", "v1.0.0"], tag="v1.1.0", candidate_tag_matches=True)
        with self.assertRaisesRegex(ValueError, "candidate tag"):
            verify_tag_mutation(action="retry", sha=sha, master_sha="b" * 40,
                                stable_tags=["v1.1.0", "v1.0.0"], tag="v1.1.0", candidate_tag_matches=False)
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
        self.assertEqual(release_action(old_version="1.2.3", version="1.2.4", **{**common, "tag_exists": True,
                                                                                  "tag_sha_matches": True,
                                                                                  "release_state": "published"}), "prepare")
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
            run.assert_called_once_with(["gh", "api", "repos/owner/repo/releases/8", "--method", "PATCH", "-F", "draft=false"], check=True)
        for bad_row in (
            {**draft, "assets": assets[:1]},
            {**draft, "assets": [assets[0], {**assets[1], "digest": "sha256:" + "c" * 64}]},
        ):
            with mock.patch("release_automation.exact_release", return_value=bad_row), mock.patch("release_automation.subprocess.run") as run:
                with self.assertRaises(ValueError):
                    publish_release("owner/repo", "v1.2.4", {a["name"]: a["digest"] for a in assets})
                run.assert_not_called()
        published = {**draft, "draft": False}
        with mock.patch("release_automation.exact_release", return_value=published), mock.patch("release_automation.subprocess.run") as run:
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
        self.assertIn("approved-publication", workflow)
        self.assertIn("needs.validate.outputs.publish == 'true'", workflow)
        self.assertIn("needs: [input, validate, checks]", workflow)
        self.assertIn("GNOME Shell 51 integration", ci)
        self.assertIn("market-quotes.shell-extension.zip.sha256", workflow)
        publish = workflow.split("- name: Publish explicitly approved version release", 1)[1]
        self.assertIn("GH_TOKEN: ${{ github.token }}", publish)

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
        self.assertIn("from release_automation import release_action", release)
        self.assertNotIn("../tooling/scripts/release_automation.py", release)
        self.assertNotIn("../tooling/scripts/tools/tools/", release)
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
