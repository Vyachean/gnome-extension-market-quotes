import { PollLoop } from "../../src/poll-loop.js";
import { setPollTimerForTests } from "../../src/poll-timers.js";
import { getProvider } from "../../src/providers/index.js";
import { activeSourceCount } from "../../src/timeouts.js";
import { controlledTimer, subscriber } from "./poll-cadence-smoke.js";

/** Bounded virtual clock: the 6 h USD/GEL due is reached without a real wait. */
const HOUR_MS = 3_600_000;
const USD_GEL_FIRST_REQUEST_MS = 60_000;
const USD_GEL_DUE_MS = USD_GEL_FIRST_REQUEST_MS + 21_600_000;

interface Request {
  readonly at: number;
  readonly base: string;
}

interface Fixture {
  now: number;
  readonly timer: ReturnType<typeof controlledTimer>;
  readonly requests: Request[];
  readonly btcReceipts: number[];
  readonly usdReceipts: number[];
}

type Step = () => Promise<void>;

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

async function settle(): Promise<void> {
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
}

function sequence(fixture: Fixture): string {
  return fixture.requests.map((request) => `${request.base}@${request.at}`).join(",");
}

/** Advances the virtual clock; `settle` lets the awaited request complete and reschedule. */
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

function hourlySteps(fixture: Fixture): Step[] {
  const steps: Step[] = [];
  for (let hour = 1; hour <= 6; hour += 1) {
    const time = hour * HOUR_MS;
    steps.push(at(fixture, time - 1), noEarlyUsd(fixture, time), at(fixture, time));
  }
  return steps;
}

function createFixture(): Fixture {
  const fixture: Fixture = {
    btcReceipts: [],
    now: 0,
    requests: [],
    timer: controlledTimer(() => fixture.now),
    usdReceipts: [],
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

/**
 * Owner configuration: BTC/USD at 3600 s and USD/GEL at 21600 s on separate base URLs. Each URL
 * is due from its own completion. The 1 h timer cap must not fetch USD/GEL early, and it must
 * resume exactly at its due after the initial provider-minimum spacing.
 */
export async function checkOwnerSlowUrls(): Promise<void> {
  const fixture = createFixture();
  setPollTimerForTests(fixture.timer);
  const loop = new PollLoop(
    getProvider("coinbase"),
    (url) => {
      const base = /[?&]currency=(?<base>[^&]+)/u.exec(url)?.groups?.["base"] ?? "";
      fixture.requests.push({ at: fixture.now, base });
      const data =
        base === "USD"
          ? { currency: "USD", rates: { GEL: "2.7" } }
          : { currency: "BTC", rates: { USD: "100000" } };
      return Promise.resolve({ data });
    },
    () => fixture.now,
  );
  const btcUsd = subscriber("BTC", "USD", 3600, () => {
    fixture.btcReceipts.push(fixture.now);
  });
  const usdGel = subscriber("USD", "GEL", 21_600, () => {
    fixture.usdReceipts.push(fixture.now);
  });
  try {
    loop.setSubscribers([btcUsd, usdGel], "cadence-test");
    await runSteps([
      at(fixture, 0),
      expectSequence(fixture, "BTC@0", "Initial per-URL requests"),
      at(fixture, USD_GEL_FIRST_REQUEST_MS - 1),
      check(() => (fixture.requests.length === 1 ? undefined : "Provider minimum was bypassed")),
      at(fixture, USD_GEL_FIRST_REQUEST_MS),
      expectSequence(fixture, "BTC@0,USD@60000", "USD/GEL first request"),
      ...hourlySteps(fixture),
      at(fixture, USD_GEL_DUE_MS - 1),
      expectSequence(
        fixture,
        "BTC@0,USD@60000,BTC@3600000,BTC@7200000,BTC@10800000,BTC@14400000,BTC@18000000,BTC@21600000",
        "Pre-due sequence",
      ),
      at(fixture, USD_GEL_DUE_MS),
      expectSequence(
        fixture,
        "BTC@0,USD@60000,BTC@3600000,BTC@7200000,BTC@10800000,BTC@14400000,BTC@18000000,BTC@21600000,USD@21660000",
        "USD/GEL did not resume at its due",
      ),
      check(() =>
        fixture.btcReceipts.length === 7 && fixture.btcReceipts.at(-1) === 21_600_000
          ? undefined
          : `BTC receipts were ${fixture.btcReceipts.join(",")}`,
      ),
      check(() =>
        fixture.usdReceipts.join(",") === "60000,21660000"
          ? undefined
          : `USD/GEL receipts were ${fixture.usdReceipts.join(",")}`,
      ),
    ]);
  } finally {
    loop.destroy();
    setPollTimerForTests(undefined);
  }
  assert(activeSourceCount() === 0, "Owner slow-URL fixture left GLib sources running");
}
