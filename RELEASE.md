# Release procedure

1. Prepare one version-only PR from current `master`. Update `package.json.version` and the matching root versions in `package-lock.json`; keep all three values equal. Use a stable numeric tag with three components (for example, `v1.2.0`) and a version greater than every existing stable tag. Keep only one open version PR.
2. Review the PR and wait for its ordinary `pull_request` CI, including GNOME Shell 51 integration. Merge only after all required checks pass. To authorize publication, add the `release:publish` label before merging. An unlabeled version merge prepares a draft release.
3. A merge that changes only the version fields triggers the release workflow. It validates the exact current `master` commit, reruns CI on that SHA, builds and checks the ZIP, creates the stable tag and GitHub draft release, and verifies the uploaded ZIP's GitHub API SHA-256 digest. With the publication label, it publishes only after these checks pass. The release asset is always named `market-quotes.shell-extension.zip`.
4. If the GitHub Actions token cannot create the tag or release, leave the workflow failed and use a maintainer credential with the required repository permissions to create a new tag at the reviewed version commit and upload that commit's CI-verified ZIP to a GitHub release. Verify the tag target and API digest before publishing. Do not move or recreate an existing tag, or replace assets on a published release. If an exact tag or release already exists, stop and investigate rather than reusing it.

The automated flow does not publish to AUR or GNOME Extensions. Follow [Extstream's publishing guide](https://github.com/Vyachean/extstream/blob/main/docs/extension-publishing.md): it requires a stable GitHub Release, a stable ZIP asset name, and a GitHub API SHA-256 digest. A separate checksum asset is optional.

## Extstream version display

The package step sets metadata `version-name` from `package.json.version`; it is checked in the built ZIP. Extstream reads `version-name` from the GNOME-reported extension metadata for its installed-version display. Existing installations that show an unknown version keep their old metadata until Extstream delivers the next release. Register or update the source in Extstream, allow the update to be delivered, then restart GNOME Shell for the updated extension tree to be read. Existing extension files and settings are not rewritten simply by upgrading Extstream.

Keep this fork's UUID `market-quotes@vyachean.github.io` and settings schema `org.gnome.shell.extensions.market-quotes` independent. See the README for installation and migration notes. Native updates do not create a rollback backup; retain a previously verified ZIP for manual rollback.
