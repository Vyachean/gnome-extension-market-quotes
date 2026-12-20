# Development rules

Managers: see [task-setter workflow](docs/task-setter-workflow.md).

## Quality and architecture

- Target GNOME Shell 51; compatibility must be verified in a real GNOME runtime before a release.
- Native ESM and strict TypeScript, type-aware Oxlint, Oxfmt, Node tests. Use npm ci and the committed lockfile.
- Keep GNOME Shell lightweight. Prefer platform APIs and pure TypeScript modules; dependencies are allowed when their measured benefits justify their cost.
- Run npm run check before merging. Do not weaken strict compiler or lint rules to bypass failures. Track work in GitHub Issues.
- For requested releases or releases by the manager acting on the owner's standing approval, use the authenticated maintainer-agent GitHub App to open a version-only PR from current `master`; keep only one open version PR. Publication requires explicit review and the `release:publish` PR label. Never bypass held Actions approval or publish a draft during workflow implementation.
- Keep the independent fork UUID `market-quotes@vyachean.github.io`, schema `org.gnome.shell.extensions.market-quotes` and provider keys stable. Never reuse the upstream UUID or silently migrate or overwrite settings. Document and test any explicitly agreed identity or settings migration.

## Scope and simplicity

- Prioritize user-visible improvements, demonstrated reliability problems and measured performance issues. Prefer the smallest sufficient solution; avoid speculative abstractions, refactors and hypothetical edge-case work.
- Keep working release infrastructure unchanged unless a demonstrated defect or explicit requirement warrants a change. Finish existing tasks without expanding their scope; weigh practical benefit against maintenance cost. Preserve existing safety and CI gates.

## Efficient preflight and handoff

- Select the smallest sufficient set of local checks based on changed files, affected behavior and regression risk. Run cheap relevant checks early; run targeted regression tests after implementation. Avoid repeated full suites, unrelated checks and expensive runtime setup when required CI already covers them.
- For TypeScript changes, run typecheck, type-aware lint and formatting checks before handoff; build and run affected Node tests when behavior changes. Use broader tests for shared infrastructure or cross-cutting changes. For translations, packaging or workflows, run the relevant gettext, packaging, syntax or offline workflow tests instead. Documentation-only changes need only relevant documentation/diff checks.
- Fix known failures attributable to the change before declaring it ready. Do not suppress checks, weaken rules or remove tests to obtain a pass. If a required check cannot run locally, identify the missing prerequisite and rely on the corresponding CI gate; do not claim it passed.
- Report the checks actually run, their results, remaining acceptance gaps and any checks deferred to CI. An incomplete or failing change is not ready for acceptance; report a genuine blocker explicitly rather than claiming completion.
- Local preflight complements, not replaces, required CI and release/runtime verification. Keep the full merge gate unchanged.

## Targeted development commands

- See [development and runtime checks](docs/development.md) for targeted Node, GJS and isolated GNOME 51 commands, diagnostics, prerequisites and upstream API references.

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
