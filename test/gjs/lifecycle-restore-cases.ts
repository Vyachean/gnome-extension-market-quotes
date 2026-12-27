import { HTTPError } from "../../src/http-error.js";
import { makeClockStamp } from "../../src/quote-checkpoint-model.js";
import { activeSourceCount } from "../../src/timeouts.js";
import { assert, responseFor } from "./cadence-regression-support.js";
import {
  advance,
  eventsAt,
  expectTimes,
  FIRST_CALL,
  HOUR_MS,
  MINUTE_MS,
  SIX_HOURS_MS,
  times,
  watch,
  withRig,
  type Responder,
} from "./restore-rig.js";

/*
 * Focused deterministic restore cases for the production PollLoop on a controlled clock. Each case
 * asserts measured request times, delivered events and counts; the expected values are the
 * provider pacing, cooldown and cadence rules applied to the recorded timeline.
 */

const CACHE_HOUR_S = HOUR_MS / 1000;
const SIX_HOUR_S = SIX_HOURS_MS / 1000;

const sharedUrlResponder: Responder = (currency) =>
  Promise.resolve(
    currency === "USD"
      ? { data: { currency: "USD", rates: { EUR: "0.92", GEL: "2.7" } } }
      : responseFor(currency),
  );

const alwaysResponder: Responder = (currency) => Promise.resolve(responseFor(currency));

/** The first response is still in flight at disable and never settles; later ones succeed. */
const inFlightThenSuccess: Responder = (currency, call) =>
  call === FIRST_CALL
    ? new Promise<never>(() => {
        // Never settles: models a response that is still in flight at disable.
      })
    : Promise.resolve(responseFor(currency));

/** Stale age elapsed while disabled: restore reports staleness and re-fetches the overdue URL. */
async function checkStaleAfterDisable(): Promise<void> {
  await withRig(alwaysResponder, async (rig) => {
    rig.loop.setSubscribers([watch(rig, "BTC", "USD", CACHE_HOUR_S)], "restore-cases");
    await advance(rig, 0, 10_000);
    rig.loop.suspend();
    rig.clock.now = 2 * HOUR_MS;
    rig.loop.setSubscribers([watch(rig, "BTC", "USD", CACHE_HOUR_S)], "restore-cases");
    assert(
      eventsAt(rig, "BTC/USD", "stale", 2 * HOUR_MS).length === 1,
      "Age elapsed while disabled was not reported stale on restore",
    );
    assert(
      eventsAt(rig, "BTC/USD", "price", 2 * HOUR_MS)[0]?.value === 60_000,
      "Restore did not replay the last valid quote",
    );
    await advance(rig, 2 * HOUR_MS, 2 * HOUR_MS + 1000);
    expectTimes(times(rig, "BTC"), [0, 2 * HOUR_MS], "Overdue URL after stale restore");
  });
}

/** A refresh queued before disable is dropped; one requested after restore obeys provider pacing. */
async function checkRefreshAfterRestore(): Promise<void> {
  await withRig(alwaysResponder, async (rig) => {
    const first = watch(rig, "BTC", "USD", CACHE_HOUR_S);
    rig.loop.setSubscribers([first], "restore-cases");
    await advance(rig, 0, 5000);
    rig.loop.requestRefresh(first);
    await advance(rig, 5000, 10_000);
    rig.loop.suspend();
    rig.clock.now = 20_000;
    rig.loop.setSubscribers([watch(rig, "BTC", "USD", CACHE_HOUR_S)], "restore-cases");
    await advance(rig, 20_000, 2 * MINUTE_MS + 10_000);
    expectTimes(times(rig, "BTC"), [0], "Suspended refresh intent survived restore");
  });
  await withRig(alwaysResponder, async (rig) => {
    rig.loop.setSubscribers([watch(rig, "BTC", "USD", CACHE_HOUR_S)], "restore-cases");
    await advance(rig, 0, 10_000);
    rig.loop.suspend();
    rig.clock.now = 20_000;
    const restored = watch(rig, "BTC", "USD", CACHE_HOUR_S);
    rig.loop.setSubscribers([restored], "restore-cases");
    await advance(rig, 20_000, 30_000);
    rig.loop.requestRefresh(restored);
    await advance(rig, 30_000, MINUTE_MS + 1000);
    expectTimes(times(rig, "BTC"), [0, MINUTE_MS], "Manual refresh ignored provider pacing");
  });
}

/** A rate-limit cooldown survives suspend: the restored target reports it and waits for Retry-After. */
async function checkCooldownAcrossSuspend(): Promise<void> {
  const retryAfterMs = 2 * MINUTE_MS;
  const rateLimited: Responder = (currency, call) =>
    call === FIRST_CALL
      ? Promise.reject(new HTTPError("Too many requests", 429, retryAfterMs))
      : Promise.resolve(responseFor(currency));
  await withRig(rateLimited, async (rig) => {
    rig.loop.setSubscribers([watch(rig, "BTC", "USD", CACHE_HOUR_S)], "restore-cases");
    await advance(rig, 0, 10_000);
    assert(eventsAt(rig, "BTC/USD", "error", 0).length > 0, "Rate limit was not reported");
    rig.loop.suspend();
    rig.clock.now = 30_000;
    rig.loop.setSubscribers([watch(rig, "BTC", "USD", CACHE_HOUR_S)], "restore-cases");
    assert(
      eventsAt(rig, "BTC/USD", "error", 30_000).length > 0,
      "Restored target did not report the cooldown",
    );
    await advance(rig, 30_000, retryAfterMs - 1000);
    expectTimes(times(rig, "BTC"), [0], "Request ran inside Retry-After after restore");
    await advance(rig, retryAfterMs - 1000, retryAfterMs + 1000);
    expectTimes(times(rig, "BTC"), [0, retryAfterMs], "Retry-After deadline not honoured");
    assert(eventsAt(rig, "BTC/USD", "price", retryAfterMs).length > 0, "Retry did not deliver");
  });
}

/** No prior success: a request held in flight at disable is never delivered; restore waits for pacing. */
async function checkFirstSuccessAfterSuspend(): Promise<void> {
  await withRig(inFlightThenSuccess, async (rig) => {
    rig.loop.setSubscribers([watch(rig, "BTC", "USD", CACHE_HOUR_S)], "restore-cases");
    await advance(rig, 0, 5000);
    rig.loop.suspend();
    rig.clock.now = 10_000;
    rig.loop.setSubscribers([watch(rig, "BTC", "USD", CACHE_HOUR_S)], "restore-cases");
    await advance(rig, 10_000, 70_000);
    const firstAllowed = MINUTE_MS + 5000;
    assert(
      rig.events.every((event) => event.kind !== "price" || event.at >= firstAllowed),
      "Cancelled first request delivered a quote",
    );
    expectTimes(times(rig, "BTC"), [0, firstAllowed], "First success ignored pacing");
  });
}

/** A pair added during inactivity on a new URL is requested at its first allowed slot. */
async function checkNewPairDuringInactivity(): Promise<void> {
  await withRig(alwaysResponder, async (rig) => {
    rig.loop.setSubscribers([watch(rig, "BTC", "USD", CACHE_HOUR_S)], "restore-cases");
    await advance(rig, 0, 10_000);
    rig.loop.suspend();
    const restoreAt = HOUR_MS / 2;
    rig.clock.now = restoreAt;
    rig.loop.setSubscribers(
      [watch(rig, "BTC", "USD", CACHE_HOUR_S), watch(rig, "USD", "GEL", SIX_HOUR_S)],
      "restore-cases",
    );
    await advance(rig, restoreAt, HOUR_MS - 1000);
    expectTimes(times(rig, "USD"), [restoreAt], "New pair was not acquired at restore");
    expectTimes(times(rig, "BTC"), [0], "Unchanged pair was requested early");
  });
}

/** A new pair sharing a cached URL is acquired at once; one shared request serves both. */
async function checkNewPairSharedUrl(): Promise<void> {
  await withRig(sharedUrlResponder, async (rig) => {
    rig.loop.setSubscribers([watch(rig, "USD", "GEL", SIX_HOUR_S)], "restore-cases");
    await advance(rig, 0, 10_000);
    rig.loop.suspend();
    const restoreAt = 1_000_000;
    rig.clock.now = restoreAt;
    rig.loop.setSubscribers(
      [watch(rig, "USD", "GEL", SIX_HOUR_S), watch(rig, "USD", "EUR", SIX_HOUR_S)],
      "restore-cases",
    );
    await advance(rig, restoreAt, restoreAt + 1000);
    expectTimes(times(rig, "USD"), [0, restoreAt], "New shared pair was left blank for hours");
    // The existing pair also gets a replay of its retained quote at restore, so it is > 0 here.
    assert(
      eventsAt(rig, "USD/EUR", "price", restoreAt).length === 1,
      "New shared pair did not receive the shared acquisition",
    );
    assert(
      eventsAt(rig, "USD/GEL", "price", restoreAt).length > 0,
      "Existing subscriber did not receive the shared acquisition",
    );
    await advance(rig, restoreAt + 1000, restoreAt + SIX_HOURS_MS - 1000);
    expectTimes(times(rig, "USD"), [0, restoreAt], "Shared acquisition duplicated requests");
  });
}

/** Genuine settings removal clears per-URL state, so re-adding the same pair is a first acquisition. */
async function checkGenuineRemoval(): Promise<void> {
  await withRig(alwaysResponder, async (rig) => {
    rig.loop.setSubscribers([watch(rig, "BTC", "USD", CACHE_HOUR_S)], "restore-cases");
    await advance(rig, 0, 10_000);
    rig.loop.setSubscribers([], "restore-cases");
    await advance(rig, 10_000, 100_000);
    rig.clock.now = 200_000;
    rig.loop.setSubscribers([watch(rig, "BTC", "USD", CACHE_HOUR_S)], "restore-cases");
    await advance(rig, 200_000, 201_000);
    expectTimes(times(rig, "BTC"), [0, 200_000], "Removed pair kept its cadence");
  });
}

/** A restored interrupted attempt after a success remains the cadence basis across reconfigure. */
async function checkInterruptedAttemptBasis(): Promise<void> {
  await withRig(alwaysResponder, async (rig) => {
    rig.loop.setSubscribers([watch(rig, "BTC", "USD", CACHE_HOUR_S)], "restore-cases");
    await advance(rig, 0, 10_000);
    const entries = rig.loop.checkpoint(100_000);
    for (const entry of entries) {
      // Retain prior completion and later interrupted attempt with no quote.
      Object.assign(entry, { attempted: makeClockStamp(120_000, 20_000), quotes: [] });
    }
    rig.loop.suspend();
    rig.clock.now = 30_000;
    rig.loop.setSubscribers([watch(rig, "BTC", "USD", CACHE_HOUR_S)], "restore-cases", false);
    rig.loop.restoreCheckpoint(entries, 130_000, "same-boot", "same-boot");
    rig.loop.beginGeneration();
    rig.loop.setSubscribers([watch(rig, "BTC", "USD", CACHE_HOUR_S)], "restore-cases");
    await advance(rig, 30_000, 3_000_000);
    expectTimes(times(rig, "BTC"), [0], "Restored interrupted attempt was ignored");
    rig.loop.setSubscribers([watch(rig, "BTC", "USD", 2 * CACHE_HOUR_S)], "restore-cases");
    await advance(rig, 3_000_000, 7_219_999);
    expectTimes(times(rig, "BTC"), [0], "Reconfiguration shortened restored attempt floor");
    await advance(rig, 7_219_999, 7_221_000);
    expectTimes(
      times(rig, "BTC"),
      [0, 7_220_999],
      "Reconfigured floor did not use current cadence",
    );
  });
  await withRig(sharedUrlResponder, async (rig) => {
    rig.loop.setSubscribers([watch(rig, "USD", "GEL", SIX_HOUR_S)], "restore-cases");
    await advance(rig, 0, 10_000);
    const entries = rig.loop.checkpoint(100_000);
    for (const entry of entries) {
      Object.assign(entry, { attempted: makeClockStamp(120_000, 20_000) });
    }
    rig.loop.suspend();
    const restoredAt = 2 * MINUTE_MS;
    rig.clock.now = restoredAt;
    rig.loop.setSubscribers([watch(rig, "USD", "GEL", SIX_HOUR_S)], "restore-cases", false);
    rig.loop.restoreCheckpoint(entries, 130_000, "same-boot", "same-boot");
    rig.loop.setSubscribers(
      [watch(rig, "USD", "GEL", SIX_HOUR_S), watch(rig, "USD", "EUR", SIX_HOUR_S)],
      "restore-cases",
    );
    await advance(rig, restoredAt, restoredAt + 1000);
    expectTimes(
      times(rig, "USD"),
      [0, restoredAt],
      "New shared pair acquisition was delayed by restore floor",
    );
    assert(
      eventsAt(rig, "USD/EUR", "price", restoredAt).length === 1,
      "New shared pair did not receive immediate acquisition",
    );
  });
}

/** A restored selected pair with a completion but no quote remains on its saved cadence. */
async function checkRestoredMissingQuoteIdentity(): Promise<void> {
  await withRig(alwaysResponder, async (rig) => {
    const selected = watch(rig, "BTC", "USD", CACHE_HOUR_S);
    rig.loop.setSubscribers([selected], "restore-cases");
    await advance(rig, 0, 10_000);
    const entries = rig.loop.checkpoint(100_000);
    for (const entry of entries) {
      Object.assign(entry, { quotes: [] });
    }
    rig.loop.suspend();
    rig.clock.now = 20_000;
    rig.loop.setSubscribers([selected], "restore-cases", false);
    rig.loop.restoreCheckpoint(entries, 110_000, "same-boot", "same-boot");
    rig.loop.setSubscribers([selected], "restore-cases");
    await advance(rig, 20_000, 21_000);
    expectTimes(times(rig, "BTC"), [0], "Saved pair without quote was acquired as new");
  });
}

export async function checkRestoreCases(): Promise<void> {
  await checkStaleAfterDisable();
  await checkRefreshAfterRestore();
  await checkCooldownAcrossSuspend();
  await checkFirstSuccessAfterSuspend();
  await checkNewPairDuringInactivity();
  await checkNewPairSharedUrl();
  await checkGenuineRemoval();
  await checkInterruptedAttemptBasis();
  await checkRestoredMissingQuoteIdentity();
  assert(activeSourceCount() === 0, "Restore cases left GLib sources running");
}
