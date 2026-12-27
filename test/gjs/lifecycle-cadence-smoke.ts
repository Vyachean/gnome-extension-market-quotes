import { PollLoop } from "../../src/poll-loop.js";
import { controlledTimer } from "../shell/controlled-timer.js";
import { setPollTimerForTests } from "../../src/poll-timers.js";
import type { Subscriber } from "../../src/poll-types.js";
import { getProvider } from "../../src/providers/index.js";
import { activeSourceCount } from "../../src/timeouts.js";
import { checkInFlightCancellation } from "./lifecycle-cadence-inflight.js";
import { checkRestoreCases } from "./lifecycle-restore-cases.js";
import { checkFixtureTransport } from "./fixture-transport-check.js";
import {
  assert,
  BTC_INTERVAL_SECONDS,
  currencyOf,
  END_MS,
  HOUR_MS,
  LOCK_MS,
  recorder,
  RECONFIGURE_MS,
  requestsFor,
  responseFor,
  runUntil,
  STEP_MS,
  UNLOCK_MS,
  USD_GEL_INTERVAL_SECONDS,
  USD_GEL_MS,
  type Clock,
  type PriceRecord,
  type RequestRecord,
} from "./cadence-regression-support.js";

/*
 * Regression for the owner report that Coinbase USD/GEL (6h) refreshed early after a
 * GNOME extension disable/enable while BTC/USD (1h) was configured. Uses the production
 * PollLoop with a controlled clock and transport. This fixture pins PollLoop's live
 * suspend/cancel semantics; the native lifecycle fixture exercises real enable-owned generations.
 *
 * This is controlled timing only. Native GNOME 51 lifecycle and real screen-lock
 * behaviour are covered by the isolated shell integration, not by this file.
 */

interface RestoreOptions {
  /** Cadence used by the USD/GEL row after re-enable. */
  usdSeconds: number;
  /** False removes the USD/GEL target while the extension is inactive. */
  usd: boolean;
}

interface ScenarioOptions {
  disable: boolean;
  restore?: RestoreOptions;
}

/** Actual measured virtual times and counts from the owner-row restore, printed as evidence. */
interface Measured {
  controlUsdMs: number[];
  disableAtMs: number;
  receiptsAfterRestore: number;
  receiptsBeforeDisable: number;
  requestsWhileDisabled: number;
  restoreAtMs: number;
  restoredBtcMs: number[];
  restoredUsdMs: number[];
}

interface Run {
  requests: RequestRecord[];
  prices: PriceRecord[];
  /** Virtual times at which the controlled suspend and restore actually ran. */
  suspendedAt?: number;
  restoredAt?: number;
}

const DEFAULT_RESTORE: RestoreOptions = { usd: true, usdSeconds: USD_GEL_INTERVAL_SECONDS };

function pairs(clock: Clock, prices: PriceRecord[], restore: RestoreOptions): Subscriber[] {
  const btc = recorder("BTC", "USD", BTC_INTERVAL_SECONDS, clock, prices);
  if (!restore.usd) {
    return [btc];
  }
  return [btc, recorder("USD", "GEL", restore.usdSeconds, clock, prices)];
}

async function runScenario(options: ScenarioOptions): Promise<Run> {
  const clock: Clock = { now: 0 };
  const timer = controlledTimer(() => clock.now);
  setPollTimerForTests(timer);
  const requests: RequestRecord[] = [];
  const prices: PriceRecord[] = [];
  const loop = new PollLoop(
    getProvider("coinbase"),
    (url) => {
      const currency = currencyOf(url);
      requests.push({ at: clock.now, currency });
      return Promise.resolve(responseFor(currency));
    },
    () => clock.now,
  );
  const initial = pairs(clock, prices, DEFAULT_RESTORE);
  const run: Run = { prices, requests };
  try {
    loop.setSubscribers(initial, "cadence-regression");
    await runUntil(timer, clock, 0, RECONFIGURE_MS);
    // A settings reconfigure re-delivers the same subscribers; it is not a popup open/close.
    loop.setSubscribers(initial, "cadence-regression");
    if (options.disable) {
      await runUntil(timer, clock, RECONFIGURE_MS + STEP_MS, LOCK_MS);
      // Exercise live PollLoop suspension and cancellation under a controlled clock.
      run.suspendedAt = clock.now;
      loop.suspend();
      await runUntil(timer, clock, LOCK_MS + STEP_MS, UNLOCK_MS - STEP_MS);
      clock.now = UNLOCK_MS;
      // Resume this loop to isolate cadence behavior; production generations are covered natively.
      run.restoredAt = clock.now;
      loop.setSubscribers(
        pairs(clock, prices, options.restore ?? DEFAULT_RESTORE),
        "cadence-regression",
      );
      await runUntil(timer, clock, UNLOCK_MS, END_MS);
    } else {
      await runUntil(timer, clock, RECONFIGURE_MS + STEP_MS, END_MS);
    }
  } finally {
    loop.destroy();
    setPollTimerForTests(undefined);
  }
  assert(activeSourceCount() === 0, "Lifecycle regression left GLib sources running");
  return run;
}

function btcAfter(run: Run): RequestRecord[] {
  return requestsFor(run.requests, "BTC").filter((request) => request.at >= UNLOCK_MS);
}

function lastPriceBefore(prices: readonly PriceRecord[], base: string, time: number): PriceRecord {
  const matching = prices.filter((price) => price.base === base && price.at < time);
  const last = matching.at(-1);
  assert(last !== undefined, `No ${base} quote was received before the lock window`);
  return last;
}

/** Owner rows: BTC/USD 1h and USD/GEL 6h, disabled inside the window and restored promptly. */
async function checkOwnerRestore(): Promise<Measured> {
  const control = await runScenario({ disable: false });
  const restored = await runScenario({ disable: true });
  const [first, second] = requestsFor(control.requests, "USD");
  assert(first !== undefined && second !== undefined, "Control did not issue two USD/GEL requests");
  assert(
    second.at === first.at + USD_GEL_MS,
    `Control USD/GEL cadence drifted: ${first.at} then ${second.at}`,
  );

  assert(
    restored.requests.every((request) => request.at < LOCK_MS || request.at >= UNLOCK_MS),
    "Disabled extension issued a request",
  );
  assert(
    restored.prices.every((price) => price.at <= LOCK_MS || price.at >= UNLOCK_MS),
    "Disabled extension delivered a quote update",
  );
  assert(
    JSON.stringify(restored.requests.filter((request) => request.at < LOCK_MS)) ===
      JSON.stringify(control.requests.filter((request) => request.at < LOCK_MS)),
    "Requests before the disable window diverged from the control",
  );
  assert(
    JSON.stringify(restored.requests.filter((request) => request.at >= UNLOCK_MS)) ===
      JSON.stringify(control.requests.filter((request) => request.at >= UNLOCK_MS)),
    "Restored request sequence diverged from the uninterrupted control",
  );
  const restoredUsdEarly = requestsFor(restored.requests, "USD").filter(
    (request) => request.at >= UNLOCK_MS && request.at < second.at,
  );
  assert(
    restoredUsdEarly.length === 0,
    `Disable/enable issued ${restoredUsdEarly.length} early USD/GEL requests`,
  );
  assert(
    requestsFor(restored.requests, "USD").some((request) => request.at === second.at),
    "USD/GEL was not requested at its original completion plus six hours",
  );

  for (const base of ["BTC", "USD"]) {
    const before = lastPriceBefore(restored.prices, base, LOCK_MS);
    const replay = restored.prices.find((price) => price.base === base && price.at === UNLOCK_MS);
    assert(replay !== undefined, `${base} did not show its previous quote on re-enable`);
    assert(
      replay.value === before.value && replay.receivedAt === before.receivedAt,
      `${base} replay did not preserve the original quote and receipt time`,
    );
  }
  return {
    controlUsdMs: requestsFor(control.requests, "USD").map((request) => request.at),
    disableAtMs: restored.suspendedAt ?? -1,
    receiptsAfterRestore: restored.prices.filter((price) => price.at >= UNLOCK_MS).length,
    receiptsBeforeDisable: restored.prices.filter((price) => price.at <= LOCK_MS).length,
    requestsWhileDisabled: restored.requests.filter(
      (request) => request.at > LOCK_MS && request.at < UNLOCK_MS,
    ).length,
    restoreAtMs: restored.restoredAt ?? -1,
    restoredBtcMs: btcAfter(restored).map((request) => request.at),
    restoredUsdMs: requestsFor(restored.requests, "USD")
      .filter((request) => request.at >= UNLOCK_MS)
      .map((request) => request.at),
  };
}

/** Overdue at re-enable under a changed cadence: the target is due now, from its last success. */
async function checkChangedCadenceRestore(): Promise<void> {
  const control = await runScenario({ disable: false });
  const changed = await runScenario({
    disable: true,
    restore: { usd: true, usdSeconds: HOUR_MS / 1000 },
  });
  const [overdue, next] = requestsFor(changed.requests, "USD").filter(
    (request) => request.at >= UNLOCK_MS,
  );
  assert(
    overdue?.at === UNLOCK_MS,
    "Overdue USD/GEL with changed cadence was not due at re-enable",
  );
  assert(
    next?.at === UNLOCK_MS + HOUR_MS,
    "Changed USD/GEL cadence was not applied from its last completion",
  );
  assert(
    JSON.stringify(btcAfter(changed)) === JSON.stringify(btcAfter(control)),
    "Changing USD/GEL cadence disturbed the BTC/USD cadence",
  );
}

/** A target removed while inactive must not be requested or replayed. */
async function checkRemovedTargetRestore(): Promise<void> {
  const control = await runScenario({ disable: false });
  const removed = await runScenario({ disable: true, restore: { usd: false, usdSeconds: 0 } });
  assert(
    requestsFor(removed.requests, "USD").every((request) => request.at < LOCK_MS),
    "Removed USD/GEL target was requested after re-enable",
  );
  assert(
    removed.prices.every((price) => price.base !== "USD" || price.at < LOCK_MS),
    "Removed USD/GEL target replayed its previous quote",
  );
  assert(
    JSON.stringify(btcAfter(removed)) === JSON.stringify(btcAfter(control)),
    "Removing USD/GEL disturbed the BTC/USD cadence",
  );
}

export async function checkLifecycleCadence(): Promise<void> {
  const owner = await checkOwnerRestore();
  await checkChangedCadenceRestore();
  await checkRemovedTargetRestore();
  await checkInFlightCancellation();
  await checkRestoreCases();
  await checkFixtureTransport();
  print(`GJS_LIFECYCLE_CADENCE_OK ${JSON.stringify(owner)}`);
}

await checkLifecycleCadence();
