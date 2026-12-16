import { PollLoop } from "../../src/poll-loop.js";
import type { Subscriber } from "../../src/poll-types.js";
import { getProvider } from "../../src/providers/index.js";
import { activeSourceCount, timeoutAdd } from "../../src/timeouts.js";
import { ERROR_MESSAGES } from "../../src/api-service-utils.js";
import { HTTPError } from "../../src/http-error.js";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

function wait(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    timeoutAdd(milliseconds, resolve);
  });
}

function assertNoSources(): void {
  assert(activeSourceCount() === 0, "Extension left GLib sources running");
}

function fixtureSubscriber(
  quote: string,
  onPrice: (price: number) => void,
  onError: (error: Error) => void,
): Subscriber {
  return {
    onUpdateError: onError,
    onUpdatePriceData: (prices) => {
      const [price] = prices;
      if (price !== undefined) {
        onPrice(price.value);
      }
    },
    onUpdateStart: () => {
      // No UI is needed.
    },
    options: { api: "coinbase", attribute: "last", base: "BTC", format: "{v}", quote },
  };
}

async function checkProviderCooldown(): Promise<void> {
  const errors = new Map<string, string>();
  const values = new Map<string, number>();
  const requests: string[] = [];
  let priceReady: (() => void) | undefined;
  let errorReady: (() => void) | undefined;
  let cooldownReady: (() => void) | undefined;
  const makeSubscriber = (base: string): Subscriber => ({
    onUpdateError: (error) => {
      errors.set(base, error.message);
      if (base === "ETH") {
        errorReady?.();
      }
      if (base === "USD") {
        cooldownReady?.();
      }
    },
    onUpdatePriceData: (prices) => {
      const [price] = prices;
      if (price !== undefined) {
        values.set(base, price.value);
        priceReady?.();
      }
    },
    onUpdateStart: () => {
      // No UI is needed in this fixture.
    },
    options: { api: "coinbase", attribute: "last", base, format: "{v}", quote: "GEL" },
  });
  const provider = getProvider("coinbase");
  let now = 0;
  const loop = new PollLoop(
    provider,
    (url) => {
      requests.push(url);
      if (requests.length === 1) {
        return Promise.resolve({ data: { currency: "BTC", rates: { GEL: "100" } } });
      }
      return Promise.reject(new HTTPError("Too many requests", 429));
    },
    () => now,
  );
  const btc = makeSubscriber("BTC");
  const eth = makeSubscriber("ETH");
  const usd = makeSubscriber("USD");
  try {
    await new Promise<void>((resolve) => {
      priceReady = resolve;
      loop.setSubscribers([btc], "test");
    });
    await new Promise<void>((resolve) => {
      errorReady = resolve;
      loop.setSubscribers([], "test");
      now += 60_000;
      loop.setSubscribers([btc, eth], "test");
    });
    assert(errors.get("BTC") === ERROR_MESSAGES.RATE_LIMITED, "Other quote was not marked stale");
    assert(errors.get("ETH") === ERROR_MESSAGES.RATE_LIMITED, "Rate limit was not displayed");
    assert(values.get("BTC") === 100, "Last valid quote was lost");
    await new Promise<void>((resolve) => {
      cooldownReady = resolve;
      loop.setSubscribers([btc, eth, usd], "test");
    });
    assert(errors.get("USD") === ERROR_MESSAGES.RATE_LIMITED, "New quote ignored cooldown");
    assert(requests.length === 2, "Reconfiguration bypassed provider cooldown");
  } finally {
    loop.destroy();
  }
}

async function checkRestartCooldown(): Promise<void> {
  const errors: Error[] = [];
  let ready: (() => void) | undefined;
  let requests = 0;
  let now = 0;
  const subscriber = fixtureSubscriber(
    "GEL",
    () => {
      ready?.();
    },
    (error) => {
      errors.push(error);
      ready?.();
    },
  );
  const loop = new PollLoop(
    getProvider("coinbase"),
    () => {
      requests += 1;
      return requests === 1
        ? Promise.reject(new HTTPError("Too many requests", 429, 120_000))
        : Promise.resolve({ data: { currency: "BTC", rates: { GEL: "100" } } });
    },
    () => now,
  );
  try {
    await new Promise<void>((resolve) => {
      ready = resolve;
      loop.setSubscribers([subscriber], "test");
    });
    loop.destroy();
    assertNoSources();
    now += 60_000;
    loop.setSubscribers([subscriber], "test");
    await wait(10);
    assert(requests === 1, "Restart bypassed Retry-After");
    assert(errors.length === 2, "Restart did not replay cooldown diagnostic");
    loop.destroy();
    assertNoSources();
    now += 60_000;
    await new Promise<void>((resolve) => {
      ready = resolve;
      loop.setSubscribers([subscriber], "test");
    });
    assert(requests === 2, "Provider did not recover after Retry-After");
    assert(errors.length === 2, "Recovered provider reported an unexpected error");
  } finally {
    loop.destroy();
  }
  assertNoSources();
}
export async function checkCooldowns(): Promise<void> {
  await checkProviderCooldown();
  await checkRestartCooldown();
}
