import type { controlledTimer } from "../shell/controlled-timer.js";
import type { PriceData, Subscriber } from "../../src/poll-types.js";

/* Shared controlled-clock helpers for the lifecycle cadence regression. */

export const HOUR_MS = 3_600_000;
export const USD_GEL_MS = 21_600_000;
export const BTC_INTERVAL_SECONDS = 3600;
export const USD_GEL_INTERVAL_SECONDS = 21_600;
export const RECONFIGURE_MS = 1_000_000;
export const LOCK_MS = HOUR_MS + 100_000;
export const UNLOCK_MS = LOCK_MS + 100_000;
export const END_MS = USD_GEL_MS + 60_000;
export const STEP_MS = 1000;

export interface Clock {
  now: number;
}

export interface RequestRecord {
  at: number;
  currency: string;
}

export interface PriceRecord {
  at: number;
  base: string;
  value: number;
  receivedAt: number;
}

export type Timer = ReturnType<typeof controlledTimer>;

export function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

/** Drain queued microtasks; the poll loop continues through promise callbacks. */
export function settle(): Promise<void> {
  let chain = Promise.resolve();
  for (let index = 0; index < 20; index += 1) {
    chain = chain.then(() => {
      // Each link yields one microtask turn.
    });
  }
  return chain;
}

export function currencyOf(url: string): string {
  return /[?&]currency=(?<currency>[^&]+)/u.exec(url)?.groups?.["currency"] ?? "";
}

export function responseFor(currency: string): { data: unknown } {
  if (currency === "USD") {
    return { data: { currency: "USD", rates: { GEL: "2.7" } } };
  }
  return { data: { currency: "BTC", rates: { GEL: "100000", USD: "60000" } } };
}

export function requestsFor(requests: readonly RequestRecord[], currency: string): RequestRecord[] {
  return requests.filter((request) => request.currency === currency);
}

/** Records receipt-time prices with the original PriceData date, not the replay time. */
export function recorder(
  base: string,
  quote: string,
  intervalSeconds: number,
  clock: Clock,
  prices: PriceRecord[],
): Subscriber {
  return {
    onUpdateError: () => {
      // No UI is needed.
    },
    onUpdatePriceData: (priceData: PriceData[]) => {
      const [price] = priceData;
      if (price !== undefined) {
        prices.push({
          at: clock.now,
          base,
          receivedAt: price.date.getTime(),
          value: price.value,
        });
      }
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
      update_interval: intervalSeconds,
    },
  };
}

/** Advance the virtual clock in fixed steps so each request carries its real virtual date. */
export async function runUntil(
  timer: Timer,
  clock: Clock,
  from: number,
  to: number,
): Promise<void> {
  let chain = Promise.resolve();
  for (let time = from; time <= to; time += STEP_MS) {
    chain = chain.then(async () => {
      clock.now = time;
      timer.advanceTo(time);
      await settle();
    });
  }
  await chain;
}
