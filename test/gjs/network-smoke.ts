import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { ERROR_MESSAGES } from "../../src/api-service-utils.js";
import { HTTPError } from "../../src/http-error.js";
import { PollLoop } from "../../src/poll-loop.js";
import type { Subscriber } from "../../src/poll-types.js";
import { getProvider } from "../../src/providers/index.js";
import { createDeadline } from "../../src/request-deadline.js";
import { readJson } from "../../src/response-stream.js";
import { activeSourceCount, removeAllTimeouts, timeoutAdd } from "../../src/timeouts.js";
import { field, MAX_RESPONSE_BYTES } from "../../src/validation.js";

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

async function assertRejects(operation: () => Promise<unknown>, message: string): Promise<void> {
  try {
    await operation();
  } catch {
    return;
  }
  throw new Error(message);
}

async function read(bytes: Uint8Array, cancellable: Gio.Cancellable): Promise<unknown> {
  const stream = Gio.MemoryInputStream.new_from_bytes(new GLib.Bytes(bytes));
  try {
    return await readJson(stream, cancellable);
  } finally {
    stream.close(null);
  }
}

async function checkDeadlines(): Promise<void> {
  const parent = new Gio.Cancellable();
  const first = createDeadline(parent, 10);
  const second = createDeadline(parent, 1000);
  try {
    await wait(50);
    assert(first.expired(), "Request deadline did not expire");
    assert(first.cancellable.is_cancelled(), "Expired request was not cancelled");
    assert(!parent.is_cancelled(), "Deadline cancelled the parent");
    assert(!second.cancellable.is_cancelled(), "Deadline cancelled another request");
    parent.cancel();
    assert(second.cancellable.is_cancelled(), "Parent cancellation did not propagate");
    assert(!second.expired(), "Parent cancellation was confused with timeout");
  } finally {
    first.dispose();
    second.dispose();
  }

  const alreadyCancelled = createDeadline(parent, 1000);
  try {
    assert(alreadyCancelled.cancellable.is_cancelled(), "Pre-cancelled parent ignored");
  } finally {
    alreadyCancelled.dispose();
  }

  const freshParent = new Gio.Cancellable();
  const disposed = createDeadline(freshParent, 10);
  disposed.dispose();
  disposed.dispose();
  freshParent.cancel();
  await wait(50);
  assert(!disposed.cancellable.is_cancelled(), "Disposed request still receives cancellation");
  assert(!disposed.expired(), "Disposed timer was not removed");
}

async function checkResponses(): Promise<void> {
  const encoder = new TextEncoder();
  const cancellable = new Gio.Cancellable();
  const data = await read(encoder.encode('{"price":"123.45"}'), cancellable);
  assert(field(data, "price") === "123.45", "Valid JSON was not read");

  const boundary = new Uint8Array(MAX_RESPONSE_BYTES);
  boundary.fill(32);
  boundary.set(encoder.encode('{"price":1}'));
  assert(field(await read(boundary, cancellable), "price") === 1, "Exact size limit rejected");
  const expected = `${"a".repeat(16_373)}₾`;
  const split = encoder.encode(JSON.stringify({ value: expected }));
  const decoded = await read(split, cancellable);
  assert(field(decoded, "value") === expected, "UTF-8 spanning chunks corrupted");

  const large = new Uint8Array(MAX_RESPONSE_BYTES + 1);
  large.fill(32);
  await assertRejects(() => read(large, cancellable), "Oversized response accepted");
  await assertRejects(() => read(encoder.encode("{"), cancellable), "Malformed JSON accepted");
  await assertRejects(
    () => read(new Uint8Array([34, 255, 34]), cancellable),
    "Invalid UTF-8 accepted",
  );

  cancellable.cancel();
  await assertRejects(
    () => read(encoder.encode('{"price":1}'), cancellable),
    "Cancelled stream accepted",
  );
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
  const removed = fixtureSubscriber("EUR", () => {
    throw new Error("Removed subscriber was notified");
  }, report);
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

try {
  await checkDeadlines();
  await checkResponses();
  await checkProviderCooldown();
  await checkPollCancellation();
  assertNoSources();
  await checkSharedUrl();
  await checkRestartCooldown();
  console.log("GJS_NETWORK_SMOKE_OK");
} finally {
  removeAllTimeouts();
}
