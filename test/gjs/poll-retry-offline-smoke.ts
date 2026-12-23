import { HTTPError } from "../../src/http-error.js";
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

function timerFor(now: () => number): PollTimer & { advanceTo: (time: number) => void } {
  let nextId = 1;
  const jobs = new Map<number, { at: number; callback: () => void }>();
  return {
    add: (delay, callback) => {
      const id = nextId;
      nextId += 1;
      jobs.set(id, { at: now() + delay, callback });
      return id;
    },
    advanceTo: (time) => {
      for (;;) {
        let nextIdToRun: number | undefined;
        let nextJob: { at: number; callback: () => void } | undefined;
        for (const [id, job] of jobs.entries()) {
          if (job.at <= time && (nextJob === undefined || job.at < nextJob.at)) {
            nextIdToRun = id;
            nextJob = job;
          }
        }
        if (nextIdToRun === undefined || nextJob === undefined) {
          return;
        }
        jobs.delete(nextIdToRun);
        nextJob.callback();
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
  await Promise.resolve();
}

function makeSubscriber(): Subscriber {
  return {
    onUpdateError: (_error) => {
      // No UI is needed in this fixture.
    },
    onUpdatePriceData: (_prices) => {
      // No UI is needed in this fixture.
    },
    onUpdateStart: () => {
      // No UI is needed in this fixture.
    },
    options: {
      api: "coinbase",
      attribute: "last",
      base: "BTC",
      format: "{v}",
      quote: "USD",
      update_interval: 600,
    },
  };
}

export async function checkRetryOfflineCadence(): Promise<void> {
  let now = 0;
  let calls = 0;
  const callsAt: number[] = [];
  const timer = timerFor(() => now);
  const subscriber = makeSubscriber();
  setPollTimerForTests(timer);
  const loop = new PollLoop(
    getProvider("coinbase"),
    () => {
      calls += 1;
      callsAt.push(now);
      if (calls === 1) {
        return Promise.reject(new HTTPError("Too many requests", 429, 120_000));
      }
      return Promise.resolve({ data: { currency: "BTC", rates: { USD: "100" } } });
    },
    () => now,
  );
  try {
    loop.setSubscribers([subscriber], "test");
    timer.advanceTo(0);
    await flush();
    assert(calls === 1 && callsAt[0] === 0, "Initial BTC request did not fail at t=0");
    now = 30_000;
    loop.setNetworkAvailable(false);
    loop.requestRefresh(subscriber);
    subscriber.options.update_interval = 300;
    loop.setSubscribers([subscriber], "test");
    now = 60_000;
    loop.setNetworkAvailable(true);
    timer.advanceTo(119_999);
    await flush();
    assert(calls === 1, "Offline manual refresh bypassed Retry-After");
    now = 120_000;
    timer.advanceTo(now);
    await flush();
    assert(
      calls === 2 && callsAt[1] === 120_000,
      "Queued BTC refresh was not serviced once at cooldown expiry",
    );
    now = 299_999;
    timer.advanceTo(now);
    await flush();
    assert(calls === 2, "Ordinary cadence caused an early or duplicate request");
    now = 419_999;
    timer.advanceTo(now);
    await flush();
    assert(calls === 2, "Request repeated before completion-based cadence elapsed");
    now = 420_000;
    timer.advanceTo(now);
    await flush();
    assert(
      calls === 3 && callsAt[2] === 420_000,
      "Completion-based cadence did not schedule the next BTC request",
    );
  } finally {
    loop.destroy();
    setPollTimerForTests(undefined);
  }
  assert(activeSourceCount() === 0, "PollLoop cleanup left GLib sources running");
}
