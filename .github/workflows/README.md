# GitHub Actions

- `ci.yml`: required lint, type check, deterministic unit tests, strict schema compilation, extension archive validation and checksum. Runs on PRs (including stacked PRs), pushes to master, manual dispatch and reusable workflow calls. One build; read-only token.
- `provider-health.yml`: weekly and on demand, only in this fork. Probes public provider endpoints for their default pairs with timeouts; reports failures in the job summary. Not a PR gate, not proof of global provider availability, no automatic issues or secrets.
- `release.yml`: manually dispatch on a version tag; runs the same CI and creates a draft GitHub release from the verified archive. No direct commits or pushes to master, no AUR or GNOME Extensions publishing. See [release procedure](../../RELEASE.md).

All actions are pinned to full commit SHAs. Node version comes from `.nvmrc`, dependencies from `package-lock.json`. The only write permission is on the draft release job. Enable Actions in this fork; require the quality check on master after its first successful run.
