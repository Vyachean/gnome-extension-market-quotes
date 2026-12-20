import { CircuitBreaker, ERROR_MESSAGES } from "../../src/api-service-utils.js";
import { updateFailureState } from "../../src/poll-failures.js";
import { preserveRateLimit } from "../../src/poll-transport.js";
import { HTTPError } from "../../src/http-error.js";
import { PollLoop } from "../../src/poll-loop.js";
import type { Subscriber } from "../../src/poll-types.js";
import { getProvider } from "../../src/providers/index.js";
import { removeAllTimeouts, timeoutAdd } from "../../src/timeouts.js";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

function subscriber(): Subscriber {
  return {
    onUpdateError: () => {
      assert(true, "error callback");
    },
    onUpdatePriceData: () => {
      assert(true, "price callback");
    },
    onUpdateStale: () => {
      assert(true, "stale callback");
    },
    onUpdateStart: () => {
      assert(true, "start callback");
    },
    options: { api: "coinbase", attribute: "last", base: "BTC", format: "{v}", quote: "GEL" },
  };
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    timeoutAdd(ms, resolve);
  });
}

function checkRateLimitCategory(): void {
  const initial = {
    blockedError: undefined,
    blockedUntil: 0,
    failures: 0,
    rateLimitUntil: 0,
    serverBlockedUntil: 0,
  };
  const result = updateFailureState(
    new HTTPError("Too many requests", 429),
    initial,
    new CircuitBreaker(),
    100,
    1000,
  );
  assert(preserveRateLimit(result.state), "Rate limit category must preserve blocking");
  const messageOnly = new Error(ERROR_MESSAGES.RATE_LIMITED);
  const uncategorized = Object.assign(result.state, { blockedError: messageOnly });
  assert(!preserveRateLimit(uncategorized), "Message text must not determine blocking");
}

export async function checkRateLimitFallbackAcrossReconnect(): Promise<void> {
  checkRateLimitCategory();
  const priorRandom = Math.random;
  Math.random = () => 0;
  let now = 0;
  let calls = 0;
  let notifyCall: (() => void) | undefined;
  const waitForNextCall = (): Promise<void> =>
    new Promise((resolve) => {
      notifyCall = resolve;
    });
  const loop = new PollLoop(
    getProvider("coinbase"),
    () => {
      calls += 1;
      notifyCall?.();
      notifyCall = undefined;
      return calls < 6
        ? Promise.reject(new HTTPError("Too many requests", 429))
        : Promise.resolve({ data: { currency: "BTC", rates: { GEL: "300" } } });
    },
    () => now,
  );
  try {
    let nextCall = waitForNextCall();
    loop.setSubscribers([subscriber()], "test");
    await nextCall;
    await Promise.resolve();
    assert(calls === 1, "Fallback rate-limit fixture did not make one request");

    const advanceToNextRequest = async (deadline: number): Promise<void> => {
      nextCall = waitForNextCall();
      now = deadline;
      loop.invalidateTransport();
      await nextCall;
      await Promise.resolve();
    };
    await advanceToNextRequest(60_000);
    await advanceToNextRequest(120_000);
    await advanceToNextRequest(180_000);
    await advanceToNextRequest(300_000);
    assert(calls === 5, "Repeated 429 fixture did not establish provider fallback");

    // The fifth 429 sets 240 seconds of fallback, longer than Coinbase's 60s interval.
    loop.setNetworkAvailable(false);
    now = 300_000;
    loop.setNetworkAvailable(true);
    loop.invalidateTransport();
    loop.setNetworkAvailable(false);
    now = 300_001;
    loop.setNetworkAvailable(true);
    loop.invalidateTransport();
    await wait(30);
    assert(calls === 5, "Reconnect or resume shortened provider fallback backoff");

    nextCall = waitForNextCall();
    now = 540_000;
    loop.invalidateTransport();
    await nextCall;
    await Promise.resolve();
    assert(calls === 6, "Provider fallback did not recover at its actual deadline");
  } finally {
    loop.destroy();
    Math.random = priorRandom;
  }
}

try {
  await checkRateLimitFallbackAcrossReconnect();
  print("GJS_RATE_LIMIT_FALLBACK_SMOKE_OK");
} finally {
  removeAllTimeouts();
}
