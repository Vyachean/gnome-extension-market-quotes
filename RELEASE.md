# Release process

1. Merge reviewed changes to master only after required CI checks pass. Confirm both required checks, including the real headless GNOME Shell 51 integration test and GTK preferences localization. Review scheduled live API results separately.
2. Update version metadata if needed in a reviewed PR. Keep the existing extension UUID and settings schema; GNOME metadata `version`, if present, is an integer.
3. Create a new SemVer tag on the verified master commit, e.g. `v1.2.3`.
4. Dispatch the release workflow against that tag:

   ```sh
   gh workflow run release.yml --ref v1.2.3 --repo Vyachean/gnome-shell-bitcoin-markets
   ```

5. The workflow validates the tag, runs the shared quality/build workflow and creates a **draft** GitHub release with ZIP, SHA256 checksum and the tested updater. Review the archive and release notes. Mark as prerelease if appropriate and publish manually only when runtime validation is recorded.

There is no automatic AUR or GNOME Extensions publication and no workflow directly modifies master. Do not reuse or overwrite published version tags.

## Installation and rollback

Use the published `bitcoin-markets-update.py` with `install`, `update`, `check`, or `rollback`. For an explicitly chosen release use `install-local ZIP SHA256 --tag TAG`. The updater validates the archive, keeps the previous installation and leaves settings untouched. Log out and back in after changing an installation. A full desktop session test remains useful before publishing.