# Release process

1. Merge reviewed changes to master only after required CI checks pass. Confirm actual GNOME compatibility, preferences, settings migration and disable/enable behavior separately; CI is not a desktop runtime test.
2. Update version metadata if needed in a reviewed PR. Keep the existing extension UUID and settings schema; GNOME metadata `version`, if present, is an integer.
3. Create a new SemVer tag on the verified master commit, e.g. `v1.2.3`.
4. Dispatch the release workflow against that tag:

   ```sh
   gh workflow run release.yml --ref v1.2.3 --repo Vyachean/gnome-shell-bitcoin-markets
   ```

5. The workflow validates the tag, runs the shared quality/build workflow and creates a **draft** GitHub release with ZIP and SHA256 checksum. Review the archive and release notes. Mark as prerelease if appropriate and publish manually only when runtime validation is recorded.

There is no automatic AUR or GNOME Extensions publication and no workflow directly modifies master. Do not reuse or overwrite published version tags.

## Installation and rollback

Download the ZIP and checksum from the intended release, verify `sha256sum -c gnome-shell-bitcoin-markets.zip.sha256`, then install with `gnome-extensions install --force gnome-shell-bitcoin-markets.zip`. Log out and back in if the shell must reload the extension. Use the same procedure with a previous known-good archive for rollback. Back up existing extension settings before testing upgrades.
