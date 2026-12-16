import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { toError } from "../../src/api-service-utils.js";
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

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    timeoutAdd(ms, () => {
      resolve();
    });
  });
}

function subscriber(
  onStale: (() => void) | null = null,
  onError: ((_error: Error) => void) | null = null,
): Subscriber {
  return {
    onUpdateError:
      onError ??
      (() => {
        assert(true, "error callback");
      }),
    onUpdatePriceData: () => {
      assert(true, "price callback");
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

async function checkSignalsAndCancellation(): Promise<void> {
  let now = 0;
  let calls = 0;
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
      loop.setSubscribers([subscriber()], "test");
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
    loop.setNetworkAvailable(false);
    now += 10 * 60_000;
    loop.invalidateTransport();
    await wait(30);
    assert(staleCount > 0, "Age timer did not mark cached quote stale while offline");
    loop.setSubscribers([], "test");
    const before = staleCount;
    now += 10 * 60_000;
    await wait(30);
    assert(staleCount === before, "Empty targets retained an age timer");
  } finally {
    loop.destroy();
  }
}

async function checkRetryAfterAcrossReconnect(): Promise<void> {
  let now = 0;
  let calls = 0;
  const diagnostics: string[] = [];
  const target = subscriber(null, (error) => {
    diagnostics.push(error.message);
  });
  const loop = new PollLoop(
    getProvider("coinbase"),
    () => {
      calls += 1;
      return Promise.reject(new HTTPError("Too many requests", 429, 5000));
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
        subscriber(null, (error) => {
          diagnostics.push(error.message);
        }),
      ],
      "test",
    );
    await wait(30);
    assert(calls === 1, "Reconnect or reconfiguration bypassed Retry-After");
    assert(
      diagnostics.some((message) => message.includes("rate limit")),
      "Cooldown diagnostic was lost",
    );
  } finally {
    loop.destroy();
  }
}

function checkNativeError(): void {
  const native = GLib.Error.new_literal(
    GLib.quark_from_string("g-io-error-quark"),
    Gio.IOErrorEnum.HOST_UNREACHABLE,
    "Host unreachable",
  );
  const converted = toError(native);
  assert(converted.message.includes("Host unreachable"), "Actual GLib.Error message was lost");
  assert(converted.message.includes("code"), "Actual GLib.Error code was lost");
}

try {
  await checkSignalsAndCancellation();
  await checkStaleAgeAndEmptyTargets();
  await checkRetryAfterAcrossReconnect();
  checkNativeError();
  print("GJS_LIFECYCLE_SMOKE_OK");
} finally {
  removeAllTimeouts();
}
