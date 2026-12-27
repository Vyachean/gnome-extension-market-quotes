import type Gio from "gi://Gio";
import { PollLoop } from "../../src/poll-loop.js";
import { controlledTimer } from "../shell/controlled-timer.js";
import { setPollTimerForTests } from "../../src/poll-timers.js";
import { getProvider } from "../../src/providers/index.js";
import { activeSourceCount } from "../../src/timeouts.js";
import {
  assert,
  currencyOf,
  recorder,
  responseFor,
  runUntil,
  settle,
  STEP_MS,
  USD_GEL_INTERVAL_SECONDS,
  USD_GEL_MS,
  type Clock,
  type PriceRecord,
  type RequestRecord,
} from "./cadence-regression-support.js";

/**
 * A response held while suspended must neither deliver a quote nor move the completion
 * time. Re-enable is then overdue from the last real success, not from the cancelled request.
 */
export async function checkInFlightCancellation(): Promise<void> {
  const clock: Clock = { now: 0 };
  const timer = controlledTimer(() => clock.now);
  setPollTimerForTests(timer);
  const requests: RequestRecord[] = [];
  const prices: PriceRecord[] = [];
  const pending: {
    held?: { cancellable: Gio.Cancellable | null; resolve: (value: unknown) => void };
  } = {};
  const loop = new PollLoop(
    getProvider("coinbase"),
    (url, options) => {
      const currency = currencyOf(url);
      requests.push({ at: clock.now, currency });
      if (requests.length === 2) {
        return new Promise((resolve) => {
          pending.held = { cancellable: options.cancellable, resolve };
        });
      }
      return Promise.resolve(responseFor(currency));
    },
    () => clock.now,
  );
  const usd = recorder("USD", "GEL", USD_GEL_INTERVAL_SECONDS, clock, prices);
  try {
    loop.setSubscribers([usd], "cadence-regression");
    await runUntil(timer, clock, 0, USD_GEL_MS + STEP_MS);
    const inFlight = pending.held;
    assert(
      requests.length === 2 && inFlight !== undefined,
      "Second request was not held in flight",
    );
    loop.suspend();
    assert(
      inFlight.cancellable?.is_cancelled() === true,
      "Suspend did not cancel the in-flight request",
    );
    inFlight.resolve(responseFor("USD"));
    await settle();
    await runUntil(timer, clock, USD_GEL_MS + 2 * STEP_MS, USD_GEL_MS + 2 * STEP_MS);
    assert(
      prices.every((price) => price.at <= USD_GEL_MS + STEP_MS),
      "Cancelled response delivered a quote while disabled",
    );
    const reenable = USD_GEL_MS + 200_000;
    await runUntil(timer, clock, USD_GEL_MS + 3 * STEP_MS, reenable - STEP_MS);
    clock.now = reenable;
    const restored = recorder("USD", "GEL", USD_GEL_INTERVAL_SECONDS, clock, prices);
    loop.setSubscribers([restored], "cadence-regression");
    // Start at the re-enable time so the overdue poll fires at its true virtual timestamp.
    await runUntil(timer, clock, reenable, reenable + STEP_MS);
    assert(
      JSON.stringify(requests.map((request) => request.at)) ===
        JSON.stringify([0, USD_GEL_MS, reenable]),
      "Cancelled response moved the completion time; re-enable did not use the last success",
    );
  } finally {
    loop.destroy();
    setPollTimerForTests(undefined);
  }
  assert(activeSourceCount() === 0, "In-flight regression left GLib sources running");
}
