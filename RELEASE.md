# Release process

1. Merge reviewed changes to master only after required CI checks pass. Confirm both required checks, including the real headless GNOME Shell 51 integration test and GTK preferences localization. Review scheduled live API results separately. The quality job also verifies the exact built ZIP with the published Extstream 1.0.0 binary, pinned by SHA-256.
2. Update `package.json` and both version entries in `package-lock.json` in a reviewed PR. The release gate requires the tag to exactly match the package version with a `v` prefix. Keep the independent fork UUID `market-quotes@vyachean.github.io` and settings schema `org.gnome.shell.extensions.market-quotes`; GNOME metadata `version`, if present, is a positive integer independent of SemVer.
3. Create a new SemVer-style tag on the verified master commit, e.g. `v1.2.3`. Stable tags must have three numeric components without leading zeroes; suffixes are reserved for prereleases.
4. Dispatch the release workflow against that tag:

   ```sh
   gh workflow run release.yml --ref v1.2.3 --repo Vyachean/gnome-extension-market-quotes
   ```

5. The workflow validates the tag, runs the shared quality/build workflow and creates a **draft** GitHub release with ZIP and SHA256 checksum. Review the archive and release notes. Tags with a prerelease suffix are automatically marked as prereleases. Publish manually only when runtime validation is recorded.

There is no automatic AUR or GNOME Extensions publication and no workflow directly modifies master. Do not reuse or overwrite published version tags.

## Installation and rollback

Publish a standard extension ZIP with a stable asset filename and GitHub asset SHA-256 digest, following [Extstream's publishing guide](https://github.com/Vyachean/extstream/blob/main/docs/extension-publishing.md). No separate installer is maintained. Use consistent numeric stable tags and verify the published asset digest, archive eligibility, and registration with Extstream. The independent fork has its own UUID and GSettings path; refer to the README for explicit migration from the upstream extension. Manual verified ZIP installation remains available.
