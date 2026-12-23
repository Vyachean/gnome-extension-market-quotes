import { PollLoop } from "../../src/poll-loop.js";
import { setPollTimerForTests, type PollTimer } from "../../src/poll-timers.js";
import type { Subscriber } from "../../src/poll-types.js";
import { getProvider } from "../../src/providers/index.js";
import { activeSourceCount } from "../../src/timeouts.js";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

function subscriber(
  base: string,
  quote: string,
  interval?: number,
  receive?: (value: number) => void,
): Subscriber {
  const options = { api: "coinbase", attribute: "last", base, format: "{v}", quote };
  if (interval !== undefined) {
    Object.assign(options, { update_interval: interval });
  }
  return {
    onUpdateError: () => {
      // No UI is needed.
    },
    onUpdatePriceData: (prices) => {
      const [price] = prices;
      if (price !== undefined) {
        receive?.(price.value);
      }
    },
    onUpdateStart: () => {
      // No UI is needed.
    },
    options,
  };
}

function controlledTimer(now: () => number): PollTimer & {
  advanceTo: (time: number) => void;
  readonly active: number;
} {
  let nextId = 1;
  const jobs = new Map<number, { at: number; callback: () => void }>();
  return {
    get active() {
      return jobs.size;
    },
    add: (delay, callback) => {
      const id = nextId;
      nextId += 1;
      jobs.set(id, { at: now() + delay, callback });
      return id;
    },
    advanceTo: (time) => {
      let iterations = 0;
      for (;;) {
        let item: [number, { at: number; callback: () => void }] | undefined;
        for (const entry of jobs.entries()) {
          if (entry[1].at <= time && (item === undefined || entry[1].at < item[1].at)) {
            item = entry;
          }
        }
        if (item === undefined) {
          return;
        }
        iterations += 1;
        if (iterations > 20) {
          throw new Error("Fake timer iteration bound exceeded");
        }
        const [id, job] = item;
        jobs.delete(id);
        job.callback();
      }
    },
    remove: (id) => {
      jobs.delete(id);
    },
  };
}

async function flush(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

export async function checkPollCadence(): Promise<void> {
  let now = 0;
  const timer = controlledTimer(() => now);
  setPollTimerForTests(timer);
  const requests: { at: number; finish: (data: unknown) => void; url: string }[] = [];
  const values: number[] = [];
  const loop = new PollLoop(
    getProvider("coinbase"),
    (url) =>
      new Promise((resolve) => {
        requests.push({
          at: now,
          finish: (data) => {
            resolve(data);
          },
          url,
        });
      }),
    () => now,
  );
  const btcGEL = subscriber("BTC", "GEL", 5, (value) => {
    values.push(value);
  });
  const btcUSD = subscriber("BTC", "USD", 5, (value) => {
    values.push(value);
  });
  const ethUSD = subscriber("ETH", "USD", 5, (value) => {
    values.push(value);
  });
  try {
    loop.setSubscribers([btcGEL, btcUSD, ethUSD], "cadence-test");
    timer.advanceTo(0);
    assert(requests.length === 1, "Same Coinbase URL was requested more than once");
    assert(
      requests[0]?.url === getProvider("coinbase").getUrl(btcGEL.options),
      "Unexpected exact Coinbase URL",
    );
    requests[0]?.finish({ data: { currency: "BTC", rates: { GEL: "100", USD: "200" } } });
    await flush();
    assert(values.join(",") === "100,200", "Shared URL response missed a quote subscriber");
    now = 59_999;
    timer.advanceTo(now);
    assert(requests.length === 1, "Poll started before provider minimum interval");
    now = 60_000;
    timer.advanceTo(now);
    assert(requests.length === 2, "Different URL was not serviced when due");
    assert(
      requests[1]?.url === getProvider("coinbase").getUrl(ethUSD.options),
      "Due fairness selected wrong URL",
    );
    requests[1]?.finish({ data: { currency: "ETH", rates: { USD: "300" } } });
    await flush();
    now = 119_999;
    timer.advanceTo(now);
    assert(requests.length === 2, "Slow URL was polled before its provider minimum");
    now = 120_000;
    timer.advanceTo(now);
    assert(requests.length === 3, "Slow URL did not receive its ordinary due poll");
    assert(timer.active <= 1, "More than one poll timer source is active");
  } finally {
    loop.destroy();
    setPollTimerForTests(undefined);
  }
  assert(activeSourceCount() === 0, "Cadence fixture left GLib sources running");
}
