import type Gio from "gi://Gio";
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

function assertNoSources(): void {
  assert(activeSourceCount() === 0, "Extension left GLib sources running");
}

function noUiUpdate(): void {
  // No UI is needed in this fixture.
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

function controlledTimer(
  now: () => number,
): PollTimer & { readonly advanceTo: (time: number) => void } {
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
        let due: [number, { at: number; callback: () => void }] | undefined;
        for (const entry of jobs.entries()) {
          if (entry[1].at <= time && (due === undefined || entry[1].at < due[1].at)) {
            due = entry;
          }
        }
        if (due === undefined) {
          return;
        }
        const [id, job] = due;
        jobs.delete(id);
        job.callback();
      }
    },
    remove: (id) => {
      jobs.delete(id);
    },
  };
}

async function flushPromises(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
}

interface ActualPollScenario {
  readonly btc: Subscriber;
  readonly btcDuplicate: Subscriber;
  readonly eth: Subscriber;
  readonly loop: PollLoop;
  readonly pending: ((value: unknown) => void)[];
  readonly requests: { base: string; at: number }[];
  readonly setNow: (time: number) => void;
  readonly timer: ReturnType<typeof controlledTimer>;
  readonly usdCancellable: () => Gio.Cancellable | null | undefined;
  readonly usdValues: number[];
}

async function checkManualFairnessAndReconfiguration(scenario: ActualPollScenario): Promise<void> {
  const { btc, eth, loop, pending, requests, timer, usdCancellable, usdValues } = scenario;
  scenario.setNow(70_000);
  pending.shift()?.({ data: { currency: "ETH", rates: { USD: "200" } } });
  await flushPromises();
  scenario.setNow(130_000);
  timer.advanceTo(130_000);
  assert(
    requests.map((request) => `${request.base}@${request.at}`).join(",") ===
      "BTC@0,ETH@70000,BTC@130000",
    "Manual refresh skipped the ordinary poll slot",
  );
  pending.shift()?.({ data: { currency: "BTC", rates: { USD: "101" } } });
  await flushPromises();
  scenario.setNow(190_000);
  timer.advanceTo(190_000);
  assert(
    requests.map((request) => `${request.base}@${request.at}`).join(",") ===
      "BTC@0,ETH@70000,BTC@130000,USD@190000",
    "Coalesced manual refresh was not serviced fairly",
  );
  loop.setSubscribers([btc, eth], "test");
  assert(
    usdCancellable()?.is_cancelled() === true,
    "Reconfiguration did not cancel the active request",
  );
  scenario.setNow(200_000);
  pending.shift()?.({ data: { currency: "USD", rates: { EUR: "0.9" } } });
  await flushPromises();
  assert(usdValues.length === 0, "Late response after reconfiguration updated a quote");
  scenario.setNow(249_999);
  timer.advanceTo(249_999);
  assert(requests.length === 4, "Reconfiguration bypassed the request interval");
  scenario.setNow(250_000);
  timer.advanceTo(250_000);
  assert(
    requests.map((request) => `${request.base}@${request.at}`).join(",") ===
      "BTC@0,ETH@70000,BTC@130000,USD@190000,ETH@250000",
    "Reconfiguration did not resume with remaining targets",
  );
}

function startAndCheckDedup(
  loop: PollLoop,
  timer: ReturnType<typeof controlledTimer>,
  now: number,
  requests: readonly { base: string; at: number }[],
  subscribers: readonly Subscriber[],
): void {
  loop.setSubscribers(subscribers, "test");
  timer.advanceTo(now);
  assert(
    requests.map((request) => request.base).join(",") === "BTC",
    "Initial poll did not deduplicate the shared URL",
  );
}

function makeSubscribers(usdValues: number[]): {
  btc: Subscriber;
  btcDuplicate: Subscriber;
  eth: Subscriber;
  usd: Subscriber;
} {
  const btc = fixtureSubscriber("USD", noUiUpdate, noUiUpdate);
  const btcDuplicate = fixtureSubscriber("USD", noUiUpdate, noUiUpdate);
  const eth = Object.assign(fixtureSubscriber("USD", noUiUpdate, noUiUpdate), {
    options: { api: "coinbase", attribute: "last", base: "ETH", format: "{v}", quote: "USD" },
  }) as Subscriber;
  const usd = Object.assign(
    fixtureSubscriber(
      "EUR",
      (price) => {
        usdValues.push(price);
      },
      noUiUpdate,
    ),
    {
      options: { api: "coinbase", attribute: "last", base: "USD", format: "{v}", quote: "EUR" },
    },
  ) as Subscriber;
  return { btc, btcDuplicate, eth, usd };
}

async function checkActualSchedulingScenario(): Promise<void> {
  let now = 0;
  const timer = controlledTimer(() => now);
  setPollTimerForTests(timer);
  const requests: { base: string; at: number }[] = [];
  const pending: ((value: unknown) => void)[] = [];
  const usdValues: number[] = [];
  let usdCancellable: Gio.Cancellable | null | undefined;
  const loop = new PollLoop(
    getProvider("coinbase"),
    (url, { cancellable }) => {
      const base = /[?&]currency=(?<base>[^&]+)/u.exec(url)?.groups?.["base"] ?? "";
      requests.push({ at: now, base });
      if (base === "USD") {
        usdCancellable = cancellable;
      }
      return new Promise<unknown>((resolve) => {
        pending.push(resolve);
      });
    },
    () => now,
  );
  const { btc, btcDuplicate, eth, usd } = makeSubscribers(usdValues);
  try {
    startAndCheckDedup(loop, timer, now, requests, [btc, btcDuplicate, eth, usd]);
    now = 10_000;
    pending.shift()?.({ data: { currency: "BTC", rates: { USD: "100" } } });
    await flushPromises();
    loop.requestRefresh(btc);
    loop.requestRefresh(btcDuplicate);
    now = 69_999;
    timer.advanceTo(now);
    assert(requests.length === 1, "Slow completion did not preserve the post-response interval");
    now = 70_000;
    timer.advanceTo(now);
    assert(
      requests.map((request) => `${request.base}@${request.at}`).join(",") === "BTC@0,ETH@70000",
      "Actual request cadence did not follow completed-response budget",
    );
    await checkManualFairnessAndReconfiguration({
      btc,
      btcDuplicate,
      eth,
      loop,
      pending,
      requests,
      setNow: (time) => {
        now = time;
      },
      timer,
      usdCancellable: () => usdCancellable,
      usdValues,
    });
  } finally {
    loop.destroy();
    setPollTimerForTests(undefined);
  }
  assertNoSources();
}

export async function checkActualScheduling(): Promise<void> {
  await checkActualSchedulingScenario();
  let now = 0;
  const timer = controlledTimer(() => now);
  setPollTimerForTests(timer);
  const requests: number[] = [];
  const callbacks: string[] = [];
  const loop = new PollLoop(
    getProvider("coinbase"),
    () => {
      requests.push(now);
      return Promise.resolve({ data: { currency: "BTC", rates: { USD: "42.5" } } });
    },
    () => now,
  );
  try {
    loop.beginGeneration();
    loop.setSubscribers(
      [
        fixtureSubscriber(
          "USD",
          () => {
            callbacks.push("price");
          },
          () => {
            callbacks.push("error");
          },
        ),
      ],
      "generation-window",
    );
    timer.advanceTo(999);
    assert(requests.length === 0, "Generation host window did not gate first request");
    now = 1000;
    timer.advanceTo(now);
    await flushPromises();
    assert(requests[0] === 1000, "Fresh provider/new pair missed the host window");
  } finally {
    loop.destroy();
    setPollTimerForTests(undefined);
  }
  assertNoSources();
}
