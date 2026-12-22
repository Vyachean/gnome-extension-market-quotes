# Development and runtime checks

Use Node 24 or newer and `npm ci --ignore-scripts` with the committed lockfile. Run the smallest relevant checks during iteration; `npm run check` remains the full pre-merge gate. The CI workflow also runs Python release-tool tests and the GNOME Shell integration job.

- `npm run typecheck`, `npm run lint`, and `npm run format:check` check TypeScript without building.
- `npm run build && node --test build/test/NAME.js` runs a selected compiled Node test; `npm test` runs all Node tests after building.
- `npm run build && npm run test:gjs` runs the offline GJS smoke tests; GJS and Soup 3 introspection data must be installed.
- `scripts/runtime-diagnostics.sh` lists local prerequisites and versions. `scripts/runtime-diagnostics.sh test-results/shell.log` filters a saved log for useful failure lines; inspect the complete log too. Logs can contain sensitive data; review them before sharing. For a real host session, the manual journal command in the README is available separately.

## ProPR executor setup and measurement

Run `.propr/setup.sh` to install the committed lockfile with `npm ci --ignore-scripts`; it can be rerun. Use Node 24 or newer on PATH before running it and the checks.

On December 20, 2026, in the ProPR executor, the default Node was 22.23.4; with Node 24.24.0 on PATH, two consecutive `time .propr/setup.sh` runs took 1.234 s and 1.135 s (warm npm cache). `time npm run check` took 3.306 s and passed typecheck, type-aware lint, formatting, build and all 125 Node tests, then failed in the network GJS smoke test: Debian GJS 1.74.2 lacks `Array.toSorted`. The independently run lifecycle and rate-limit GJS smoke tests passed (0.409 s and 0.097 s), as did `time npm run package` (0.265 s). Times are executor-specific, not performance guarantees.

The executor provided unzip, gettext, GLib schema tools, Soup 3, GTK 4 and xauth. It did not provide GNOME Shell or Docker. Native GNOME 51 runtime verification and screenshot checks were therefore unavailable inside ProPR; the isolated integration job remains a CI gate, and screenshot work remains in PR #60. Run the full check with a compatible GJS and verify a real GNOME 51 runtime before release.

## GNOME 51 isolated integration

With Docker, Node 24, gettext, GLib schema tools, zip and unzip installed:

```sh
npm ci --ignore-scripts
npm run build && npm run package
time scripts/shell-integration.sh
```

The script verifies the archive checksum and reproduces CI's image, offline run and success-marker checks. It copies compiled fixtures to a temporary Docker build context and writes the complete output to `test-results/shell.log`. Docker's build cache reuses unchanged image layers, including the Fedora/GNOME packages; the final fixture layer changes when compiled tests change. A cold build needs network access for Fedora packages. Re-run the script for a warm build; `docker build --no-cache` with an equivalent context can force package refresh. This uses an available Docker daemon; do not mount its socket into a container or grant an agent unrestricted host Docker access. The test container gets only the archive read-only, no host home, display or buses, and no runtime network. It starts its own system bus and unprivileged Shell session. Container execution does not replace release verification on a real GNOME 51 desktop.

The image already uses BuildKit's GNOME 51 cache in CI. The [Dash Suggestions pilot](https://github.com/Vyachean/gnome-extension-dash-suggestions/issues/88) is still being evaluated; its independent system-image layout has not yet been demonstrated here. Screenshot work is tracked separately in [#58](https://github.com/Vyachean/gnome-extension-market-quotes/issues/58) and [PR #60](https://github.com/Vyachean/gnome-extension-market-quotes/pull/60); do not duplicate it or the performance work in #19.

The Market acceptance run fetches the exact public v1.1.6 ZIP with a pinned digest
before starting the network-disabled container. Inside, it inspects the release
archive and exercises the candidate with `gnome-shell-test-tool`, then runs the
documented dconf transfer against separate original and fork paths and checks the
fork settings after another Shell launch. The fixture has no logged-in desktop
session, so it does not invoke `gnome-extensions install` or observe the Extensions
app. The public archive and candidate may also have the same version during
development; this run proves restart persistence, not an in-place version upgrade.
Those host observations remain optional and are not reported as CI evidence.

For version-matched APIs, see GNOME Shell 51's [test tool](https://github.com/GNOME/gnome-shell/blob/51.0/src/gnome-shell-test-tool.in), [scripting API](https://github.com/GNOME/gnome-shell/blob/51.0/js/ui/scripting.js), and [login manager](https://github.com/GNOME/gnome-shell/blob/51.0/js/misc/loginManager.js).
