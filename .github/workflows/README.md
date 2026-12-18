# Workflow overview

- `ci.yml`: required quality, packaging, Extstream package verification, and GNOME Shell 51 integration checks. It also accepts an exact source SHA when called by the release workflow.
- `prepare-version.yml`: calculates the next stable version and opens or reuses the single version-only PR to `master`.
- `release.yml`: handles a version-only merge on current `master`, reruns CI on that exact commit, creates a stable tag and draft GitHub release with the standard ZIP asset, and checks the uploaded asset's GitHub API digest. It publishes only when the merged PR has the `release:publish` label. Permission failures are handled through the manual fallback in `RELEASE.md`; the workflow does not retry historical releases or mutate existing tags and published assets.
- `provider-health.yml`: runs scheduled, bounded provider health probes with no effect on release eligibility.
