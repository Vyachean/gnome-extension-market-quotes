import { PollLoop } from "../../src/poll-loop.js";
import type { Subscriber } from "../../src/poll-types.js";
import { getProvider } from "../../src/providers/index.js";
import { timeoutAdd } from "../../src/timeouts.js";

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
  onRefresh: (state: "queued" | "cooldown" | "loading" | "offline" | "idle") => void,
): Subscriber {
  return {
    onRefreshQueued: onRefresh,
    onUpdateError: () => {
      assert(true, "unexpected quote error");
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

async function checkOfflineReconnect(): Promise<void> {
  let reconnectCalls = 0;
  const states: string[] = [];
  const reconnectSubscriber = subscriber((state) => {
    states.push(state);
  });
  const reconnectLoop = new PollLoop(getProvider("coinbase"), () => {
    reconnectCalls += 1;
    return Promise.resolve({ data: { currency: "BTC", rates: { GEL: "200" } } });
  });
  try {
    reconnectLoop.setNetworkAvailable(false);
    reconnectLoop.setSubscribers([reconnectSubscriber], "test");
    reconnectLoop.requestRefresh(reconnectSubscriber);
    reconnectLoop.setNetworkAvailable(true);
    await wait(30);
    assert(reconnectCalls === 1, "Offline manual refresh did not resume on reconnect");
    assert(states.includes("queued"), "Reconnect did not restore queued refresh feedback");
  } finally {
    reconnectLoop.destroy();
  }
}

async function checkManualRefreshLifecycle(): Promise<void> {
  await checkOfflineReconnect();

  let now = 0;
  let calls = 0;
  let resolveFirst: ((value: unknown) => void) | undefined;
  const states: string[] = [];
  const first = subscriber((state) => {
    states.push(`first:${state}`);
  });
  const shared = subscriber((state) => {
    states.push(`shared:${state}`);
  });
  const loop = new PollLoop(
    getProvider("coinbase"),
    () => {
      calls += 1;
      if (calls === 1) {
        return new Promise((resolve) => {
          resolveFirst = resolve;
        });
      }
      return Promise.resolve({ data: { currency: "BTC", rates: { GEL: "200" } } });
    },
    () => now,
  );
  try {
    loop.setSubscribers([first, shared], "test");
    await wait(10);
    assert(calls === 1, "Shared URL started duplicate automatic requests");
    loop.requestRefresh(first);
    assert(states.includes("first:loading"), "Active request did not show loading feedback");
    loop.invalidateTransport();
    now = 60_000;
    loop.requestRefresh(first);
    await wait(30);
    assert(calls === 2, "Transport invalidation lost the active manual refresh intent");
    loop.setNetworkAvailable(false);
    loop.requestRefresh(shared);
    assert(states.includes("shared:offline"), "Offline refresh did not show offline feedback");
    assert(states.includes("first:offline"), "Shared URL subscriber missed offline feedback");
    resolveFirst?.({ data: { currency: "BTC", rates: { GEL: "100" } } });
    loop.setNetworkAvailable(true);
    await wait(30);
    assert(calls === 2, "Reconnect started duplicate request before request budget elapsed");
    now = 120_000;
    loop.invalidateTransport();
    await wait(30);
    assert(calls === 3, "Pending offline refresh did not resume after the request budget");
    loop.requestRefresh(first);
    assert(states.includes("first:cooldown"), "Refresh during cooldown did not report cooldown");
    loop.setSubscribers([shared], "test");
    const before = states.length;
    loop.requestRefresh(first);
    assert(states.length === before, "Removed subscriber retained a refresh action");
  } finally {
    loop.destroy();
  }
}

export { checkManualRefreshLifecycle };
