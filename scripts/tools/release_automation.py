"""Pure helpers for the guarded release preparation workflows."""
from __future__ import annotations

import json
import hashlib
import os
import re
import subprocess
import sys
import time
from pathlib import Path

STABLE = re.compile(r"(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\Z")
SHA = re.compile(r"[0-9a-f]{40}\Z")


def version_tuple(version: str) -> tuple[int, int, int]:
    match = STABLE.fullmatch(version)
    if match is None:
        raise ValueError("Expected stable SemVer")
    return tuple(map(int, match.groups()))


def validate_sha(sha: str) -> str:
    if not isinstance(sha, str) or SHA.fullmatch(sha) is None:
        raise ValueError("Expected a full 40-character lowercase commit SHA")
    return sha


def verify_tag_mutation(*, action: str, sha: str, master_sha: str,
                        stable_tags: list[str], tag: str, candidate_tag_matches: bool = False) -> None:
    """Recheck source freshness and stable-tag ordering at the tag mutation gate."""
    validate_sha(sha)
    validate_sha(master_sha)
    if action not in {"prepare", "retry"}:
        raise ValueError("Invalid release action")
    if action != "retry" and master_sha != sha:
        raise ValueError("Master advanced during CI; refusing release action")
    if not re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", tag):
        raise ValueError("Invalid stable release tag")
    candidate = version_tuple(tag[1:])
    if tag in stable_tags and not candidate_tag_matches:
        raise ValueError("Existing candidate tag does not point to the validated source SHA")
    prior = []
    for existing in stable_tags:
        if existing == tag:
            continue
        if re.fullmatch(r"v[0-9]+\.[0-9]+\.[0-9]+", existing):
            prior.append(version_tuple(existing[1:]))
    if prior and candidate <= max(prior):
        raise ValueError("Release version must exceed every existing stable tag")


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


def release_action(*, old_version: str | None, version: str, retry: bool, tag_exists: bool,
                   tag_sha_matches: bool, release_state: str, ci_success: bool,
                   source_is_current_master: bool) -> str:
    """Workflow decision gate; release_state is absent, draft, published, or error."""
    version_tuple(version)
    if not ci_success or (not retry and not source_is_current_master):
        raise ValueError("CI must pass for the exact current master commit")
    if not retry and old_version is not None and version_tuple(version) == version_tuple(old_version):
        return "noop"
    if release_state == "error":
        raise ValueError("Could not determine GitHub release state")
    if release_state == "published" and not (not retry and tag_exists and tag_sha_matches):
        raise ValueError("Published releases are immutable")
    if retry:
        if tag_exists and not tag_sha_matches:
            raise ValueError("Existing tag points to a different commit")
        if old_version is not None:
            raise ValueError("Retry must be explicit")
        return "retry"
    if old_version is None:
        raise ValueError("Push event requires a previous package version")
    if version_tuple(version) <= version_tuple(old_version):
        raise ValueError("Release version must increase monotonically")
    if tag_exists and not tag_sha_matches:
        raise ValueError("Existing tag points to a different commit")
    if release_state not in {"absent", "draft", "published"}:
        raise ValueError("Unexpected release state")
    return "prepare"


def release_allowed(*, intentional_version_change: bool, ci_success: bool, ci_skipped: bool,
                    tag_exists: bool, release_exists: bool, published: bool,
                    retry: bool = False, source_is_current_master: bool = True) -> bool:
    if not ci_success or ci_skipped or published or not source_is_current_master:
        return False
    if retry:
        return not published
    return intentional_version_change and not tag_exists and not release_exists


def verify_version_only(before: str, after: str, root: Path = Path(".")) -> None:
    """Require package and lock changes to be version-only, with no other files touched."""
    validate_sha(before)
    validate_sha(after)
    changed = subprocess.check_output(["git", "diff", "--name-only", before, after], cwd=root, text=True).splitlines()
    if sorted(changed) != ["package-lock.json", "package.json"]:
        raise ValueError("Release commit must change only package.json and package-lock.json")
    for filename in changed:
        old = json.loads(subprocess.check_output(["git", "show", f"{before}:{filename}"], cwd=root, text=True))
        new = json.loads(subprocess.check_output(["git", "show", f"{after}:{filename}"], cwd=root, text=True))
        if filename == "package.json":
            old.pop("version", None); new.pop("version", None)
        else:
            old.pop("version", None); new.pop("version", None)
            old.get("packages", {}).get("", {}).pop("version", None)
            new.get("packages", {}).get("", {}).pop("version", None)
        if old != new:
            raise ValueError(f"{filename} contains changes beyond version fields")
    old_pkg = json.loads(subprocess.check_output(["git", "show", f"{before}:package.json"], cwd=root, text=True))
    new_pkg = json.loads(subprocess.check_output(["git", "show", f"{after}:package.json"], cwd=root, text=True))
    if version_tuple(new_pkg["version"]) <= version_tuple(old_pkg["version"]):
        raise ValueError("Release version must increase monotonically")


def exact_release(repo: str, tag: str) -> dict | None:
    """Return the one exact tag release from the authenticated paginated API."""
    if not re.fullmatch(r"[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+", repo) or not re.fullmatch(r"v[0-9A-Za-z.+-]+", tag):
        raise ValueError("Invalid repository or release tag")
    raw = subprocess.check_output(
        ["gh", "api", "--paginate", "--slurp", f"repos/{repo}/releases?per_page=100"], text=True
    )
    pages = json.loads(raw)
    if not isinstance(pages, list) or any(not isinstance(page, list) for page in pages):
        raise ValueError("Malformed paginated release response")
    rows = []
    for page in pages:
        for row in page:
            if not isinstance(row, dict) or type(row.get("id")) is not int or row["id"] <= 0:
                raise ValueError("Malformed release record")
            if not isinstance(row.get("tag_name"), str) or type(row.get("draft")) is not bool:
                raise ValueError("Malformed release record")
            if row["tag_name"] == tag:
                rows.append(row)
    if len(rows) > 1:
        raise ValueError("Duplicate release records for tag")
    if not rows:
        return None
    row = rows[0]
    return row


def wait_for_exact_release(repo: str, tag: str, *, attempts: int = 8, delay: float = 1.0) -> dict | None:
    """Bounded retry for the short delay between release creation and list visibility."""
    for attempt in range(attempts):
        row = exact_release(repo, tag)
        if row is not None:
            return row
        if attempt + 1 < attempts:
            time.sleep(delay)
    return None


def approved_publication(rows: list[dict], sha: str) -> bool:
    """Match the REST associated-PR shape, whose merged status is merged_at."""
    validate_sha(sha)
    matches = []
    for row in rows:
        if not isinstance(row, dict):
            raise ValueError("Malformed associated PR record")
        base = row.get("base")
        labels = row.get("labels")
        merged_at = row.get("merged_at")
        if not isinstance(base, dict) or not isinstance(labels, list):
            raise ValueError("Malformed associated PR record")
        if merged_at is not None and not isinstance(merged_at, str):
            raise ValueError("Malformed associated PR merged_at")
        approved = any(isinstance(label, dict) and label.get("name") == "release:publish" for label in labels)
        if merged_at and row.get("merge_commit_sha") == sha and base.get("ref") == "master" and approved:
            matches.append(row)
    return len(matches) == 1


def recovery_source(event: dict, pr: dict, permission: dict, repository: str) -> str:
    """Validate an explicit trusted labeled event against the authoritative merged PR."""
    if not all(isinstance(value, dict) for value in (event, pr, permission)):
        raise ValueError("Malformed recovery authorization data")
    event_repository = event.get("repository")
    if event.get("action") != "labeled" or not isinstance(event_repository, dict) or event_repository.get("full_name") != repository:
        raise ValueError("Not a recovery label event for this repository")
    label = event.get("label")
    if not isinstance(label, dict) or label.get("name") != "release:recover":
        raise ValueError("Recovery requires the dedicated release:recover label")
    event_pr = event.get("pull_request")
    if not isinstance(event_pr, dict) or type(event_pr.get("number")) is not int:
        raise ValueError("Malformed event pull request")
    if type(pr.get("number")) is not int or pr["number"] != event_pr["number"] or not isinstance(pr.get("merged_at"), str):
        raise ValueError("Pull request is not authoritatively merged")
    for key in ("base", "head"):
        endpoint = pr.get(key)
        if not isinstance(endpoint, dict) or not isinstance(endpoint.get("repo"), dict):
            raise ValueError("Malformed pull request repository")
        if endpoint["repo"].get("full_name") != repository:
            raise ValueError("Fork pull requests cannot recover releases")
    if pr["base"].get("ref") != "master":
        raise ValueError("Recovery pull request must target master")
    labels = pr.get("labels")
    if not isinstance(labels, list) or not any(isinstance(item, dict) and item.get("name") == "release:recover" for item in labels):
        raise ValueError("Recovery label is no longer present")
    sender = event.get("sender")
    if not isinstance(sender, dict) or not isinstance(sender.get("login"), str):
        raise ValueError("Malformed event sender")
    permission_user = permission.get("user")
    if not isinstance(permission_user, dict) or permission_user.get("login") != sender["login"]:
        raise ValueError("Repository permission response does not match event sender")
    if permission.get("permission") not in {"admin", "maintain", "write"}:
        raise ValueError("Event sender lacks trusted repository write permission")
    sha = validate_sha(pr.get("merge_commit_sha"))
    event_base = event_pr.get("base")
    if event_pr.get("merged") is not True or not isinstance(event_base, dict) or event_base.get("ref") != "master":
        raise ValueError("Event PR must be merged into master")
    return sha


def release_state(repo: str, tag: str) -> str:
    row = exact_release(repo, tag)
    return "absent" if row is None else ("draft" if row["draft"] else "published")


def verify_release(repo: str, tag: str, action: str) -> dict | None:
    row = exact_release(repo, tag)
    if row is None:
        return None
    if action not in {"prepare", "retry"} or (row["draft"] is not True and not (action == "prepare" and row["draft"] is False)):
        raise ValueError("Release exists and cannot be safely resumed")
    return row


def resume_release(repo: str, tag: str, action: str, assets: list[str]) -> None:
    row = verify_release(repo, tag, action)
    if row is None:
        args = ["gh", "release", "create", tag]
        if "-" in tag:
            args.append("--prerelease")
        args.extend(["--verify-tag", "--draft", "--generate-notes", "--title", tag])
        subprocess.run(args, check=True)
        row = wait_for_exact_release(repo, tag)
    if row is None:
        raise ValueError("Draft release was not created")
    if row["draft"] is not True:
        expected = {Path(asset).name: "sha256:" + hashlib.sha256(Path(asset).read_bytes()).hexdigest() for asset in assets}
        if release_asset_digests(row) != expected:
            raise ValueError("Published release assets do not match the validated build")
        return
    # Re-resolve the exact record immediately before upload; a published release is immutable.
    current = exact_release(repo, tag)
    if current is None or current["id"] != row["id"] or current["tag_name"] != tag or current["draft"] is not True:
        raise ValueError("Release identity changed; refusing upload")
    # Upload directly to this release ID, so a concurrent or stale tag lookup
    # cannot redirect assets to another release record.
    existing = current.get("assets")
    if not isinstance(existing, list):
        raise ValueError("Malformed release assets")
    expected_names = {Path(asset).name for asset in assets}
    for old in existing:
        if isinstance(old, dict) and old.get("name") in expected_names:
            if type(old.get("id")) is not int or old["id"] <= 0:
                raise ValueError("Malformed existing release asset")
            subprocess.run(["gh", "api", f"repos/{repo}/releases/assets/{old['id']}", "--method", "DELETE"], check=True)
    for asset in assets:
        name = Path(asset).name
        subprocess.run(["gh", "api", f"https://uploads.github.com/repos/{repo}/releases/{row['id']}/assets?name={name}",
                        "--method", "POST", "--input", asset,
                        "--header", "Content-Type: application/octet-stream"], check=True)
    uploaded = wait_for_exact_release(repo, tag)
    expected = {Path(asset).name: "sha256:" + hashlib.sha256(Path(asset).read_bytes()).hexdigest() for asset in assets}
    if uploaded is None or uploaded.get("id") != row["id"] or uploaded.get("draft") is not True:
        raise ValueError("Draft identity changed or disappeared after upload")
    if release_asset_digests(uploaded) != expected:
        raise ValueError("Draft release assets do not match the validated build")


def release_asset_digests(record: dict) -> dict[str, str]:
    assets = record.get("assets")
    if not isinstance(assets, list):
        raise ValueError("Malformed release assets")
    actual: dict[str, str] = {}
    for asset in assets:
        if not isinstance(asset, dict) or not isinstance(asset.get("name"), str):
            raise ValueError("Malformed release asset")
        digest = asset.get("digest")
        if not isinstance(digest, str) or re.fullmatch(r"sha256:[0-9a-f]{64}", digest) is None:
            raise ValueError("Release asset has no valid SHA-256 digest")
        if asset["name"] in actual:
            raise ValueError("Duplicate release asset name")
        actual[asset["name"]] = digest
    return actual


def publish_release(repo: str, tag: str, expected_assets: dict[str, str]) -> None:
    """Publish only the exact draft whose uploaded asset names and digests match."""
    row = exact_release(repo, tag)
    if row is None:
        raise ValueError("Release does not exist")
    if release_asset_digests(row) != expected_assets:
        raise ValueError("Uploaded release asset names or digests do not match")
    if row["draft"] is not True:
        return
    current = exact_release(repo, tag)
    if current is None or current.get("id") != row["id"] or current.get("draft") is not True:
        raise ValueError("Release identity changed; refusing publication")
    if release_asset_digests(current) != expected_assets:
        raise ValueError("Uploaded release assets changed; refusing publication")
    subprocess.run(["gh", "api", f"repos/{repo}/releases/{row['id']}", "--method", "PATCH",
                    "-F", "draft=false"], check=True)


def cli() -> None:
    try:
        command, repo, tag, *args = sys.argv[1:]
        if command == "lookup-release" and not args:
            print(release_state(repo, tag))
        elif command == "verify-release" and len(args) == 1:
            verify_release(repo, tag, args[0])
        elif command == "resume-release" and len(args) >= 2:
            resume_release(repo, tag, args[0], args[1:])
        elif command == "publish-release" and len(args) == 4:
            publish_release(repo, tag, {args[0]: "sha256:" + args[1], args[2]: "sha256:" + args[3]})
        else:
            raise ValueError("Usage: release_automation.py lookup-release|verify-release|resume-release|publish-release REPO TAG [ARGS...]")
    except (ValueError, subprocess.CalledProcessError, json.JSONDecodeError) as exc:
        raise SystemExit(str(exc)) from exc


if __name__ == "__main__":
    if len(sys.argv) >= 2 and sys.argv[1] in {"lookup-release", "verify-release", "resume-release", "publish-release"}:
        cli()
    elif len(sys.argv) == 3 and sys.argv[1] == "approved-publication":
        try:
            pages = json.load(sys.stdin)
            if not isinstance(pages, list) or any(not isinstance(page, list) for page in pages):
                raise ValueError("Malformed associated PR response")
            print("true" if approved_publication([row for page in pages for row in page], sys.argv[2]) else "false")
        except (ValueError, json.JSONDecodeError) as exc:
            raise SystemExit(str(exc)) from exc
    elif len(sys.argv) == 4 and sys.argv[1] == "verify-version-only":
        try:
            verify_version_only(sys.argv[2], sys.argv[3])
        except (ValueError, subprocess.CalledProcessError) as exc:
            raise SystemExit(str(exc)) from exc
    elif len(sys.argv) == 5 and sys.argv[1] == "authorize-recovery":
        try:
            event, pr, permission = (json.loads(Path(path).read_text(encoding="utf-8")) for path in sys.argv[2:5])
            print(recovery_source(event, pr, permission, os.environ["GH_REPO"]))
        except (ValueError, OSError, KeyError, json.JSONDecodeError) as exc:
            raise SystemExit(str(exc)) from exc
    else:
        raise SystemExit("Usage: release_automation.py verify-version-only BEFORE_SHA AFTER_SHA")
