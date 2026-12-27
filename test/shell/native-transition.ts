import type Gio from "gi://Gio";
import { assert } from "./assert.js";
import type { FixtureTransport } from "./fixture-transport.js";
import {
  actor,
  assertLiveRows,
  assertRaw,
  btcRequestsSince,
  IMMEDIATE_WINDOW_MS,
  monotonicMs,
  openPopup,
  valueLabel,
  type LifecycleHarness,
} from "./native-view.js";

export interface TransitionRecord {
  readonly mode: string;
  readonly suspendedAtMs: number;
  readonly restoredAtMs: number;
  readonly requestsWhileInactive: number;
  readonly btcRequestsInRestoreWindow: number;
}

export interface TransitionInput {
  readonly mode: string;
  readonly harness: LifecycleHarness;
  readonly fixture: FixtureTransport;
  readonly settings: Gio.Settings;
  readonly rows: readonly [string, string];
  readonly quoteText: string;
  readonly suspend: () => Promise<void>;
  readonly resume: () => Promise<void>;
}

/**
 * One real Shell transition over the received quote: suspend, require inactivity with no actors and
 * no request in the inactive window, then resume and require the same rows, the same quote text and
 * recreated actors, with no BTC/USD request in the immediate restore window.
 */
export async function transition(input: TransitionInput): Promise<TransitionRecord> {
  const { mode, harness, fixture, settings, rows, quoteText, suspend, resume } = input;
  const { count, until, wait, isExtensionState } = harness;
  const before = [actor(0), actor(1)];
  await suspend();
  await until(() => isExtensionState("inactive"), `${mode} deactivates the extension`);
  await count(0);
  const suspendedAt = monotonicMs();
  await wait(IMMEDIATE_WINDOW_MS);
  const requestsWhileInactive = fixture.requests.filter(
    (request) => request.monotonicMs >= suspendedAt,
  ).length;
  assert(
    requestsWhileInactive === 0,
    `${mode} issued ${requestsWhileInactive} request(s) while inactive`,
  );
  assertRaw(settings, rows, `${mode} changed the raw settings while inactive`);
  await resume();
  const restoredAt = monotonicMs();
  await until(() => isExtensionState("active"), `${mode} reactivates the extension`);
  await count(2);
  await assertLiveRows(harness, rows, `${mode} restored owner options`);
  assert(actor(0) !== before[0] && actor(1) !== before[1], `${mode} did not recreate panel actors`);
  await until(
    () => valueLabel(0).text === quoteText,
    `${mode} restores the same received quote text`,
  );
  await wait(IMMEDIATE_WINDOW_MS);
  const btcRequestsInRestoreWindow = btcRequestsSince(fixture, restoredAt);
  assert(
    btcRequestsInRestoreWindow === 0,
    `${mode} requested BTC/USD inside the immediate restore window`,
  );
  assertRaw(settings, rows, `${mode} changed the raw settings after resume`);
  await openPopup(0, wait);
  await openPopup(1, wait);
  assertRaw(settings, rows, `${mode} changed the raw settings after popups`);
  return {
    btcRequestsInRestoreWindow,
    mode,
    requestsWhileInactive,
    restoredAtMs: Math.round(restoredAt),
    suspendedAtMs: Math.round(suspendedAt),
  };
}
