# Release process

1. Merge reviewed changes to master only after both required checks pass, including the GNOME Shell 51 integration and GTK preferences localization. Review scheduled live API results separately. The quality job verifies the archive with the published Extstream 1.0.0 binary, pinned by SHA-256.
2. In Actions, run **Prepare version PR** against `master` and choose patch, minor, or major. It validates the current stable SemVer and proposes a focused PR changing only `package.json` and the two root version fields in `package-lock.json`. Review and merge it normally; no workflow pushes to master. UUID, settings schema, dependency resolutions and the independent positive integer GNOME metadata version are preserved.
3. GitHub suppresses `pull_request` workflow events caused by `GITHUB_TOKEN`-created PRs. For this fork, a maintainer must open the generated PR and run **CI** with `workflow_dispatch` against its `release/version-X.Y.Z` branch; verify both named required jobs passed on the PR head before merging. Do not approve or merge the PR on behalf of its author. This uses the built-in token with only contents and pull request write access for the preparation job; no PAT or App secret is needed. If Actions is configured to require approval for first-time workflow runs, a maintainer must approve the run.
4. A merge that changes package version on master triggers the release workflow. It validates that the change is intentional and current, runs the reusable CI workflow on that exact commit, checks its archive/checksum, then creates the matching immutable tag and a **draft** release with generated notes. It never publishes.
5. If a run fails after tagging but before draft creation, resolve the cause and run **Prepare draft release** manually on master with the exact current master SHA in `source_sha`. Retry accepts only a tag already pointing at that SHA, reruns all CI, and refuses existing releases, stale commits or a tag pointing elsewhere. If a draft already exists, inspect it manually; automation will not modify it. Never delete/recreate or move tags. Stable version tags use three numeric components without leading zeroes; prerelease suffixes are not produced by the bump workflow.

   ```sh
   gh workflow run release.yml --ref v1.2.3 --repo Vyachean/gnome-extension-market-quotes
   ```

5. The workflow validates the tag, runs the shared quality/build workflow and creates a **draft** GitHub release with ZIP and SHA256 checksum. Review the archive and release notes. Tags with a prerelease suffix are automatically marked as prereleases. Publish manually only when runtime validation is recorded.

There is no automatic AUR or GNOME Extensions publication and no automatic release publication. Workflow write permissions are limited to version branch/PR creation and tag/draft creation. Actions-created PR checks require the maintainer dispatch step above. Configure master protection and tag rules independently; do not weaken required checks or permit tag updates. Confirm the #13 ruleset allows the workflow's initial tag creation while prohibiting updates/deletion.

## Installation and rollback

Publish a standard extension ZIP with a stable asset filename and GitHub asset SHA-256 digest, following [Extstream's publishing guide](https://github.com/Vyachean/extstream/blob/main/docs/extension-publishing.md). No separate installer is maintained. Use consistent numeric stable tags and verify the published asset digest, archive eligibility, and registration with Extstream. The independent fork has its own UUID and GSettings path; refer to the README for explicit migration from the upstream extension. Manual verified ZIP installation remains available.
