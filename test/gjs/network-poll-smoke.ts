import type Gio from "gi://Gio";
import { PollLoop } from "../../src/poll-loop.js";
import type { Subscriber } from "../../src/poll-types.js";
import { getProvider } from "../../src/providers/index.js";
import { activeSourceCount, timeoutAdd } from "../../src/timeouts.js";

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

async function checkPollCancellation(): Promise<void> {
  let started: (() => void) | undefined;
  let freshQuote: (() => void) | undefined;
  let finishOld: ((value: unknown) => void) | undefined;
  let oldCancellable: Gio.Cancellable | null | undefined;
  const values: number[] = [];
  const errors: Error[] = [];
  let requests = 0;
  const subscriber: Subscriber = {
    onUpdateError: (error) => {
      errors.push(error);
    },
    onUpdatePriceData: (prices) => {
      const [price] = prices;
      if (price !== undefined) {
        values.push(price.value);
        freshQuote?.();
      }
    },
    onUpdateStart: () => {
      // No UI is needed in this fixture.
    },
    options: { api: "coinbase", attribute: "last", base: "BTC", format: "{v}", quote: "GEL" },
  };
  let now = 0;
  const loop = new PollLoop(
    getProvider("coinbase"),
    (_url, { cancellable }) => {
      requests += 1;
      if (requests === 1) {
        oldCancellable = cancellable;
        return new Promise<unknown>((resolve) => {
          finishOld = resolve;
          started?.();
        });
      }
      return Promise.resolve({ data: { currency: "BTC", rates: { GEL: "200" } } });
    },
    () => now,
  );
  try {
    await new Promise<void>((resolve) => {
      started = resolve;
      loop.setSubscribers([subscriber], "test");
    });
    loop.destroy();
    assert(oldCancellable?.is_cancelled() === true, "Disabled loop did not cancel its request");
    await new Promise<void>((resolve) => {
      freshQuote = resolve;
      now += 60_000;
      loop.setSubscribers([subscriber], "test");
    });
    finishOld?.({ data: { currency: "BTC", rates: { GEL: "100" } } });
    await wait(10);
    assert(values.length === 1 && values[0] === 200, "Cancelled response replaced the new quote");
    assert(errors.length === 0, "Cancelled request reported an error after restart");
    assert(requests === 2, "Duplicate poll requests started");
  } finally {
    loop.destroy();
  }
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

async function checkSharedUrl(): Promise<void> {
  const values: number[] = [];
  const errors: Error[] = [];
  let requests = 0;
  let started: (() => void) | undefined;
  let finish: ((value: unknown) => void) | undefined;
  let active: Gio.Cancellable | null | undefined;
  const loop = new PollLoop(getProvider("coinbase"), (_url, { cancellable }) => {
    requests += 1;
    active = cancellable;
    return new Promise<unknown>((resolve) => {
      finish = resolve;
      started?.();
    });
  });
  const record = (price: number): void => {
    values.push(price);
  };
  const report = (error: Error): void => {
    errors.push(error);
  };
  const gel = fixtureSubscriber("GEL", record, report);
  const usd = fixtureSubscriber("USD", record, report);
  const removed = fixtureSubscriber(
    "EUR",
    () => {
      throw new Error("Removed subscriber was notified");
    },
    report,
  );
  try {
    await new Promise<void>((resolve) => {
      started = resolve;
      loop.setSubscribers([gel, removed], "test");
    });
    loop.setSubscribers([usd, gel], "test");
    assert(active?.is_cancelled() === false, "Shared in-flight URL was cancelled");
    finish?.({ data: { currency: "BTC", rates: { GEL: "100", USD: "200" } } });
    await wait(10);
    assert(requests === 1, "Identical URL triggered multiple requests");
    assert(values.join(",") === "200,100", "Shared response was not delivered to current pairs");
    assert(errors.length === 0, "Removed subscriber or current pair reported an error");
  } finally {
    loop.destroy();
  }
  assertNoSources();
}

export async function checkPollingLifecycle(): Promise<void> {
  await checkPollCancellation();
  assertNoSources();
  await checkSharedUrl();
}
