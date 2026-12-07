# Development rules

## Quality and architecture

- Target GNOME Shell 51; compatibility must be verified in a real GNOME runtime before a release.
- Native ESM and strict TypeScript, type-aware Oxlint, Oxfmt, Node tests. Use npm ci and the committed lockfile.
- Keep GNOME Shell lightweight. Prefer platform APIs and pure TypeScript modules; dependencies are allowed when their measured benefits justify their cost.
- Run npm run check before merging. Do not weaken strict compiler or lint rules to bypass failures. Track work in GitHub Issues.
- Keep the independent fork UUID `bitcoin-markets@vyachean.github.io`, schema `org.gnome.shell.extensions.bitcoin-markets-vyachean` and provider keys stable. Never reuse the upstream UUID or silently migrate or overwrite settings. Document and test any explicitly agreed identity or settings migration.

## External data and reliability

- Treat every network response, settings value, release manifest and other external input as unknown until runtime validation succeeds. Type assertions are not validation.
- Validate structure, type, permitted values, sizes, numeric bounds, identifiers and expected request identity. Use shared small validators or explicit schemas. A schema library (e.g. Zod) is acceptable if compatible with GJS and the native ESM packaging model; do not add a bundler solely for validation.
- Never execute untrusted object methods, interpret external strings as markup or inject identifiers into a URL without validation.
- HTTPS only; do not automatically follow redirects. Bound response size and time, cancel requests when disabled or reconfigured.
- Keep only validated prices in bounded in-memory history; a failure must not replace a correct quote with invalid data. Mark stale/error states and show last successful receipt time. Distinguish validation from market-price truth: a well-formed API response can still be wrong.
- Isolate provider and indicator failures. No network dependency for enable/disable, preferences, build or deterministic unit tests. Live probes are separate from required CI.
- Validate persisted settings on read and before write; preserve malformed entries for explicit repair/removal rather than silently rewriting or deleting them.
- Add regression tests for malformed, oversized, missing, wrong-type, nonfinite and out-of-range inputs; test outage, cancellation and stale response handling.
- Never claim a security property or runtime behavior is verified until corresponding checks pass.
