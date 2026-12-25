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

export function subscriber(
  base: string,
  quote: string,
  interval: number,
  receive: (value: number) => void,
): Subscriber {
  return {
    onUpdateError: () => {
      // No UI is needed.
    },
    onUpdatePriceData: (prices) => {
      const [price] = prices;
      if (price !== undefined) {
        receive(price.value);
      }
    },
    onUpdateStart: () => {
      // No UI is needed.
    },
    options: {
      api: "coinbase",
      attribute: "last",
      base,
      format: "{v}",
      quote,
      update_interval: interval,
    },
  };
}

export function controlledTimer(
  now: () => number,
): PollTimer & { advanceTo: (time: number) => void } {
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
      let steps = 0;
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
        steps += 1;
        if (steps > 30) {
          throw new Error("Fake timer iteration bound exceeded");
        }
        jobs.delete(due[0]);
        due[1].callback();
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

async function assertSubscriberCadence(
  now: (time: number) => void,
  timer: ReturnType<typeof controlledTimer>,
  requests: { at: number; url: string }[],
  btcGel: Subscriber,
  btcUsd: Subscriber,
  ethUsd: Subscriber,
  btcGelValues: number[],
  btcUsdValues: number[],
  ethValues: number[],
): Promise<void> {
  assert(requests.length === 1 && requests[0]?.at === 0, "Initial BTC request missing");
  assert(
    btcGelValues.length === 1 && btcUsdValues.length === 1,
    "BTC response did not reach both quote subscribers",
  );
  now(60_000);
  timer.advanceTo(60_000);
  await flush();
  assert(
    requests[1]?.url === getProvider("coinbase").getUrl(ethUsd.options),
    "ETH request did not run at 60 seconds",
  );
  assert(ethValues.length === 1, "ETH response missed its subscriber");
  now(120_000);
  timer.advanceTo(120_000);
  await flush();
  assert(
    requests[2]?.url === getProvider("coinbase").getUrl(btcGel.options),
    "BTC did not poll at 120 seconds",
  );
  now(180_000);
  timer.advanceTo(180_000);
  await flush();
  assert(
    requests[3]?.url === getProvider("coinbase").getUrl(btcUsd.options),
    "Fast BTC subscriber did not make shared URL due at 180 seconds",
  );
  assert(
    requests.filter(({ url }) => url.includes("currency=ETH")).length === 1,
    "Slow ETH URL polled before its 600-second interval",
  );
  assert(
    btcGelValues.length === 3 && btcUsdValues.length === 3,
    "A BTC response failed to reach both subscribers",
  );
}

async function checkPerSubscriberCadence(reverseBtc: boolean): Promise<void> {
  let now = 0;
  const timer = controlledTimer(() => now);
  setPollTimerForTests(timer);
  const requests: { at: number; url: string }[] = [];
  const btcGelValues: number[] = [];
  const btcUsdValues: number[] = [];
  const ethValues: number[] = [];
  const loop = new PollLoop(
    getProvider("coinbase"),
    (url) => {
      requests.push({ at: now, url });
      const currency = /[?&]currency=(?<currency>[^&]+)/u.exec(url)?.groups?.["currency"];
      const data =
        currency === "ETH"
          ? { currency: "ETH", rates: { USD: "300" } }
          : { currency: "BTC", rates: { GEL: "100", USD: "200" } };
      return Promise.resolve({ data });
    },
    () => now,
  );
  const btcGel = subscriber("BTC", "GEL", 600, (value) => {
    btcGelValues.push(value);
  });
  const btcUsd = subscriber("BTC", "USD", 5, (value) => {
    btcUsdValues.push(value);
  });
  const ethUsd = subscriber("ETH", "USD", 600, (value) => {
    ethValues.push(value);
  });
  const btcSubscribers = reverseBtc ? [btcUsd, btcGel] : [btcGel, btcUsd];
  try {
    loop.setSubscribers([...btcSubscribers, ethUsd], "cadence-test");
    timer.advanceTo(0);
    await flush();
    await assertSubscriberCadence(
      (time) => {
        now = time;
      },
      timer,
      requests,
      btcGel,
      btcUsd,
      ethUsd,
      btcGelValues,
      btcUsdValues,
      ethValues,
    );
  } finally {
    loop.destroy();
    setPollTimerForTests(undefined);
  }
  assert(activeSourceCount() === 0, "Cadence fixture left GLib sources running");
}

async function checkPostReconfiguration(
  getNow: () => number,
  setNow: (time: number) => void,
  timer: ReturnType<typeof controlledTimer>,
  requests: { at: number; finish: (value: unknown) => void; url: string }[],
  loop: PollLoop,
  btc: Subscriber,
  eth: Subscriber,
  btcValues: number[],
  ethValues: number[],
): Promise<void> {
  setNow(189_999);
  timer.advanceTo(getNow());
  assert(requests.length === 2, "Provider minimum was bypassed for the newly added ETH URL");
  setNow(190_000);
  timer.advanceTo(getNow());
  assert(
    requests.length === 3 && requests[2]?.url === getProvider("coinbase").getUrl(eth.options),
    "ETH did not run at the provider minimum after BTC completion",
  );
  requests[2]?.finish({ data: { currency: "ETH", rates: { USD: "300" } } });
  await flush();
  setNow(729_999);
  timer.advanceTo(getNow());
  assert(requests.length === 3, "BTC interval lengthening did not reschedule from completion");
  setNow(730_000);
  timer.advanceTo(getNow());
  assert(
    requests.length === 4 && requests[3]?.url === getProvider("coinbase").getUrl(btc.options),
    "BTC did not resume at 730 seconds",
  );
  loop.requestRefresh(btc);
  timer.advanceTo(getNow());
  assert(requests.length === 4, "Manual queue bypassed provider minimum");
  assert(btcValues.length > 0, "BTC response did not reach its subscriber");
  assert(ethValues.length === 1, "ETH response did not reach its subscriber");
}

async function checkIntervalReconfiguration(): Promise<void> {
  let now = 0;
  const timer = controlledTimer(() => now);
  setPollTimerForTests(timer);
  const requests: { at: number; finish: (value: unknown) => void; url: string }[] = [];
  const loop = new PollLoop(
    getProvider("coinbase"),
    (url) =>
      new Promise((resolve) => {
        requests.push({ at: now, finish: resolve, url });
      }),
    () => now,
  );
  const btcValues: number[] = [];
  const ethValues: number[] = [];
  const btcSlow = subscriber("BTC", "USD", 600, (value) => {
    btcValues.push(value);
  });
  const btcFast = subscriber("BTC", "USD", 120, (value) => {
    btcValues.push(value);
  });
  const eth = subscriber("ETH", "USD", 600, (value) => {
    ethValues.push(value);
  });
  try {
    loop.setSubscribers([btcSlow], "cadence-test");
    timer.advanceTo(0);
    assert(requests.length === 1, "Initial BTC request missing");
    requests[0]?.finish({ data: { currency: "BTC", rates: { USD: "100" } } });
    await flush();
    now = 100_000;
    loop.setSubscribers([btcFast], "cadence-test");
    now = 119_999;
    timer.advanceTo(now);
    assert(requests.length === 1, "Shortened cadence polled before 120 seconds");
    now = 120_000;
    timer.advanceTo(now);
    assert(
      requests.length === 2 && requests[1]?.at === 120_000,
      "Idle timer was not rescheduled to 120 seconds",
    );
    loop.setSubscribers([btcSlow], "cadence-test");
    assert(requests.length === 2, "Interval change cancelled or duplicated the held BTC request");
    requests[1]?.finish({ data: { currency: "BTC", rates: { USD: "101" } } });
    now = 130_000;
    await flush();
    loop.setSubscribers([btcSlow, eth], "cadence-test");
    await checkPostReconfiguration(
      () => now,
      (time) => {
        now = time;
      },
      timer,
      requests,
      loop,
      btcSlow,
      eth,
      btcValues,
      ethValues,
    );
  } finally {
    loop.destroy();
    setPollTimerForTests(undefined);
  }
  assert(activeSourceCount() === 0, "Cadence fixture left GLib sources running");
}

export async function checkPollCadence(): Promise<void> {
  await checkPerSubscriberCadence(false);
  await checkPerSubscriberCadence(true);
  await checkIntervalReconfiguration();
}
