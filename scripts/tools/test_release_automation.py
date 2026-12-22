import json
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from zipfile import ZipFile, ZIP_DEFLATED, ZipInfo
from pathlib import Path

from release_automation import approved_publication, next_version, release_asset, release_state, recovery_artifact, recovery_run, retry_release_asset, update_versions, verify_draft_release, verify_version_only, version_tuple


class ReleaseAutomationTests(unittest.TestCase):
    def test_verify_draft_release_accepts_direct_rest_shape_and_rejects_mismatches(self):
        digest = "sha256:" + "5" * 64
        release = {"id": 492758661, "tag_name": "v1.1.7", "draft": True, "prerelease": False,
                   "assets": [{"id": 921365112, "name": "market-quotes.shell-extension.zip",
                               "digest": digest, "size": 123456}]}
        self.assertEqual(verify_draft_release(release, "492758661", "v1.1.7", digest), (921365112, digest))
        for invalid_id in ("0", "-1", "01", "492758661x", ""):
            with self.subTest(id=invalid_id), self.assertRaisesRegex(ValueError, "positive numeric"):
                verify_draft_release(release, invalid_id, "v1.1.7", digest)
        bad_responses = (
            {**release, "id": 492758660}, {**release, "tag_name": "v1.1.8"},
            {**release, "draft": False}, {**release, "prerelease": True},
            {**release, "assets": []},
            {**release, "assets": [{**release["assets"][0], "id": 0}]},
            {**release, "assets": [{**release["assets"][0], "name": "other.zip"}]},
            {**release, "assets": [{**release["assets"][0], "digest": "sha256:" + "0" * 64}]},
            {**release, "assets": [release["assets"][0], release["assets"][0]]},
        )
        for bad in bad_responses:
            with self.subTest(response=bad), self.assertRaises(ValueError):
                verify_draft_release(bad, "492758661", "v1.1.7", digest)
        with self.assertRaisesRegex(ValueError, "asset ID"):
            verify_draft_release(release, "492758661", "v1.1.7", digest, 921365111)

    def test_release_state_existing_unrelated_absent_exact_and_duplicate(self):
        unrelated = {"id": 1, "tag_name": "v1.1.6", "draft": False}
        target = {"id": 2, "tag_name": "v1.1.7", "draft": True}
        for records, expected in (([unrelated], "absent"), ([unrelated, target], "draft"),
                                  ([{**target, "draft": False}], "published")):
            with patch("release_automation.subprocess.check_output", return_value=json.dumps([records])):
                self.assertEqual(release_state("Vyachean/gnome-extension-market-quotes", "v1.1.7"), expected)
        with patch("release_automation.subprocess.check_output", return_value=json.dumps([[target, target]])):
            with self.assertRaisesRegex(ValueError, "Duplicate"):
                release_state("Vyachean/gnome-extension-market-quotes", "v1.1.7")

    def test_recovery_run_checks_api_shaped_exact_jobs_and_steps(self):
        sha = "a" * 40
        run = {"id": 51050746753, "repository": {"full_name": "Vyachean/gnome-extension-market-quotes"},
               "event": "push", "head_branch": "master", "head_sha": sha, "conclusion": "failure",
               "path": ".github/workflows/release.yml@refs/heads/master"}
        names = {"validate": "success", "checks / source": "success",
                 "checks / Required quality checks": "success", "checks / GNOME Shell 51 integration": "success", "release": "failure"}
        jobs = [{"name": n, "conclusion": c, "head_sha": sha,
                 "steps": [{"name": "Create immutable tag", "conclusion": "success"},
                           {"name": "Create draft release and upload ZIP", "conclusion": "success"},
                           {"name": "Verify GitHub asset digest", "conclusion": "failure"}]} for n, c in names.items()]
        response = {"jobs": jobs}
        recovery_run(run, response, sha, "51050746753", "Vyachean/gnome-extension-market-quotes")
        for changed in (
            {**run, "head_sha": "b" * 40},
            {**run, "id": 12},
            {**run, "head_branch": "other"},
            {**run, "path": ".github/workflows/other.yml"},
        ):
            with self.assertRaises(ValueError):
                recovery_run(changed, response, sha, "51050746753", "Vyachean/gnome-extension-market-quotes")
        for altered in (jobs[:-1], jobs + [jobs[-1]], [{**jobs[0], "conclusion": "failure"}, *jobs[1:]],
                        [{**jobs[0], "head_sha": "b" * 40}, *jobs[1:]]):
            with self.assertRaises(ValueError):
                recovery_run(run, {"jobs": altered}, sha, "51050746753", "Vyachean/gnome-extension-market-quotes")

    def test_recovery_run_cli_validates_rest_fixtures(self):
        sha = "a" * 40
        run = {"id": 51050746753, "repository": {"full_name": "Vyachean/gnome-extension-market-quotes"},
               "event": "push", "head_branch": "master", "head_sha": sha, "conclusion": "failure",
               "path": ".github/workflows/release.yml@refs/heads/master"}
        names = [("validate", "success"), ("checks / source", "success"),
                 ("checks / Required quality checks", "success"),
                 ("checks / GNOME Shell 51 integration", "success"), ("release", "failure")]
        jobs = {"jobs": [{"name": n, "conclusion": c, "head_sha": sha,
                          "steps": [{"name": "Create immutable tag", "conclusion": "success"},
                                    {"name": "Create draft release and upload ZIP", "conclusion": "success"},
                                    {"name": "Verify GitHub asset digest", "conclusion": "failure"}]} for n, c in names]}
        with tempfile.TemporaryDirectory() as directory:
            run_path, jobs_path = Path(directory) / "run.json", Path(directory) / "jobs.json"
            run_path.write_text(json.dumps(run)); jobs_path.write_text(json.dumps(jobs))
            command = ["python3", "scripts/tools/release_automation.py", "recovery-run", str(run_path), str(jobs_path),
                       sha, "51050746753", "Vyachean/gnome-extension-market-quotes"]
            self.assertEqual(subprocess.run(command, capture_output=True).returncode, 0)
            run["head_sha"] = "b" * 40
            run_path.write_text(json.dumps(run))
            self.assertNotEqual(subprocess.run(command, capture_output=True).returncode, 0)

    def test_recovery_artifact_binds_identity_outer_digest_and_inner_checksum(self):
        import hashlib
        from zipfile import ZipFile
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            inner = root / "market-quotes.shell-extension.zip"
            with ZipFile(inner, "w") as archive:
                archive.writestr("metadata.json", json.dumps({"version-name": "1.1.7", "uuid": "market-quotes@vyachean.github.io", "settings-schema": "org.gnome.shell.extensions.market-quotes"}))
            checksum = hashlib.sha256(inner.read_bytes()).hexdigest()
            outer = root / "outer.zip"
            with ZipFile(outer, "w") as archive:
                archive.write(inner, inner.name)
                archive.writestr(inner.name + ".sha256", checksum + "  " + inner.name + "\n")
            sha = "a" * 40
            repo = "Vyachean/gnome-extension-market-quotes"
            artifact = {"id": 17542598532, "name": "extension-build", "expired": False,
                        "digest": "sha256:" + hashlib.sha256(outer.read_bytes()).hexdigest(),
                        "workflow_run": {"id": 51050746753, "repository_id": 1238896248,
                                         "head_repository_id": 1238896248, "head_branch": "master", "head_sha": sha}}
            extracted = root / "market-quotes.shell-extension.zip"
            outer_digest = "sha256:" + hashlib.sha256(outer.read_bytes()).hexdigest()
            recovery_artifact(artifact, "17542598532", "51050746753", sha, repo, outer, extracted, "v1.1.7")
            for changed in ({**artifact, "expired": True}, {**artifact, "id": 22},
                            {**artifact, "workflow_run": {**artifact["workflow_run"], "head_repository_id": 1}},
                            {**artifact, "workflow_run": {**artifact["workflow_run"], "head_branch": "other"}}):
                with self.assertRaises(ValueError):
                    recovery_artifact(changed, "17542598532", "51050746753", sha, repo, outer, extracted, "v1.1.7")
            with self.assertRaisesRegex(ValueError, "outer"):
                recovery_artifact({**artifact, "digest": "sha256:" + "0" * 64}, "17542598532", "51050746753", sha, repo, outer, extracted, "v1.1.7")

    def test_recovery_artifact_cli_uses_api_digest_and_rejects_duplicate_zip_members(self):
        import hashlib
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            inner = root / "market-quotes.shell-extension.zip"
            with ZipFile(inner, "w") as archive:
                archive.writestr("metadata.json", json.dumps({"version-name": "1.1.7", "uuid": "market-quotes@vyachean.github.io", "settings-schema": "org.gnome.shell.extensions.market-quotes"}))
            checksum = hashlib.sha256(inner.read_bytes()).hexdigest()
            outer = root / "outer.zip"
            with ZipFile(outer, "w") as archive:
                archive.write(inner, inner.name)
                archive.writestr(inner.name + ".sha256", checksum + "  " + inner.name + "\n")
            sha = "a" * 40
            artifact = {"id": 71, "name": "extension-build", "expired": False,
                        "digest": "sha256:" + hashlib.sha256(outer.read_bytes()).hexdigest(),
                        "workflow_run": {"id": 72, "repository_id": 1238896248, "head_repository_id": 1238896248,
                                         "head_branch": "master", "head_sha": sha}}
            record = root / "record.json"
            record.write_text(json.dumps(artifact))
            extracted = root / inner.name
            command = ["python3", "scripts/tools/release_automation.py", "recovery-artifact", str(record), "71", "72", sha,
                       "Vyachean/gnome-extension-market-quotes", str(outer), str(extracted), "v1.1.7"]
            result = subprocess.run(command, capture_output=True, text=True)
            self.assertEqual(result.returncode, 0, result.stderr)
            duplicate = root / "duplicate.zip"
            with ZipFile(duplicate, "w") as archive:
                archive.write(inner, inner.name)
                archive.write(inner, inner.name)
                archive.writestr(inner.name + ".sha256", checksum + "  " + inner.name + "\n")
            artifact["digest"] = "sha256:" + hashlib.sha256(duplicate.read_bytes()).hexdigest()
            record.write_text(json.dumps(artifact))
            self.assertNotEqual(subprocess.run([*command[:1], *command[1:5], "", *command[6:]], capture_output=True).returncode, 0)
            bad = [*command]
            bad[8] = str(duplicate)
            duplicate_result = subprocess.run(bad, capture_output=True, text=True)
            self.assertNotEqual(duplicate_result.returncode, 0)
            self.assertIn("Unexpected outer artifact members", duplicate_result.stderr)
            artifact["digest"] = "sha256:" + hashlib.sha256(outer.read_bytes()).hexdigest()
            record.write_text(json.dumps(artifact))
            bad_tag = [*command]
            bad_tag[-1] = "v1.1.8"
            bad_tag_result = subprocess.run(bad_tag, capture_output=True, text=True)
            self.assertNotEqual(bad_tag_result.returncode, 0)
            self.assertIn("Artifact metadata identity mismatch", bad_tag_result.stderr)
            for index, value in ((4, "73"), (5, "74"), (6, "b" * 40)):
                bad_identity = [*command]
                bad_identity[index] = value
                wrong_identity = subprocess.run(bad_identity, capture_output=True, text=True)
                self.assertNotEqual(wrong_identity.returncode, 0)
                self.assertIn("exact original extension-build artifact", wrong_identity.stderr)

    def test_version_bumps_and_rejects_invalid_versions(self):
        self.assertEqual(next_version("1.2.3", "patch"), "1.2.4")
        self.assertEqual(next_version("1.2.3", "minor"), "1.3.0")
        self.assertEqual(next_version("1.2.3", "major"), "2.0.0")
        for version in ("01.2.3", "1.2.3-rc.1", "1.2"):
            with self.subTest(version=version), self.assertRaises(ValueError):
                version_tuple(version)

    def test_update_versions_changes_only_root_version_values(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / "package.json").write_text('{"version":"1.0.0","name":"x"}')
            (root / "package-lock.json").write_text('{"version":"1.0.0","packages":{"":{"version":"1.0.0"},"dep":{"version":"4.2.0"}}}')
            update_versions(root, "1.1.0")
            package = json.loads((root / "package.json").read_text())
            lock = json.loads((root / "package-lock.json").read_text())
            self.assertEqual(package["version"], "1.1.0")
            self.assertEqual(lock["packages"]["dep"]["version"], "4.2.0")
            with self.assertRaises(ValueError):
                update_versions(root, "1.1.0")

    def test_publication_requires_exact_merged_master_pr_with_label(self):
        sha = "a" * 40
        row = {"merge_commit_sha": sha, "merged_at": "2026-12-18T00:00:00Z", "base": {"ref": "master"},
               "labels": [{"name": "release:publish"}]}
        self.assertTrue(approved_publication([row], sha))
        self.assertFalse(approved_publication([{**row, "merged_at": None}], sha))
        self.assertFalse(approved_publication([{**row, "base": {"ref": "main"}}], sha))
        self.assertFalse(approved_publication([{**row, "labels": []}], sha))
        self.assertFalse(approved_publication([row, row], sha))

    def test_release_asset_lookup_finds_draft_by_exact_tag(self):
        digest = "sha256:" + "a" * 64
        draft = {"id": 123, "tag_name": "v1.1.2", "draft": True,
                 "assets": [{"id": 100, "name": "market-quotes.shell-extension.zip", "digest": digest}]}
        pages = [[draft, {"id": 124, "tag_name": "v1.1.20", "draft": False,
                          "assets": [{"id": 101, "name": "market-quotes.shell-extension.zip", "digest": "sha256:" + "b" * 64}]}]]
        with patch("release_automation.subprocess.check_output", return_value=json.dumps(pages)) as call:
            self.assertEqual(release_asset("Vyachean/gnome-extension-market-quotes", "v1.1.2",
                                           "market-quotes.shell-extension.zip"), (123, 100, digest))
        self.assertIn("--paginate", call.call_args.args[0])
        for rows in ([[{**draft, "assets": []}]], [[draft, draft]], [[{**draft, "draft": False}]],
                     [[{**draft, "assets": [{"name": "market-quotes.shell-extension.zip", "digest": "bad"}]}]]):
            with patch("release_automation.subprocess.check_output", return_value=json.dumps(rows)):
                with self.assertRaises(ValueError):
                    release_asset("Vyachean/gnome-extension-market-quotes", "v1.1.2",
                                  "market-quotes.shell-extension.zip")
        with patch("release_automation.subprocess.check_output", return_value=json.dumps([[{**draft, "assets": [{"id": 88, "name": "unexpected.zip", "digest": digest}]}]])):
            with self.assertRaisesRegex(ValueError, "Unexpected release assets"):
                release_asset("Vyachean/gnome-extension-market-quotes", "v1.1.2", "market-quotes.shell-extension.zip")

    def test_release_asset_lookup_requires_created_url_to_match_exact_tag_release(self):
        digest = "sha256:" + "c" * 64
        release_url = "https://github.com/Vyachean/gnome-extension-market-quotes/releases/tag/untagged-abc123"
        draft = {"id": 456, "tag_name": "v1.1.5", "html_url": release_url, "draft": True,
                 "assets": [{"id": 200, "name": "market-quotes.shell-extension.zip", "digest": digest}]}
        with patch("release_automation.subprocess.check_output", return_value=json.dumps([[draft]])):
            self.assertEqual(release_asset("Vyachean/gnome-extension-market-quotes", "v1.1.5",
                                           "market-quotes.shell-extension.zip", release_url), (456, 200, digest))

        invalid_rows = [
            [draft, {**draft, "id": 457}],
            [{**draft, "draft": False}],
            [{**draft, "assets": [{"name": "market-quotes.shell-extension.zip", "digest": "bad"}]}],
        ]
        for rows in invalid_rows:
            with patch("release_automation.subprocess.check_output", return_value=json.dumps([rows])):
                with self.assertRaises(ValueError):
                    release_asset("Vyachean/gnome-extension-market-quotes", "v1.1.5",
                                  "market-quotes.shell-extension.zip", release_url)
        wrong = {**draft, "html_url": "https://github.com/Vyachean/gnome-extension-market-quotes/releases/tag/other"}
        with patch("release_automation.subprocess.check_output", return_value=json.dumps([[wrong]])):
            with self.assertRaisesRegex(ValueError, "URL"):
                release_asset("Vyachean/gnome-extension-market-quotes", "v1.1.5", "market-quotes.shell-extension.zip", release_url)
        wrong_tag = {**draft, "tag_name": "v9.9.9", "html_url": "https://github.com/Vyachean/gnome-extension-market-quotes/releases/tag/untagged-5bc925a84c7c5bb22917"}
        with patch("release_automation.subprocess.check_output", return_value=json.dumps([[wrong_tag]])):
            with self.assertRaisesRegex(ValueError, "different tag"):
                release_asset("Vyachean/gnome-extension-market-quotes", "v1.1.7", "market-quotes.shell-extension.zip", wrong_tag["html_url"])

    def test_release_asset_retry_handles_only_delayed_visibility_and_digest(self):
        digest = "sha256:" + "d" * 64
        draft = {"id": 555, "tag_name": "v1.1.7", "draft": True,
                 "assets": [{"id": 777, "name": "market-quotes.shell-extension.zip", "digest": digest}]}
        release_url = "https://github.com/Vyachean/gnome-extension-market-quotes/releases/tag/untagged-create"
        draft = {**draft, "html_url": release_url}
        delayed = [json.dumps([[]]), json.dumps([[{**draft, "assets": [{"id": 777, "name": "market-quotes.shell-extension.zip", "digest": None}]}]]), json.dumps([[draft]])]
        with patch("release_automation.subprocess.check_output", side_effect=delayed), patch("release_automation.time.sleep") as sleep:
            self.assertEqual(retry_release_asset("Vyachean/gnome-extension-market-quotes", "v1.1.7",
                                                   "market-quotes.shell-extension.zip", release_url), (555, 777, digest))
            self.assertEqual(sleep.call_count, 2)
        for rows in ([[draft, draft]], [[{**draft, "draft": False}]]):
            with patch("release_automation.subprocess.check_output", return_value=json.dumps(rows)), patch("release_automation.time.sleep") as sleep:
                with self.assertRaises(ValueError):
                    retry_release_asset("Vyachean/gnome-extension-market-quotes", "v1.1.7", "market-quotes.shell-extension.zip", release_url)
                sleep.assert_not_called()
        wrong_digest = "sha256:" + "e" * 64
        with patch("release_automation.subprocess.check_output", return_value=json.dumps([[{**draft, "assets": [{"id": 777, "name": "market-quotes.shell-extension.zip", "digest": wrong_digest}]}]])), patch("release_automation.time.sleep") as sleep:
            with self.assertRaisesRegex(ValueError, "digest"):
                retry_release_asset("Vyachean/gnome-extension-market-quotes", "v1.1.7", "market-quotes.shell-extension.zip", release_url, expected_digest=digest)
            sleep.assert_not_called()
        with patch("release_automation.subprocess.check_output", return_value=json.dumps([[]])), patch("release_automation.time.sleep") as sleep:
            with self.assertRaisesRegex(ValueError, "Timed out"):
                retry_release_asset("Vyachean/gnome-extension-market-quotes", "v1.1.7", "market-quotes.shell-extension.zip", attempts=3)
            self.assertEqual(sleep.call_count, 2)

    def test_version_only_check_accepts_version_fields_and_rejects_other_changes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            subprocess.run(["git", "init", "-q", str(root)], check=True)
            subprocess.run(["git", "-C", str(root), "config", "user.email", "test@example.invalid"], check=True)
            subprocess.run(["git", "-C", str(root), "config", "user.name", "test"], check=True)
            (root / "package.json").write_text('{"version":"1.0.0","name":"x"}\n')
            (root / "package-lock.json").write_text('{"version":"1.0.0","packages":{"":{"version":"1.0.0"}}}\n')
            subprocess.run(["git", "-C", str(root), "add", "."], check=True)
            subprocess.run(["git", "-C", str(root), "commit", "-qm", "base"], check=True)
            before = subprocess.check_output(["git", "-C", str(root), "rev-parse", "HEAD"], text=True).strip()
            (root / "package.json").write_text('{"version":"1.0.1","name":"x"}\n')
            (root / "package-lock.json").write_text('{"version":"1.0.1","packages":{"":{"version":"1.0.1"}}}\n')
            subprocess.run(["git", "-C", str(root), "add", "."], check=True)
            subprocess.run(["git", "-C", str(root), "commit", "-qm", "version"], check=True)
            after = subprocess.check_output(["git", "-C", str(root), "rev-parse", "HEAD"], text=True).strip()
            verify_version_only(before, after, root)
            (root / "package.json").write_text('{"version":"1.0.1","name":"edited"}\n')
            subprocess.run(["git", "-C", str(root), "add", "."], check=True)
            subprocess.run(["git", "-C", str(root), "commit", "-qm", "extra edit"], check=True)
            edited = subprocess.check_output(["git", "-C", str(root), "rev-parse", "HEAD"], text=True).strip()
            with self.assertRaises(ValueError):
                verify_version_only(before, edited, root)

    def test_workflow_uses_review_label_exact_sha_ci_and_api_digest(self):
        workflow = Path(".github/workflows/release.yml").read_text()
        ci = Path(".github/workflows/ci.yml").read_text()
        self.assertIn('approved-publication "$SHA" <<<"$prs"', workflow)
        self.assertIn("source_sha: ${{ needs.validate.outputs.sha }}", workflow)
        self.assertIn("if: needs.validate.outputs.sha != ''", workflow)
        self.assertIn("if: needs.validate.outputs.sha != '' && needs.checks.result == 'success'", workflow)
        self.assertIn("GH_TOKEN: ${{ github.token }}", workflow)
        self.assertIn("needs: [validate, checks]", workflow)
        self.assertIn("GNOME Shell 51 integration", ci)
        self.assertIn("market-quotes.shell-extension.zip", workflow)
        self.assertIn("retry-release-asset", workflow)
        self.assertIn('gh api "repos/$GH_REPO/releases/$release_id" --method PATCH -F draft=false', workflow)
        recovery = Path(".github/workflows/recover-release.yml").read_text()
        self.assertIn("retry-release-asset", workflow)
        self.assertIn("workflow_dispatch", recovery)
        self.assertIn("github.ref == 'refs/heads/master'", recovery)
        self.assertIn("recovery-run", recovery)
        self.assertIn("Verify GitHub asset digest", Path("scripts/tools/release_automation.py").read_text())
        self.assertIn('approved-publication "$SHA"', recovery)
        self.assertIn("ARTIFACT_ID", recovery)
        self.assertIn("contents: write", recovery)
        self.assertIn("draft_release_id:", recovery)
        self.assertIn('gh api "repos/$GH_REPO/releases/$RELEASE_ID"', recovery)
        self.assertIn("verify-draft-release", recovery)
        publish_job = recovery.split("\n  publish:\n", 1)[1]
        self.assertIn("actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1", publish_job)
        self.assertIn("ref: ${{ github.sha }}", publish_job)
        self.assertIn("path: tooling", publish_job)
        self.assertIn("persist-credentials: false", publish_job)
        self.assertIn('python3 "$GITHUB_WORKSPACE/tooling/scripts/tools/release_automation.py"', publish_job)
        self.assertIn("permissions:\n      contents: write", publish_job)
        self.assertNotIn("inputs.source_sha", publish_job)
        self.assertNotIn("lookup-release-asset", recovery)
        self.assertIn("$GITHUB_STEP_SUMMARY", recovery)

    def test_packager_writes_package_version_into_zip_metadata(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            stage = root / "stage"
            stage.mkdir()
            (stage / "metadata.json").write_text('{"uuid":"test@example.invalid"}')
            output = root / "extension.zip"
            subprocess.run(
                ["python3", "scripts/tools/package.py", str(stage), str(output)],
                check=True,
            )
            with ZipFile(output) as archive:
                metadata = json.loads(archive.read("metadata.json"))
            package_version = json.loads(Path("package.json").read_text())["version"]
            self.assertEqual(metadata["version-name"], package_version)

    def test_actual_archive_checker_accepts_generated_release_layout(self):
        source = Path("src")
        expected = {"LICENSE", "metadata.json", "stylesheet.css", "schemas/gschemas.compiled",
                    "schemas/org.gnome.shell.extensions.market-quotes.gschema.xml"}
        expected.update(p.relative_to(source).with_suffix(".js").as_posix()
                        for p in source.rglob("*.ts") if not p.name.endswith(".d.ts"))
        expected.update(f"locale/{lang}/LC_MESSAGES/gnome-shell-market-quotes.mo"
                        for lang in ("de", "es", "pt_BR", "ru"))
        with tempfile.TemporaryDirectory() as directory:
            archive_path = Path(directory) / "release.zip"
            metadata = {"uuid": "market-quotes@vyachean.github.io",
                        "settings-schema": "org.gnome.shell.extensions.market-quotes",
                        "gettext-domain": "gnome-shell-market-quotes", "shell-version": ["51"],
                        "name": "Market Quotes", "description": "Market quotes",
                        "version-name": json.loads(Path("package.json").read_text())["version"]}
            schema = '<schemalist><schema id="org.gnome.shell.extensions.market-quotes" path="/org/gnome/shell/extensions/market-quotes/"/></schemalist>'
            with ZipFile(archive_path, "w", ZIP_DEFLATED) as archive:
                for name in sorted(expected):
                    data = json.dumps(metadata).encode() if name == "metadata.json" else schema.encode() if name.endswith(".gschema.xml") else b"x"
                    entry = ZipInfo(name)
                    entry.compress_type = ZIP_DEFLATED
                    entry.external_attr = (0o100644 << 16)
                    archive.writestr(entry, data)
            subprocess.run(["python3", "scripts/tools/check_archive.py", str(archive_path)], check=True)

    def test_approved_publication_cli_accepts_nested_gh_slurp_response(self):
        sha = "a" * 40
        pages = [[{"merge_commit_sha": sha, "merged_at": "2026-12-18T00:00:00Z",
                   "base": {"ref": "master"}, "labels": [{"name": "release:publish"}]}]]
        with tempfile.TemporaryDirectory() as directory:
            gh = Path(directory) / "gh"
            gh.write_text("#!/bin/sh\nprintf '%s\\n' '" + json.dumps(pages) + "'\n")
            gh.chmod(0o755)
            result = subprocess.run(["bash", "-c", 'prs="$(gh api --paginate --slurp test)"; python3 scripts/tools/release_automation.py approved-publication "' + sha + '" <<<"$prs"'],
                                    env={**__import__("os").environ, "PATH": f"{directory}:{__import__('os').environ['PATH']}"},
                                    check=True, capture_output=True, text=True)
            self.assertEqual(result.stdout.strip(), "true")


if __name__ == "__main__":
    unittest.main()
