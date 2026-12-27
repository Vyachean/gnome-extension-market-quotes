# EGO lifecycle audit and decision proposal

**Scope:** source baseline `0be99eed25562b16a6ddd300053fca7018bdf043` (v1.2.3),
GitHub-only distribution. This is a design and audit handoff; it does not change
runtime behavior or the published ZIP. The official references are the [EGO
Review Guidelines](https://gjs.guide/extensions/review-guidelines/review-guidelines.html)
and [Best Practices](https://gjs.guide/extensions/review-guidelines/best-practices.html),
consulted 2026-12-27.

## Decision requested

Choose an enable-owned service whose polling objects, signals, timers, and
in-memory quote state are all released on disable, backed by a small, separate,
private cache checkpoint that restores only bounded cadence and display state
on the next enable. Do not put quote state in the provider-catalog cache or in
GSettings. This is the narrowest viable way found to satisfy the module-scope
storage rule while keeping the documented polling contract.

The checkpoint should contain only validated per-request-URL identity, the
minimal attempt/completion and cooldown deadlines needed to avoid an early
request, plus up to two valid observations per exact pair and URL (or an
equivalent representation retaining the previous value) and source, receipt,
and staleness data needed for replay and freshness. `QuoteHistory` retains at
most two observations and `MarketIndicator` uses both for direction/change; one
observation loses that display after re-enable. Preserve current observation
semantics: older source dates are rejected, same-date revisions replace the
current observation while retaining the prior value, and receipt-age staleness
is independent of source-date ordering. Bound it by entry count and byte size,
versioned, atomically replaced in a distinct file under the existing private
user cache directory, and treated as untrusted input on read. It must not
contain subscribers, callbacks, errors, transport objects, GObjects, or full
quote history. Retain state only for currently selected market URLs; changing
settings removes no-longer-selected entries. The file exposes local market
selections and quotes to the local user, so its private ownership/mode and
bounded retention are part of the contract.

Prefer boot-identity-bound monotonic deadlines for same-boot safety. Read boot
identity asynchronously, bind monotonic attempt/completion and provider/429
cooldown deadlines to that identity, and use validated real-clock timestamps
only across reboot or when boot identity is unavailable. A same-boot wall-clock
adjustment must never make a request due early. Define conservative maximum
durations and future/stale tolerances explicitly. Missing or corrupt data is a
cold miss; reject partially invalid entries individually. If boot identity is
unavailable, use a conservative wall-clock fallback that cannot shorten the
provider minimum or known cooldown. A corrupt checkpoint cannot reveal an
arbitrary server `Retry-After` deadline, so exact cooldown preservation is
impossible in that case; state this limitation explicitly.

Start cold and show no invented quote; network monitoring remains the fallback.
Persist attempt and completion, provider cooldown, and 429 cooldown state while
enabled as those states change. Do not add a periodic writer or allow a late
write after disable. Async filesystem work must not traverse directories
synchronously on the Shell thread. Retain the private cache path, ownership and
mode checks, symlink refusal, bounded input validation, and atomic replacement.
Cancellation alone cannot undo a rename already committed. Before a newer
generation can write, retire and settle the prior operation, or use conditional
atomic replacement backed by verified generation/etag semantics. The provider's
interval remains the authority: BTC/USD hourly and USD/GEL six-hourly, with
existing URL grouping and request budgets unchanged.

| Option | Assessment |
| --- | --- |
| Enable-local service + separate private checkpoint | **Recommend.** Clears all dynamic objects in disable while preserving the minimum data needed for cadence and last-quote replay. Existing catalog cache helpers demonstrate bounded async Gio I/O and atomic replacement, but the catalog file/parser are not the quote-state contract and must not be reused as storage for quote values. |
| Enable-local service + GSettings internal state | Reject. It would add private runtime data to the stable user settings schema, persist local market selections/quotes in user configuration, and make frequent checkpoint writes part of settings semantics. It also raises migration and malformed-setting repair concerns without improving lifecycle ownership. |
| No persistence | Reject for the stated behavior. Clearing service state necessarily loses prior completion/cooldown times and quote replay; recreating a service cold can issue early requests and regress cadence. This recommendation does not rely on an unlock-dialog test or claim lock/unlock behavior has been proven. Keeping a hidden service or live objects across disable violates the lifecycle requirement. |

## Findings and audit matrix

| Area | Evidence and classification | Result / required disposition |
| --- | --- | --- |
| Initialization | `src/api-service.ts` constructs provider `PollLoop`s, `Gio.NetworkMonitor.get_default()`, and `ConnectivityLifecycle` at module import. The EGO rule prohibits dynamic objects during initialization and requires dynamic module-scope state to be cleared in `disable()`. | **Mandatory noncompliance.** Move construction/acquisition to enable-owned service creation and dispose it on partial-enable failure and disable. |
| Disable and cadence | `src/poll-loop.ts` `suspend()` cancels active work and clears live targets but intentionally retains attempts, completion times, quote history and failure/cooldown state. `src/api-service.ts` calls it from `destroy()`. | **Mandatory noncompliance, with a required behavior constraint.** Replace retained objects with the minimal checkpoint contract above; preserve hourly BTC/USD and six-hour USD/GEL timing, URL grouping, valid quote replay, and cooldown/rate-limit safety. Do not leave timers or callbacks alive while disabled. |
| System bus responsiveness | `src/api-service.ts` calls `Gio.bus_get_sync()` when subscribers start. | **Required correction for the issue.** Acquire the optional logind resume signal asynchronously from enable, tie it to service identity/generation and cancellation, and unsubscribe/discard any result that completes after disable. Network-monitor fallback must continue when bus access is unavailable. |
| Signal cleanup | `src/connectivity-lifecycle.ts` owns network and resume unsubscribe closures, but `stop()` catches and suppresses both cleanup errors. | **Best-practice finding.** Retire handles and clean up independently, but do not silently mask a real cleanup failure. Use guaranteed GNOME 51 operations directly or report a bounded, actionable failure while continuing cleanup. Ensure partial startup uses the same ownership path. |
| UI status glyphs and semantic labels | `src/indicator-display.ts` supplies Unicode up/down/error/refresh glyphs; `src/market-indicator.ts` renders them as labels. Up/down convey quote direction/change and are data labels rather than icon assets. | **Audit item.** Review status glyphs against native semantic/icon labels and accessibility behavior in GNOME 51. No native-runtime result is claimed; retain direction/change semantics. |
| Formatting, line length, readability and logs | Diagnostic text is capped (`MAX_ERROR_LENGTH` and bounded error conversion); configuration diagnostics are capped in `src/indicator-collection.ts`. | **Audit item.** EGO guidance asks for source and compiled lines no longer than 200 characters and readable, maintainable code, including AI-generated changes. A per-edit configuration diagnostic count cap does not deduplicate across repeated invalid-settings edits. Review whether repeated edits cause actual excessive logs; source inspection has not established a correction is warranted. Check source and compiled archive lines separately. |
| Process/import boundaries | Source tree separates `src/prefs/**` from Shell modules. No deprecated `Mainloop`, `Lang`, or `ByteArray` use; no Shell imports of GTK libraries or preferences imports of Shell-only UI libraries found in the reviewed source graph. | No violation found. Verify packaged JS/import graph in the final package check. |
| External code and binaries | Runtime source uses native ESM/GJS and platform APIs; package allowlist contains JS, JSON, CSS, XML, compiled schema, MO catalogs, and `LICENSE`. No bundled executable/library or subprocess in extension runtime found. | No violation found. Build tools/scripts are repository-side and not shipped in the extension archive. |
| Clipboard, telemetry, subprocess and session mode | Runtime source and package contents reviewed for clipboard access, telemetry, privileged subprocesses, and session-mode restrictions. | No clipboard or telemetry behavior, privileged subprocess, or session-mode use was identified in extension runtime. Recheck final archive and call graph for follow-up changes. |
| GResource and extension-system interactions | Runtime uses the extension API for its own preferences entry point; no GResource registration or unrelated extension-system management was identified. | No GResource use or extension install/enable/disable interaction was identified. Review new extension-system calls against EGO guidance; opening this extension’s preferences is ordinary UI behavior. |
| Identity, settings, translations, attribution | `src/metadata.json` declares Shell 51, UUID `market-quotes@vyachean.github.io`, schema `org.gnome.shell.extensions.market-quotes`; schema is namespaced to that UUID's path. LICENSE is MIT and included by the package script. Translation catalogs are compiled during packaging. | No identity or packaging defect found. Do not change UUID, schema, provider keys, or published archive for this audit. |
| License and upstream acknowledgement | `README.md` identifies this as an independently maintained successor to Bitcoin Markets, names upstream UUID `bitcoin-markets@ottoallmendinger.github.com`, and says upstream contributors and licensing are retained. `LICENSE` retains Otto Allmendinger’s 2013 MIT notice. | Preserve the actual upstream acknowledgement and MIT attribution in README and packaged license; verify notices remain present in archive. This docs change introduces no third-party material. |
| Extraneous files | Packaging allowlist and archive checker constrain shipped paths. | Inspect final archive for unneeded tests, development tooling, caches, and generated leftovers. |
| Archive | The deterministic packager stages compiled runtime output plus metadata, stylesheet, schema, license and translations; `scripts/tools/check_archive.py` enforces exact paths, metadata identity, permissions, size limits and archive integrity. | Candidate v1.2.3 archive was built and validated locally. The published GitHub asset was not downloaded or modified; see evidence below. |

## Acceptance proof for a follow-up implementation

| Criterion | Required proof |
| --- | --- |
| Enable/disable ownership, including partial enable and repeated enable/disable | Deterministic lifecycle tests plus `npm run test:gjs`; assert no active GLib source, GObject signal, cancellable request, or late callback after disable. |
| Cadence and replay | Extend `test/gjs/lifecycle-cadence-smoke.ts` and its support cases: disable/re-enable before due time causes no early request; after expiry it polls; last validated quote replays with correct stale transition; BTC/USD remains hourly and USD/GEL six-hourly. Include shared-URL grouping. |
| Cooldown/rate-limit safety | Restore 429 and server cooldown deadlines across disable/re-enable and prove no request until permitted; verify failed/missing checkpoint does not erase in-process correctness or replace a valid displayed quote with invalid data. |
| Reconfiguration and identity | Change selected URLs while enabled and during an in-flight checkpoint write; prove removed markets are not restored, unchanged markets retain eligible state, and late writes cannot restore removed state. |
| Checkpoint validation and faults | Node tests for missing, wrong type, malformed, oversized, duplicate, unknown-version, future, stale, out-of-range, and mismatched-URL entries; atomic write failure, cancellation, and late completion. Corrupt checkpoint is a cold miss, not a settings rewrite. |
| Async resume subscription | GJS lifecycle test where bus acquisition succeeds, fails, or completes after disable/re-enable; only the current service can receive resume callbacks. Network-monitor behavior remains covered when logind is unavailable. |
| Real Shell packaging/runtime | Run the existing GNOME 51 isolated integration workflow against the candidate archive, including offline lifecycle and cadence cases. This is the release/runtime gate; no manual owner test is required by this issue. |

## Evidence and limits

- `npm run build && npm run package` passed on 2026-12-27. The generated
  `dist/market-quotes.shell-extension.zip` passed `check_archive.py`, which
  checks exact runtime contents, identity, schema, metadata, permissions, size,
  and ZIP integrity. This candidate is a local generated artifact, not an EGO
  upload or a replacement for the published ZIP.
- `git ls-remote origin refs/heads/master` independently confirmed on
  2026-12-27 that current `master` remains
  `0be99eed25562b16a6ddd300053fca7018bdf043`, the issue baseline. The reviewed
  report commit is `e22cf1d4f01414cbb7a8cabf5a4632ad9babb43a`.
- CI raw quality passed. GNOME job `161091455515` exited 124 during Xwayland
  teardown after timeout. This is a failed runtime job, not a native GNOME pass;
  this documentation-only change cannot alter that runtime result. No test was
  weakened. A passing native GNOME 51 result remains unproven.
- Rule classification follows the linked official guidance: initialization,
  object/signal/source cleanup, deprecated API restrictions, process import
  separation, readability, logging, and binaries are mandatory review rules;
  UI status/icon choice, 200-character readability guidance, and attribution
  presentation are best-practice review items. The document records evidence
  and acceptance gaps, not EGO approval.
