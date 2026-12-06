# Modernization roadmap

Target GNOME Shell 51 first; keep the existing UUID, GSettings schema, provider keys and indicator formats. No architectural rewrite or new runtime dependencies without a demonstrated need.

## 1. Compatibility and correctness
- Review existing PR #1 (GNOME 50 and cleanup), compare upstream changes, and integrate the useful fixes.
- Validate GNOME 51 against https://gjs.guide/extensions/upgrading/gnome-shell-51.html and https://gjs.guide/extensions/review-guidelines/review-guidelines.html.
- Test the installed archive: preferences, multiple indicators, changing settings, repeated enable/disable, network outage and recovery.
- Verify price direction, error text and status visibility. Preserve settings across upgrades; handle malformed entries safely.

## 2. Polling and providers
- Prevent stale async callbacks, concurrent duplicate requests and callbacks after disable; bound cache/history and test retry/cancellation.
- Validate provider payloads, finite positive prices and errors; verify supported BTC, ETH and GEL pairs without inventing conversions.
- Use deterministic fixture tests for CI; isolate live API checks from required checks.

## 3. Quality and delivery
- Upgrade build dependencies and GNOME typings; enforce strict TypeScript (including noImplicitAny), evaluate a fast lint/format setup.
- Make lint, type checks, unit tests and packaging mandatory; use locked installs, minimal workflow permissions, concurrency cancellation and avoid repeated builds.
- Review overlapping release and AUR automation; do not publish or enable external distribution without a verified release process.
- Document fork installation, update and rollback; preserve attribution and license.
- Review compact UI and localization; avoid unnecessary features.

## Acceptance
Required automated checks pass, GNOME 51 installation and preferences work, disable cleans resources without late callbacks, settings survive upgrades and network failures recover gracefully. Record runtime evidence before claiming compatibility or publishing a release. Use logical PRs and squash merges.

The compatibility branch is based on PR #1; its GNOME 51 metadata is a candidate pending runtime validation, not a verified release.
