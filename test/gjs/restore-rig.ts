import { PollLoop } from "../../src/poll-loop.js";
import type { PriceData, Subscriber } from "../../src/poll-types.js";
import { getProvider } from "../../src/providers/index.js";
import { setPollTimerForTests } from "../../src/poll-timers.js";
import { controlledTimer } from "../shell/controlled-timer.js";
import { assert, currencyOf, runUntil, type Clock } from "./cadence-regression-support.js";

/* Controlled-clock rig for the focused restore cases: one production PollLoop, recorded events. */

export const MINUTE_MS = 60_000;
export const HOUR_MS = 3_600_000;
export const SIX_HOURS_MS = 6 * HOUR_MS;
/** The first request of a rig; later calls are answered from the same scripted responder. */
export const FIRST_CALL = 1;

export type Responder = (currency: string, call: number) => Promise<unknown>;

export interface Event {
  readonly at: number;
  readonly kind: "price" | "error" | "stale";
  readonly pair: string;
  readonly value?: number;
}

export interface Rig {
  readonly clock: Clock;
  readonly timer: ReturnType<typeof controlledTimer>;
  readonly loop: PollLoop;
  readonly requests: { at: number; currency: string }[];
  readonly events: Event[];
}

/** Runs one body against a fresh loop; the loop and timer hooks are always released. */
export function withRig(respond: Responder, body: (rig: Rig) => Promise<void>): Promise<void> {
  const clock: Clock = { now: 0 };
  const timer = controlledTimer(() => clock.now);
  setPollTimerForTests(timer);
  const requests: { at: number; currency: string }[] = [];
  const loop = new PollLoop(
    getProvider("coinbase"),
    (url) => {
      const currency = currencyOf(url);
      requests.push({ at: clock.now, currency });
      return respond(currency, requests.length);
    },
    () => clock.now,
  );
  const rig: Rig = { clock, events: [], loop, requests, timer };
  return body(rig).finally(() => {
    loop.destroy();
    setPollTimerForTests(undefined);
  });
}

/** A coinbase subscriber that records every price, error and staleness callback with its time. */
export function watch(rig: Rig, base: string, quote: string, seconds: number): Subscriber {
  const pair = `${base}/${quote}`;
  const record = (kind: Event["kind"], value?: number): void => {
    rig.events.push(
      value === undefined
        ? { at: rig.clock.now, kind, pair }
        : { at: rig.clock.now, kind, pair, value },
    );
  };
  return {
    onUpdateError: () => {
      record("error");
    },
    onUpdatePriceData: (prices: PriceData[]) => {
      const [price] = prices;
      if (price !== undefined) {
        record("price", price.value);
      }
    },
    onUpdateStale: () => {
      record("stale");
    },
    onUpdateStart: () => {
      // No UI is needed.
    },
    options: {
      api: "coinbase",
      attribute: "last",
      base,
      format: "{v}",
      quote,
      update_interval: seconds,
    },
  };
}

/** Measured request times for one currency, in virtual milliseconds. */
export function times(rig: Rig, currency: string): number[] {
  return rig.requests
    .filter((request) => request.currency === currency)
    .map((request) => request.at);
}

export function eventsAt(rig: Rig, pair: string, kind: Event["kind"], at: number): Event[] {
  return rig.events.filter(
    (event) => event.pair === pair && event.kind === kind && event.at === at,
  );
}

export function expectTimes(
  actual: readonly number[],
  expected: readonly number[],
  message: string,
): void {
  assert(
    JSON.stringify(actual) === JSON.stringify(expected),
    `${message}: expected ${JSON.stringify(expected)}, measured ${JSON.stringify(actual)}`,
  );
}

export async function advance(rig: Rig, from: number, to: number): Promise<void> {
  await runUntil(rig.timer, rig.clock, from, to);
}
