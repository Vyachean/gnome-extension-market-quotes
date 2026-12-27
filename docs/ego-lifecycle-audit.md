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
storage rule and keep the observed same-process lock/unlock behavior.

The checkpoint should contain only validated per-request-URL identity, the
minimal attempt/completion and cooldown deadlines needed to avoid an early
request, plus at most the last valid quote and source/receipt timestamps needed
for replay and freshness. It should be bounded by entry count and byte size,
versioned, atomically replaced in a distinct file under the existing private
user cache directory, and treated as untrusted input on read. It must not
contain subscribers, callbacks, errors, transport objects, GObjects, or full
quote history. Retain state only for currently selected market URLs; changing
settings removes no-longer-selected entries. The file exposes local market
selections and quotes to the local user, so its private ownership/mode and
bounded retention are part of the contract.

Use wall-clock UTC timestamps in the durable format, since monotonic values are
not meaningful across a Shell restart or reboot. On restore, validate future
and stale dates, clamp unreasonable deadlines, and convert remaining durations
to the current process's monotonic clock. A wall-clock jump can make a restored
deadline early or late; reject implausible timestamp relationships and fail
closed for request safety by retaining the provider minimum/cooldown where
possible. A failed or corrupt checkpoint cannot reveal an arbitrary server
`Retry-After` deadline, so exact cooldown preservation is impossible in that
case; cold start may poll before that lost deadline. The implementation contract
must state this limitation and must never claim otherwise. Start cold and show
no invented quote; network monitoring remains the fallback. Write through
an async cancellable/generation-owned operation so a late completion after
disable or reconfiguration cannot overwrite newer state. Persist rate-limit
deadlines as well as cadence so a disable/re-enable cannot bypass provider
cooldowns. The provider's interval remains the authority: BTC/USD hourly and
USD/GEL six-hourly, with existing URL grouping and request budgets unchanged.

| Option | Assessment |
| --- | --- |
| Enable-local service + separate private checkpoint | **Recommend.** Clears all dynamic objects in disable while preserving the minimum data needed for cadence and last-quote replay. Existing catalog cache helpers demonstrate bounded async Gio I/O and atomic replacement, but the catalog file/parser are not the quote-state contract and must not be reused as storage for quote values. |
| Enable-local service + GSettings internal state | Reject. It would add private runtime data to the stable user settings schema, persist local market selections/quotes in user configuration, and make frequent checkpoint writes part of settings semantics. It also raises migration and malformed-setting repair concerns without improving lifecycle ownership. |
| No persistence | Reject for the stated behavior. Clearing service state necessarily loses prior completion/cooldown times and quote replay; recreating a service cold can issue early requests and regress the proven lock/unlock cadence. Keeping a hidden service or live objects across disable violates the lifecycle requirement. |

## Findings and audit matrix

| Area | Evidence and classification | Result / required disposition |
| --- | --- | --- |
| Initialization | `src/api-service.ts` constructs provider `PollLoop`s, `Gio.NetworkMonitor.get_default()`, and `ConnectivityLifecycle` at module import. The EGO rule prohibits dynamic objects during initialization and requires dynamic module-scope state to be cleared in `disable()`. | **Mandatory noncompliance.** Move construction/acquisition to enable-owned service creation and dispose it on partial-enable failure and disable. |
| Disable and cadence | `src/poll-loop.ts` `suspend()` cancels active work and clears live targets but intentionally retains attempts, completion times, quote history and failure/cooldown state. `src/api-service.ts` calls it from `destroy()`. | **Mandatory noncompliance, with a required behavior constraint.** Replace retained objects with the minimal checkpoint contract above; preserve hourly BTC/USD and six-hour USD/GEL timing, URL grouping, valid quote replay, and cooldown/rate-limit safety. Do not leave timers or callbacks alive while disabled. |
| System bus responsiveness | `src/api-service.ts` calls `Gio.bus_get_sync()` when subscribers start. | **Required correction for the issue.** Acquire the optional logind resume signal asynchronously from enable, tie it to service identity/generation and cancellation, and unsubscribe/discard any result that completes after disable. Network-monitor fallback must continue when bus access is unavailable. |
| Signal cleanup | `src/connectivity-lifecycle.ts` owns network and resume unsubscribe closures, but `stop()` catches and suppresses both cleanup errors. | **Best-practice finding.** Retire handles and clean up independently, but do not silently mask a real cleanup failure. Use guaranteed GNOME 51 operations directly or report a bounded, actionable failure while continuing cleanup. Ensure partial startup uses the same ownership path. |
| UI status glyphs | `src/indicator-display.ts` supplies Unicode up/down/error/refresh glyphs; inspect actual use in `src/market-indicator.ts`. Up/down convey quote direction and are data labels, not icon assets. | **Recommendation, not established mandatory failure.** Check native `St.Icon` suitability for error/refresh in GNOME 51 and preserve the arrow data and current spacing/appearance unless a native equivalent can be shown without layout churn. |
| Formatting and logs | Diagnostic text is capped (`MAX_ERROR_LENGTH` and bounded error conversion); configuration diagnostics are capped in `src/indicator-collection.ts`. | No excessive-log finding from source inspection. Best-practice 200-character guidance should be included in final archive review; source scan alone does not establish every generated line. |
| Process/import boundaries | Source tree separates `src/prefs/**` from Shell modules. No deprecated `Mainloop`, `Lang`, or `ByteArray` use; no Shell imports of GTK libraries or preferences imports of Shell-only UI libraries found in the reviewed source graph. | No violation found. Verify packaged JS/import graph in the final package check. |
| External code and binaries | Runtime source uses native ESM/GJS and platform APIs; package allowlist contains JS, JSON, CSS, XML, compiled schema, MO catalogs, and `LICENSE`. No bundled executable/library or subprocess in extension runtime found. | No violation found. Build tools/scripts are repository-side and not shipped in the extension archive. |
| Identity, settings, translations, attribution | `src/metadata.json` declares Shell 51, UUID `market-quotes@vyachean.github.io`, schema `org.gnome.shell.extensions.market-quotes`; schema is namespaced to that UUID's path. LICENSE is MIT and included by the package script. Translation catalogs are compiled during packaging. | No identity or packaging defect found. Do not change UUID, schema, provider keys, or published archive for this audit. |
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
- The current issue baseline is the local `HEAD`. `master` has advanced since
  that baseline; this report audits the baseline named by the issue and should
  be reconciled against current `master` before any follow-up implementation.
- No isolated GNOME Shell runtime was run for this documentation-only report.
  Source/archive checks do not establish actual panel rendering, full signal
  teardown in Shell, or EGO reviewer acceptance.
- Rule classification follows the linked official guidance: initialization,
  object/signal/source cleanup, deprecated API restrictions, process import
  separation, readability, logging, and binaries are mandatory review rules;
  native UI icon choice and the 200-character review guideline are best
  practices. The document records evidence and recommendations, not EGO
  approval.
