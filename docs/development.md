# Development and runtime checks

Use Node 24 or newer and `npm ci --ignore-scripts` with the committed lockfile. Run the smallest relevant checks during iteration; `npm run check` remains the full pre-merge gate. The CI workflow also runs Python release-tool tests and the GNOME Shell integration job.

- `npm run typecheck`, `npm run lint`, and `npm run format:check` check TypeScript without building.
- `npm run build && node --test build/test/NAME.js` runs a selected compiled Node test; `npm test` runs all Node tests after building.
- `npm run build && npm run test:gjs` runs the offline GJS smoke tests; GJS and Soup 3 introspection data must be installed.
- `scripts/runtime-diagnostics.sh` lists local prerequisites and versions. `scripts/runtime-diagnostics.sh test-results/shell.log` filters a saved log for useful failure lines; inspect the complete log too. Logs can contain sensitive data; review them before sharing. For a real host session, the manual journal command in the README is available separately.

## GNOME 51 isolated integration

With Docker, Node 24, gettext, GLib schema tools, zip and unzip installed:

```sh
npm ci --ignore-scripts
npm run build && npm run package
time scripts/shell-integration.sh
```

The script verifies the archive checksum and reproduces CI's image, offline run and success-marker checks. It copies compiled fixtures to a temporary Docker build context and writes the complete output to `test-results/shell.log`. Docker's build cache reuses unchanged image layers, including the Fedora/GNOME packages; the final fixture layer changes when compiled tests change. A cold build needs network access for Fedora packages. Re-run the script for a warm build; `docker build --no-cache` with an equivalent context can force package refresh. This uses an available Docker daemon; do not mount its socket into a container or grant an agent unrestricted host Docker access. The test container gets only the archive read-only, no host home, display or buses, and no runtime network. It starts its own system bus and unprivileged Shell session. Container execution does not replace release verification on a real GNOME 51 desktop.

The image already uses BuildKit's GNOME 51 cache in CI. The [Dash Suggestions pilot](https://github.com/Vyachean/gnome-extension-dash-suggestions/issues/88) is still being evaluated; its independent system-image layout has not yet been demonstrated here. Screenshot work is tracked separately in [#58](https://github.com/Vyachean/gnome-extension-market-quotes/issues/58) and [PR #60](https://github.com/Vyachean/gnome-extension-market-quotes/pull/60); do not duplicate it or the performance work in #19.

For version-matched APIs, see GNOME Shell 51's [test tool](https://github.com/GNOME/gnome-shell/blob/51.0/src/gnome-shell-test-tool.in), [scripting API](https://github.com/GNOME/gnome-shell/blob/51.0/js/ui/scripting.js), and [login manager](https://github.com/GNOME/gnome-shell/blob/51.0/js/misc/loginManager.js).
