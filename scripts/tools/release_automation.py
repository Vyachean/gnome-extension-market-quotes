"""Small helpers for version preparation and the reviewed release workflow."""
from __future__ import annotations

import json
import hashlib
import re
import subprocess
import sys
import time
from pathlib import Path
from zipfile import ZipFile

STABLE = re.compile(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\Z")
SHA = re.compile(r"[0-9a-f]{40}\Z")
DIGEST = re.compile(r"sha256:[0-9a-f]{64}\Z")


class ReleaseNotReady(ValueError):
    """A just-created release or its GitHub-calculated digest is not visible yet."""


def version_tuple(version: str) -> tuple[int, int, int]:
    match = STABLE.fullmatch(version)
    if match is None:
        raise ValueError("Expected stable SemVer")
    return tuple(map(int, match.groups()))


def next_version(current: str, bump: str) -> str:
    major, minor, patch = version_tuple(current)
    if bump not in {"patch", "minor", "major"}:
        raise ValueError("Expected stable SemVer version and patch/minor/major bump")
    if bump == "major":
        major, minor, patch = major + 1, 0, 0
    elif bump == "minor":
        minor, patch = minor + 1, 0
    else:
        patch += 1
    return f"{major}.{minor}.{patch}"


def update_versions(root: Path, version: str) -> None:
    version_tuple(version)
    package_path = root / "package.json"
    lock_path = root / "package-lock.json"
    package = json.loads(package_path.read_text(encoding="utf-8"))
    lock = json.loads(lock_path.read_text(encoding="utf-8"))
    if package.get("version") != lock.get("version") or lock.get("version") != lock.get("packages", {}).get("", {}).get("version"):
        raise ValueError("Package and lockfile versions are inconsistent")
    if version_tuple(version) <= version_tuple(package["version"]):
        raise ValueError("Prepared version must be monotonic")
    package["version"] = version
    lock["version"] = version
    lock["packages"][""]["version"] = version
    package_path.write_text(json.dumps(package, indent=2) + "\n", encoding="utf-8")
    lock_path.write_text(json.dumps(lock, indent=2) + "\n", encoding="utf-8")


def verify_version_only(before: str, after: str, root: Path = Path(".")) -> None:
    """Require package and lock changes to be version-only and monotonic."""
    if not isinstance(before, str) or SHA.fullmatch(before) is None or not isinstance(after, str) or SHA.fullmatch(after) is None:
        raise ValueError("Expected full 40-character lowercase commit SHAs")
    changed = subprocess.check_output(["git", "diff", "--name-only", before, after], cwd=root, text=True).splitlines()
    if sorted(changed) != ["package-lock.json", "package.json"]:
        raise ValueError("Release commit must change only package.json and package-lock.json")
    previous = None
    current = None
    for filename in changed:
        old = json.loads(subprocess.check_output(["git", "show", f"{before}:{filename}"], cwd=root, text=True))
        new = json.loads(subprocess.check_output(["git", "show", f"{after}:{filename}"], cwd=root, text=True))
        if filename == "package.json":
            previous, current = old.get("version"), new.get("version")
            old.pop("version", None)
            new.pop("version", None)
        else:
            old.pop("version", None)
            new.pop("version", None)
            old.get("packages", {}).get("", {}).pop("version", None)
            new.get("packages", {}).get("", {}).pop("version", None)
        if old != new:
            raise ValueError(f"{filename} contains changes beyond version fields")
    if not isinstance(previous, str) or not isinstance(current, str) or version_tuple(current) <= version_tuple(previous):
        raise ValueError("Release version must increase monotonically")


def release_state(repo: str, tag: str) -> str:
    """Look up an exact GitHub release and fail closed on malformed responses."""
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo) or not re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", tag):
        raise ValueError("Invalid repository or release tag")
    raw = subprocess.check_output(["gh", "api", "--paginate", "--slurp", f"repos/{repo}/releases?per_page=100"], text=True)
    pages = json.loads(raw)
    if not isinstance(pages, list) or any(not isinstance(page, list) for page in pages):
        raise ValueError("Malformed paginated release response")
    matches = []
    for page in pages:
        for row in page:
            if not isinstance(row, dict) or type(row.get("id")) is not int or row["id"] <= 0 or not isinstance(row.get("tag_name"), str) or type(row.get("draft")) is not bool:
                raise ValueError("Malformed release record")
            if row["tag_name"] == tag:
                matches.append(row)
    if len(matches) > 1:
        raise ValueError("Duplicate release records for tag")
    if not matches:
        return "absent"
    return "draft" if matches[0]["draft"] else "published"


def release_asset(repo: str, tag: str, asset_name: str, release_url: str | None = None) -> tuple[int, int, str]:
    """Find one exact draft release and its named asset digest."""
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo) or not re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", tag):
        raise ValueError("Invalid repository or release tag")
    if not isinstance(asset_name, str) or not asset_name or len(asset_name) > 255:
        raise ValueError("Invalid release asset name")
    if release_url is not None and (not isinstance(release_url, str) or
            re.fullmatch(rf"https://github\.com/{re.escape(repo)}/releases/tag/[^/?#]+", release_url) is None):
        raise ValueError("Invalid release URL")
    raw = subprocess.check_output(["gh", "api", "--paginate", "--slurp", f"repos/{repo}/releases?per_page=100"], text=True)
    pages = json.loads(raw)
    if not isinstance(pages, list) or any(not isinstance(page, list) for page in pages):
        raise ValueError("Malformed paginated release response")
    matches = []
    for page in pages:
        for row in page:
            if not isinstance(row, dict) or type(row.get("id")) is not int or row["id"] <= 0 or not isinstance(row.get("tag_name"), str) or type(row.get("draft")) is not bool or not isinstance(row.get("assets"), list):
                raise ValueError("Malformed release record")
            if row["tag_name"] == tag:
                if release_url is not None and row.get("html_url") != release_url:
                    raise ValueError("Release URL does not match the exact tag release")
                matches.append(row)
            elif release_url is not None and row.get("html_url") == release_url:
                if isinstance(row.get("tag_name"), str) and row["tag_name"].startswith("untagged-"):
                    continue
                raise ValueError("Release URL resolves to a different tag")
    if len(matches) > 1:
        raise ValueError("Expected exactly one release for tag")
    if not matches:
        if release_url is not None:
            transient = [row for page in pages for row in page
                         if isinstance(row, dict) and row.get("html_url") == release_url
                         and isinstance(row.get("tag_name"), str) and row["tag_name"].startswith("untagged-")]
            if transient:
                raise ReleaseNotReady("Release tag is not visible yet")
        raise ReleaseNotReady("Release is not visible yet")
    if matches[0]["draft"] is not True:
        raise ValueError("Expected a draft release")
    if any(not isinstance(asset, dict) for asset in matches[0]["assets"]):
        raise ValueError("Malformed release asset record")
    if release_url is not None and matches[0].get("html_url") != release_url:
        raise ValueError("Release URL does not match the exact tag release")
    assets = [asset for asset in matches[0]["assets"] if isinstance(asset, dict) and asset.get("name") == asset_name]
    if not assets:
        if matches[0]["assets"]:
            raise ValueError("Unexpected release assets without the required named asset")
        raise ReleaseNotReady("Release asset is not visible yet")
    if len(assets) != 1 or len(matches[0]["assets"]) != 1 or type(assets[0].get("id")) is not int or assets[0]["id"] <= 0:
        raise ValueError("Expected exactly one named release asset")
    if assets[0].get("digest") is None:
        raise ReleaseNotReady("Release asset digest is not available yet")
    if not isinstance(assets[0].get("digest"), str) or not DIGEST.fullmatch(assets[0]["digest"]):
        raise ValueError("Expected exactly one release asset with a valid SHA-256 digest")
    return matches[0]["id"], assets[0]["id"], assets[0]["digest"]


def retry_release_asset(repo: str, tag: str, asset_name: str, release_url: str | None = None,
                        attempts: int = 8, interval: float = 2.0,
                        sleep=None, expected_digest: str | None = None) -> tuple[int, int, str]:
    """Retry only GitHub's transient post-create visibility states."""
    if type(attempts) is not int or not 1 <= attempts <= 30 or type(interval) not in (int, float) or interval < 0:
        raise ValueError("Invalid release lookup retry bounds")
    pause = time.sleep if sleep is None else sleep
    for attempt in range(attempts):
        try:
            result = release_asset(repo, tag, asset_name, release_url)
            if expected_digest is not None and result[2] != expected_digest:
                raise ValueError("Release asset digest does not match the validated ZIP")
            return result
        except ReleaseNotReady:
            if attempt + 1 == attempts:
                raise ValueError("Timed out waiting for release and asset digest")
            pause(interval)
    raise AssertionError("unreachable")


def verify_draft_release(release: dict, release_id: str, tag: str, expected_digest: str,
                         expected_asset_id: int | None = None) -> tuple[int, str]:
    """Validate a direct REST GET response for the exact existing draft and ZIP."""
    if not isinstance(release_id, str) or re.fullmatch(r"[1-9][0-9]*", release_id) is None:
        raise ValueError("Draft release ID must be a positive numeric ID")
    if not isinstance(tag, str) or re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", tag) is None:
        raise ValueError("Invalid expected draft tag")
    if not isinstance(expected_digest, str) or DIGEST.fullmatch(expected_digest) is None:
        raise ValueError("Invalid expected ZIP digest")
    if (not isinstance(release, dict) or type(release.get("id")) is not int or release["id"] <= 0 or
            str(release["id"]) != release_id or release.get("tag_name") != tag or
            release.get("draft") is not True or release.get("prerelease") is not False):
        raise ValueError("Draft ID, tag, draft state, or prerelease state does not match")
    assets = release.get("assets")
    if not isinstance(assets, list) or len(assets) != 1 or not isinstance(assets[0], dict):
        raise ValueError("Draft must contain exactly one release asset")
    asset = assets[0]
    if (type(asset.get("id")) is not int or asset["id"] <= 0 or
            (expected_asset_id is not None and asset["id"] != expected_asset_id) or
            asset.get("name") != "market-quotes.shell-extension.zip" or
            asset.get("digest") != expected_digest):
        raise ValueError("Draft asset ID, name, or digest does not match the validated ZIP")
    return asset["id"], asset["digest"]


def approved_publication(rows: list[dict], sha: str) -> bool:
    """Match the REST associated-PR shape for one merged, labeled master PR."""
    if not isinstance(sha, str) or SHA.fullmatch(sha) is None:
        raise ValueError("Expected a full 40-character lowercase commit SHA")
    matches = []
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("Malformed associated PR record")
        base, labels, merged_at = row.get("base"), row.get("labels"), row.get("merged_at")
        if not isinstance(base, dict) or not isinstance(labels, list) or (merged_at is not None and not isinstance(merged_at, str)):
            raise ValueError("Malformed associated PR record")
        labeled = any(isinstance(label, dict) and label.get("name") == "release:publish" for label in labels)
        if merged_at and row.get("merge_commit_sha") == sha and base.get("ref") == "master" and labeled:
            matches.append(row)
    return len(matches) == 1


def recovery_run(run: dict, jobs_response: dict, sha: str, run_id: str, repo: str) -> None:
    """Validate the real REST run and job shapes before recovery proceeds."""
    if SHA.fullmatch(sha) is None or not run_id.isdigit():
        raise ValueError("Invalid recovery SHA or run ID")
    if (run.get("id") != int(run_id) or run.get("repository", {}).get("full_name") != repo or
            run.get("event") != "push" or run.get("head_branch") != "master" or
            run.get("head_sha") != sha or run.get("conclusion") != "failure" or
            run.get("path", "").split("@")[0] != ".github/workflows/release.yml"):
        raise ValueError("Original Prepare release run identity or conclusion mismatch")
    rows = jobs_response.get("jobs")
    if not isinstance(rows, list):
        raise ValueError("Missing original run jobs")
    expected = {"validate": "success", "checks / source": "success",
                "checks / Required quality checks": "success",
                "checks / GNOME Shell 51 integration": "success", "release": "failure"}
    by_name = {}
    for job in rows:
        name = job.get("name")
        if name in expected:
            by_name.setdefault(name, []).append(job)
    if any(len(by_name.get(name, [])) != 1 for name in expected):
        raise ValueError("Original run is missing or duplicates an expected job")
    for name, conclusion in expected.items():
        job = by_name[name][0]
        if job.get("conclusion") != conclusion or job.get("head_sha", sha) != sha:
            raise ValueError("Original job conclusion or head SHA mismatch")
    release = by_name["release"][0]
    steps = {}
    for step in release.get("steps", []):
        steps.setdefault(step.get("name"), []).append(step.get("conclusion"))
    required = {"Create immutable tag": "success", "Create draft release and upload ZIP": "success",
                "Verify GitHub asset digest": "failure"}
    if any(steps.get(name) != [result] for name, result in required.items()):
        raise ValueError("Original release did not fail at the expected asset verification step")


def recovery_artifact(artifact: dict, artifact_id: str, run_id: str, sha: str, repo: str, outer_path: Path,
                      inner_path: Path, tag: str) -> None:
    """Validate artifact identity, downloaded digest, exact members and package metadata."""
    workflow_run = artifact.get("workflow_run", {})
    repo_id = 1238896248
    if (type(artifact.get("id")) is not int or str(artifact["id"]) != artifact_id or
            artifact.get("name") != "extension-build" or artifact.get("expired") is not False or
            not isinstance(artifact.get("digest"), str) or DIGEST.fullmatch(artifact["digest"]) is None or
            type(workflow_run.get("id")) is not int or str(workflow_run["id"]) != run_id or
            workflow_run.get("repository_id") != repo_id or workflow_run.get("head_repository_id") != repo_id or
            workflow_run.get("head_branch") != "master" or workflow_run.get("head_sha") != sha):
        raise ValueError("Artifact is not the exact original extension-build artifact")
    digest = "sha256:" + hashlib.sha256(outer_path.read_bytes()).hexdigest()
    if digest != artifact["digest"]:
        raise ValueError("Downloaded outer artifact digest mismatch")
    names = {"market-quotes.shell-extension.zip", "market-quotes.shell-extension.zip.sha256"}
    with ZipFile(outer_path) as archive:
        entries = archive.infolist()
        if len(entries) != 2 or set(archive.namelist()) != names or any(e.file_size > 20_000_000 for e in entries) or sum(e.file_size for e in entries) > 20_000_000:
            raise ValueError("Unexpected outer artifact members")
        for name in names:
            target = inner_path.parent / name
            target.write_bytes(archive.read(name))
    checksum = inner_path.with_name(inner_path.name + ".sha256").read_text().strip().split()
    if len(checksum) != 2 or checksum[1] != inner_path.name or checksum[0] != hashlib.sha256(inner_path.read_bytes()).hexdigest():
        raise ValueError("Inner release ZIP checksum mismatch")
    with ZipFile(inner_path) as archive:
        if "metadata.json" not in archive.namelist():
            raise ValueError("Release ZIP metadata is missing")
        metadata = json.loads(archive.read("metadata.json"))
    if metadata.get("version-name") != tag[1:] or metadata.get("uuid") != "market-quotes@vyachean.github.io" or metadata.get("settings-schema") != "org.gnome.shell.extensions.market-quotes":
        raise ValueError("Artifact metadata identity mismatch")


def cli() -> None:
    try:
        command, *args = sys.argv[1:]
        if command == "lookup-release" and len(args) == 2:
            print(release_state(*args))
        elif command == "lookup-release-asset" and len(args) in {3, 4}:
            release_id, asset_id, digest = release_asset(*args)
            print(json.dumps({"id": release_id, "asset_id": asset_id, "digest": digest}))
        elif command == "retry-release-asset" and len(args) in {3, 4, 5}:
            release_id, asset_id, digest = retry_release_asset(*args[:4], expected_digest=args[4] if len(args) == 5 else None)
            print(json.dumps({"id": release_id, "asset_id": asset_id, "digest": digest}))
        elif command == "approved-publication" and len(args) == 1:
            pages = json.load(sys.stdin)
            if not isinstance(pages, list) or any(not isinstance(page, list) for page in pages):
                raise ValueError("Malformed associated PR response")
            rows = [row for page in pages for row in page]
            print("true" if approved_publication(rows, args[0]) else "false")
        elif command == "recovery-run" and len(args) == 5:
            run = json.load(open(args[0], encoding="utf-8"))
            jobs = json.load(open(args[1], encoding="utf-8"))
            recovery_run(run, jobs, args[2], args[3], args[4])
        elif command == "recovery-artifact" and len(args) == 8:
            recovery_artifact(json.load(open(args[0], encoding="utf-8")), args[1], args[2], args[3], args[4],
                              Path(args[5]), Path(args[6]), args[7])
        elif command == "verify-draft-release" and len(args) in {3, 4}:
            asset_id, digest = verify_draft_release(json.load(sys.stdin), args[0], args[1], args[2],
                                                    int(args[3]) if len(args) == 4 else None)
            print(json.dumps({"asset_id": asset_id, "digest": digest}))
        elif command == "verify-version-only" and len(args) == 2:
            verify_version_only(args[0], args[1])
        else:
            raise ValueError("Usage: release_automation.py lookup-release|approved-publication|verify-version-only ARGS")
    except (ValueError, subprocess.CalledProcessError, json.JSONDecodeError) as error:
        raise SystemExit(str(error)) from error


if __name__ == "__main__":
    cli()
