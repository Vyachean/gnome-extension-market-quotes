import { PollLoop } from "../../src/poll-loop.js";
import { setPollTimerForTests } from "../../src/poll-timers.js";
import type { PriceData, Subscriber } from "../../src/poll-types.js";
import { getProvider } from "../../src/providers/index.js";
import { parseIndicator, type IndicatorOptions } from "../../src/settings.js";
import { activeSourceCount } from "../../src/timeouts.js";
import { controlledTimer } from "./controlled-timer.js";
import { editedRow } from "./owner-rows.js";
import { installVirtualWallClock } from "./virtual-wall-clock.js";
import { assertOwnerSnapshots, assertTwentyMinuteSnapshots } from "./owner-schedule-snapshot.js";

const HOUR_MS = 3_600_000;
const USD_GEL_FIRST_REQUEST_MS = 60_000;
const USD_GEL_DUE_MS = 21_660_000;
const WALL_ORIGIN_MS = Date.UTC(2026, 11, 25, 17, 30, 0);
const SEQUENCE_TO_2H = "BTC@0,USD@60000,BTC@3600000,BTC@7200000";
const PRE_DUE_SEQUENCE =
  "BTC@0,USD@60000,BTC@3600000,BTC@7200000,BTC@10800000,BTC@14400000,BTC@18000000,BTC@21600000";
const FINAL_SEQUENCE = `${PRE_DUE_SEQUENCE},USD@21660000`;
const USD_DELIVERIES = `60000@60000,60000@${2 * HOUR_MS},${USD_GEL_DUE_MS}@${USD_GEL_DUE_MS}`;
const BTC_DELIVERIES = [
  `0@0`,
  `${HOUR_MS}@${HOUR_MS}`,
  `${2 * HOUR_MS}@${2 * HOUR_MS}`,
  // The formatting edit replays the stored 2 h receipt to the new subscriber; no request is made.
  `${2 * HOUR_MS}@${2 * HOUR_MS}`,
  `${3 * HOUR_MS}@${3 * HOUR_MS}`,
  `${4 * HOUR_MS}@${4 * HOUR_MS}`,
  `${5 * HOUR_MS}@${5 * HOUR_MS}`,
  `${6 * HOUR_MS}@${6 * HOUR_MS}`,
].join(",");

interface Request {
  readonly at: number;
  readonly base: string;
}

/**
 * One PriceData callback as observed by a subscriber. `date` is the production receipt Date and
 * `deliveredAt` is the virtual time of the callback; a `date` older than `deliveredAt` is a replay of
 * the stored receipt on reconfiguration, not a new request.
 */
interface Delivery {
  readonly date: number;
  readonly deliveredAt: number;
  readonly observedAt: number | undefined;
  readonly value: number;
}

interface Fixture {
  now: number;
  readonly timer: ReturnType<typeof controlledTimer>;
  readonly requests: Request[];
  readonly btcDeliveries: Delivery[];
  readonly usdDeliveries: Delivery[];
  readonly errors: string[];
}

type Step = () => Promise<void>;

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}

async function settle(): Promise<void> {
  for (let tick = 0; tick < 5; tick += 1) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- drain queued microtasks deterministically
    await Promise.resolve();
  }
}

function sequence(fixture: Fixture): string {
  return fixture.requests.map((request) => `${request.base}@${request.at}`).join(",");
}

function at(fixture: Fixture, time: number): Step {
  return async () => {
    fixture.now = time;
    fixture.timer.advanceTo(time);
    await settle();
  };
}

function check(message: () => string | undefined): Step {
  return () => {
    const failure = message();
    assert(failure === undefined, failure ?? "");
    return Promise.resolve();
  };
}

function checkSnapshots(loop: PollLoop, btc: IndicatorOptions, usd: IndicatorOptions): Step {
  return () => {
    assertTwentyMinuteSnapshots(loop, btc, usd);
    return Promise.resolve();
  };
}

function assertFixtureClean(fixture: Fixture): void {
  assert(
    fixture.errors.length === 0,
    `Owner scheduler reported errors: ${fixture.errors.join("; ")}`,
  );
  assert(activeSourceCount() === 0, "Owner slow-URL fixture left GLib sources running");
}

function expectSequence(fixture: Fixture, expected: string, message: string): Step {
  return check(() =>
    sequence(fixture) === expected ? undefined : `${message}: got ${sequence(fixture)}`,
  );
}

function noEarlyUsd(fixture: Fixture, time: number): Step {
  return check(() =>
    fixture.requests.some((request) => request.base === "USD" && request.at > 60_000)
      ? `USD/GEL was fetched early before ${time} ms`
      : undefined,
  );
}

function describeDeliveries(deliveries: readonly Delivery[]): string {
  return deliveries
    .map((delivery) => `${delivery.date - WALL_ORIGIN_MS}@${delivery.deliveredAt}`)
    .join(",");
}

function hourlySteps(fixture: Fixture, formattingEdit: Step): Step[] {
  const steps: Step[] = [];
  for (let hour = 1; hour <= 6; hour += 1) {
    const time = hour * HOUR_MS;
    steps.push(at(fixture, time - 1), noEarlyUsd(fixture, time), at(fixture, time));
    if (hour === 2) {
      steps.push(
        formattingEdit,
        expectSequence(fixture, SEQUENCE_TO_2H, "Formatting edit changed the BTC/USD schedule"),
      );
    }
  }
  return steps;
}

function createFixture(): Fixture {
  const fixture: Fixture = {
    btcDeliveries: [],
    errors: [],
    now: 0,
    requests: [],
    timer: controlledTimer(() => fixture.now),
    usdDeliveries: [],
  };
  return fixture;
}

async function runSteps(steps: readonly Step[]): Promise<void> {
  const [step, ...rest] = steps;
  if (step === undefined) {
    return;
  }
  await step();
  await runSteps(rest);
}

function subscriberFor(
  options: IndicatorOptions,
  deliveries: Delivery[],
  errors: string[],
  now: () => number,
): Subscriber {
  return {
    onUpdateError: (error) => {
      errors.push(error.message);
    },
    onUpdatePriceData: (prices: PriceData[]) => {
      const [price] = prices;
      if (price !== undefined) {
        deliveries.push({
          date: price.date.getTime(),
          deliveredAt: now(),
          observedAt: price.observedAt?.getTime(),
          value: price.value,
        });
      }
    },
    onUpdateStart: () => {
      // No UI is needed.
    },
    options,
  };
}

function parseOwnerRows(rawRows: readonly [string, string]): {
  btc: IndicatorOptions;
  usd: IndicatorOptions;
} {
  const [btcRaw, usdRaw] = rawRows;
  const btc = parseIndicator(btcRaw);
  const usd = parseIndicator(usdRaw);
  assert(
    btc.api === "coinbase" &&
      usd.api === "coinbase" &&
      btc.base === "BTC" &&
      btc.quote === "USD" &&
      btc.update_interval === 3600 &&
      usd.base === "USD" &&
      usd.quote === "GEL" &&
      usd.update_interval === 21_600,
    "Rows are not the owner BTC/USD 1 h and USD/GEL 6 h configuration",
  );
  return { btc, usd };
}

function deliveryChecks(fixture: Fixture): Step[] {
  return [
    check(() =>
      describeDeliveries(fixture.usdDeliveries) === USD_DELIVERIES
        ? undefined
        : `USD/GEL deliveries were ${describeDeliveries(fixture.usdDeliveries)}`,
    ),
    check(() =>
      fixture.usdDeliveries.every((delivery) => delivery.observedAt === undefined)
        ? undefined
        : "Coinbase PriceData carried a reference-rate date",
    ),
    check(() =>
      describeDeliveries(fixture.btcDeliveries) === BTC_DELIVERIES
        ? undefined
        : `BTC deliveries were ${describeDeliveries(fixture.btcDeliveries)}`,
    ),
  ];
}

export async function checkOwnerSlowUrls(rawRows: readonly [string, string]): Promise<string> {
  const { btc, usd } = parseOwnerRows(rawRows);
  const [btcRaw] = rawRows;
  const fixture = createFixture();
  const restoreClock = installVirtualWallClock(() => WALL_ORIGIN_MS + fixture.now);
  setPollTimerForTests(fixture.timer);
  const rates = new Map([
    [btc.base, { quote: btc.quote, rate: "100000" }],
    [usd.base, { quote: usd.quote, rate: "2.7" }],
  ]);
  const loop = new PollLoop(
    getProvider(btc.api),
    (url) => {
      const base = /[?&]currency=(?<base>[^&]+)/u.exec(url)?.groups?.["base"] ?? "";
      fixture.requests.push({ at: fixture.now, base });
      const served = rates.get(base);
      const data =
        served === undefined ? {} : { currency: base, rates: { [served.quote]: served.rate } };
      return Promise.resolve({ data });
    },
    () => fixture.now,
  );
  const clock = (): number => fixture.now;
  const btcSubscriber = subscriberFor(btc, fixture.btcDeliveries, fixture.errors, clock);
  const usdSubscriber = subscriberFor(usd, fixture.usdDeliveries, fixture.errors, clock);
  const formatted = parseIndicator(
    editedRow(btcRaw, (options) => {
      options.format = "{v} {b}/{q}";
    }),
  );
  const formattedSubscriber = subscriberFor(
    formatted,
    fixture.btcDeliveries,
    fixture.errors,
    clock,
  );
  const formattingEdit: Step = async () => {
    loop.setSubscribers([formattedSubscriber, usdSubscriber], "cadence-test");
    await settle();
  };
  try {
    loop.setSubscribers([btcSubscriber, usdSubscriber], "cadence-test");
    assertOwnerSnapshots(loop, btc, usd);
    await runSteps([
      at(fixture, 0),
      expectSequence(fixture, "BTC@0", "Initial per-URL requests"),
      at(fixture, USD_GEL_FIRST_REQUEST_MS - 1),
      check(() => (fixture.requests.length === 1 ? undefined : "Provider minimum was bypassed")),
      at(fixture, USD_GEL_FIRST_REQUEST_MS),
      expectSequence(fixture, "BTC@0,USD@60000", "USD/GEL first request"),
      at(fixture, 20 * 60_000),
      checkSnapshots(loop, btc, usd),
      ...hourlySteps(fixture, formattingEdit),
      at(fixture, USD_GEL_DUE_MS - 1),
      expectSequence(fixture, PRE_DUE_SEQUENCE, "Pre-due sequence"),
      at(fixture, USD_GEL_DUE_MS),
      expectSequence(fixture, FINAL_SEQUENCE, "USD/GEL did not resume at its due"),
      ...deliveryChecks(fixture),
    ]);
  } finally {
    loop.destroy();
    setPollTimerForTests(undefined);
    restoreClock();
  }
  assertFixtureClean(fixture);
  return sequence(fixture);
}
