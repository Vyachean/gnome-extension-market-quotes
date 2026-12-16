import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { toError } from "../../src/api-service-utils.js";
import { HTTPError } from "../../src/http-error.js";
import { PollLoop } from "../../src/poll-loop.js";
import type { Subscriber } from "../../src/poll-types.js";
import { getProvider, type BaseProvider } from "../../src/providers/index.js";
import { activeSourceCount, removeAllTimeouts, timeoutAdd } from "../../src/timeouts.js";
function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}
function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    timeoutAdd(ms, resolve);
  });
}
function subscriber(
  onStale: (() => void) | null = null,
  onError: ((_error: Error) => void) | null = null,
  onPrice: ((price: number) => void) | null = null,
): Subscriber {
  return {
    onUpdateError:
      onError ??
      (() => {
        assert(true, "error callback");
      }),
    onUpdatePriceData: (prices) => {
      const [price] = prices;
      if (price !== undefined && onPrice !== null) {
        onPrice(price.value);
      }
    },
    onUpdateStale:
      onStale ??
      (() => {
        assert(true, "stale callback");
      }),
    onUpdateStart: () => {
      assert(true, "start callback");
    },
    options: { api: "coinbase", attribute: "last", base: "BTC", format: "{v}", quote: "GEL" },
  };
}
function assertRateLimitDiagnostic(diagnostics: string[], label: string): void {
  assert(diagnostics.length === 1, `${label} missed cooldown diagnostic`);
  assert(diagnostics[0]?.includes("rate limit") === true, `${label} received wrong diagnostic`);
}
async function checkSignalsAndCancellation(): Promise<void> {
  let now = 0;
  let calls = 0;
  const values: number[] = [];
  const errors: string[] = [];
  const pending: {
    resolve?: (value: unknown) => void;
    cancellable?: Gio.Cancellable | null;
    start?: () => void;
  } = {};
  const loop = new PollLoop(
    getProvider("coinbase"),
    (_url, options) => {
      calls += 1;
      if (calls === 1) {
        pending.cancellable = options.cancellable;
        pending.start?.();
        return new Promise((resolve) => {
          pending.resolve = resolve;
        });
      }
      return Promise.resolve({ data: { currency: "BTC", rates: { GEL: "200" } } });
    },
    () => now,
  );
  try {
    await new Promise<void>((resolve) => {
      pending.start = resolve;
      loop.setSubscribers(
        [
          subscriber(
            null,
            (error) => {
              errors.push(error.message);
            },
            (price) => {
              values.push(price);
            },
          ),
        ],
        "test",
      );
    });
    loop.setNetworkAvailable(false);
    loop.setNetworkAvailable(false);
    assert(
      pending.cancellable?.is_cancelled() === true,
      "Offline transition did not cancel pending request",
    );
    loop.setNetworkAvailable(true);
    loop.setNetworkAvailable(true);
    await wait(30);
    pending.resolve?.({ data: { currency: "BTC", rates: { GEL: "100" } } });
    await wait(5);
    assert(calls === 1, "Duplicate availability notifications caused a retry burst");
    now += 60_000;
    loop.invalidateTransport();
    await wait(30);
    assert(calls === 2, "Resume with unchanged connectivity did not restart polling");
    assert(values.length === 1 && values[0] === 200, "Late response replaced the recovered quote");
    assert(errors.length === 0, "Late response reported an error after cancellation");
  } finally {
    loop.destroy();
  }
}
async function checkStaleAgeAndEmptyTargets(): Promise<void> {
  let now = 0;
  let staleCount = 0;
  const loop = new PollLoop(
    getProvider("coinbase"),
    () => Promise.resolve({ data: { currency: "BTC", rates: { GEL: "100" } } }),
    () => now,
  );
  const target = subscriber(() => {
    staleCount += 1;
  });
  try {
    loop.setSubscribers([target], "test");
    await wait(10);
    assert(activeSourceCount() > 0, "Fresh quote did not retain its age timer before expiry");
    loop.setNetworkAvailable(false);
    now += 10 * 60_000;
    loop.invalidateTransport();
    await wait(30);
    assert(staleCount > 0, "Age timer did not mark cached quote stale while offline");
    assert(activeSourceCount() === 0, "Expired quote retained an age timer");
    loop.setSubscribers([], "test");
    const before = staleCount;
    now += 10 * 60_000;
    await wait(30);
    assert(staleCount === before, "Removed target received a stale notification");
  } finally {
    loop.destroy();
  }
  const emptyTargetLoop = new PollLoop(
    getProvider("coinbase"),
    () => Promise.resolve({ data: { currency: "BTC", rates: { GEL: "100" } } }),
    () => now,
  );
  try {
    emptyTargetLoop.setSubscribers([target], "test");
    await wait(10);
    assert(activeSourceCount() > 0, "Fresh quote did not leave an age timer pending");
    emptyTargetLoop.setSubscribers([], "test");
    assert(activeSourceCount() === 0, "Empty targets retained an age timer");
  } finally {
    emptyTargetLoop.destroy();
  }
}
async function checkRetryAfterAcrossReconnect(): Promise<void> {
  let now = 0;
  let calls = 0;
  const diagnostics: string[] = [];
  const newSubscriberDiagnostics: string[] = [];
  const values: number[] = [];
  const target = subscriber(
    null,
    (error) => {
      diagnostics.push(error.message);
    },
    (price) => {
      values.push(price);
    },
  );
  const loop = new PollLoop(
    getProvider("coinbase"),
    () => {
      calls += 1;
      if (calls === 1) {
        return Promise.reject(new HTTPError("Too many requests", 429, 120_000));
      }
      return Promise.resolve({ data: { currency: "BTC", rates: { GEL: "250" } } });
    },
    () => now,
  );
  try {
    loop.setSubscribers([target], "test");
    await wait(20);
    assert(calls === 1, "Rate limit fixture did not make one request");
    loop.setNetworkAvailable(false);
    now += 1000;
    loop.setNetworkAvailable(true);
    loop.destroy();
    loop.setSubscribers(
      [
        subscriber(
          null,
          (error) => {
            newSubscriberDiagnostics.push(error.message);
          },
          (price) => {
            values.push(price);
          },
        ),
      ],
      "test",
    );
    await wait(30);
    assert(calls === 1, "Reconnect or reconfiguration bypassed Retry-After");
    assertRateLimitDiagnostic(diagnostics, "Original subscriber");
    assertRateLimitDiagnostic(newSubscriberDiagnostics, "New subscriber");
    now = 119_999;
    loop.invalidateTransport();
    await wait(20);
    assert(calls === 1, "Reconnect shortened provider fallback below server deadline");
    now = 120_000;
    loop.invalidateTransport();
    await wait(20);
    assert(calls === 2, "Provider did not recover at the server deadline");
    assert(values.length === 1 && values[0] === 250, "Recovered quote value was not delivered");
    assert(diagnostics.length === 1, "Unexpected error was reported after recovery");
  } finally {
    loop.destroy();
  }
}
async function checkRateLimitFallbackAcrossReconnect(): Promise<void> {
  const priorRandom = Math.random;
  Math.random = () => 0;
  let now = 0;
  let calls = 0;
  const baseProvider = getProvider("coinbase");
  const provider: BaseProvider.Api = {
    apiDocs: baseProvider.apiDocs,
    apiName: baseProvider.apiName,
    getDefaultTicker: baseProvider.getDefaultTicker,
    getLabel: baseProvider.getLabel,
    getLast: baseProvider.getLast,
    getTicker: baseProvider.getTicker,
    getUrl: baseProvider.getUrl,
    interval: 5,
    parseData: baseProvider.parseData,
    retired: baseProvider.retired,
  };
  const loop = new PollLoop(
    provider,
    () => {
      calls += 1;
      return Promise.reject(new HTTPError("Too many requests", 429));
    },
    () => now,
  );
  try {
    loop.setSubscribers([subscriber()], "test");
    await wait(20);
    assert(calls === 1, "Fallback rate-limit fixture did not make one request");
    loop.setNetworkAvailable(false);
    now = 1000;
    loop.setNetworkAvailable(true);
    loop.invalidateTransport();
    loop.setNetworkAvailable(false);
    now = 2000;
    loop.setNetworkAvailable(true);
    loop.invalidateTransport();
    now = 14_999;
    loop.invalidateTransport();
    await wait(20);
    assert(calls === 1, "Reconnect or resume shortened provider fallback backoff");
    now = 15_000;
    loop.invalidateTransport();
    await wait(20);
    assert(calls === 2, "Provider fallback did not recover at its actual deadline");
  } finally {
    loop.destroy();
    Math.random = priorRandom;
  }
}

function checkNativeError(): void {
  const domain = GLib.quark_from_string("g-io-error-quark");
  const native = GLib.Error.new_literal(
    domain,
    Gio.IOErrorEnum.HOST_UNREACHABLE,
    "Host unreachable",
  );
  const converted = toError(native);
  assert(
    converted.message.includes("Host unreachable") && converted.message.includes("code"),
    "Actual GLib.Error details were lost",
  );
}
try {
  await checkSignalsAndCancellation();
  await checkStaleAgeAndEmptyTargets();
  await checkRetryAfterAcrossReconnect();
  await checkRateLimitFallbackAcrossReconnect();
  checkNativeError();
  print("GJS_LIFECYCLE_SMOKE_OK");
} finally {
  removeAllTimeouts();
}
