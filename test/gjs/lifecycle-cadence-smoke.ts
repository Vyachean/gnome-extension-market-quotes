import { PollLoop } from "../../src/poll-loop.js";
import { controlledTimer } from "../shell/controlled-timer.js";
import { setPollTimerForTests } from "../../src/poll-timers.js";
import { getProvider } from "../../src/providers/index.js";
import { activeSourceCount } from "../../src/timeouts.js";
import { subscriber } from "./poll-cadence-smoke.js";

/*
 * Diagnostic for the owner report that Coinbase USD/GEL (6h) refreshes early
 * while BTC/USD (1h) is configured. Uses the production PollLoop with a
 * controlled clock and transport. The loop instance is reused across
 * disable/enable exactly as the production module-level singleton is.
 */

const HOUR_MS = 3_600_000;
const USD_GEL_MS = 21_600_000;
const BTC_INTERVAL_SECONDS = 3600;
const USD_GEL_INTERVAL_SECONDS = 21_600;
const LOCK_MS = HOUR_MS + 100_000;
const UNLOCK_MS = LOCK_MS + 100_000;
const END_MS = USD_GEL_MS + 60_000;
const STEP_MS = 1000;

interface RequestRecord {
  at: number;
  currency: string;
}

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

/** Drain queued microtasks; the poll loop continues through promise callbacks. */
function settle(): Promise<void> {
  let chain = Promise.resolve();
  for (let index = 0; index < 20; index += 1) {
    chain = chain.then(() => {
      // Each link yields one microtask turn.
    });
  }
  return chain;
}

function currencyOf(url: string): string {
  return /[?&]currency=(?<currency>[^&]+)/u.exec(url)?.groups?.["currency"] ?? "";
}

function responseFor(currency: string): { data: unknown } {
  if (currency === "USD") {
    return { data: { currency: "USD", rates: { GEL: "2.7" } } };
  }
  return { data: { currency: "BTC", rates: { GEL: "100000", USD: "60000" } } };
}

/** Advance the virtual clock in fixed steps so each request carries its real virtual date. */
async function runUntil(
  timer: ReturnType<typeof controlledTimer>,
  setNow: (time: number) => void,
  from: number,
  to: number,
): Promise<void> {
  let chain = Promise.resolve();
  for (let time = from; time <= to; time += STEP_MS) {
    chain = chain.then(async () => {
      setNow(time);
      timer.advanceTo(time);
      await settle();
    });
  }
  await chain;
}

type Scenario = "control-unchanged-settings" | "disable-enable";

async function runScenario(scenario: Scenario): Promise<RequestRecord[]> {
  let now = 0;
  const timer = controlledTimer(() => now);
  setPollTimerForTests(timer);
  const requests: RequestRecord[] = [];
  const loop = new PollLoop(
    getProvider("coinbase"),
    (url) => {
      requests.push({ at: now, currency: currencyOf(url) });
      return Promise.resolve(responseFor(currencyOf(url)));
    },
    () => now,
  );
  const btcUsd = subscriber("BTC", "USD", BTC_INTERVAL_SECONDS, () => {
    // Values are not part of the cadence diagnostic.
  });
  const usdGel = subscriber("USD", "GEL", USD_GEL_INTERVAL_SECONDS, () => {
    // Values are not part of the cadence diagnostic.
  });
  const settings = [btcUsd, usdGel];
  try {
    loop.setSubscribers(settings, "cadence-diagnostic");
    await runUntil(
      timer,
      (time) => {
        now = time;
      },
      0,
      LOCK_MS,
    );
    if (scenario === "disable-enable") {
      // Mirrors extension disable: ApiService.destroy() -> PollLoop.destroy().
      loop.destroy();
    }
    await runUntil(
      timer,
      (time) => {
        now = time;
      },
      LOCK_MS + STEP_MS,
      UNLOCK_MS - STEP_MS,
    );
    now = UNLOCK_MS;
    // Mirrors extension enable with unchanged settings: IndicatorCollection -> setSubscribers.
    loop.setSubscribers(settings, "cadence-diagnostic");
    await runUntil(
      timer,
      (time) => {
        now = time;
      },
      UNLOCK_MS,
      END_MS,
    );
  } finally {
    loop.destroy();
    setPollTimerForTests(undefined);
  }
  assert(activeSourceCount() === 0, "Lifecycle diagnostic left GLib sources running");
  return requests;
}

function usdInWindow(requests: RequestRecord[], from: number, to: number): number[] {
  return requests
    .filter(({ at, currency }) => currency === "USD" && at >= from && at < to)
    .map(({ at }) => at);
}

export async function checkLifecycleCadence(): Promise<void> {
  const control = await runScenario("control-unchanged-settings");
  const controlEarly = usdInWindow(control, 0, USD_GEL_MS);
  assert(
    controlEarly.length === 1,
    `Unchanged settings produced ${controlEarly.length} early USD/GEL requests`,
  );

  const restart = await runScenario("disable-enable");
  const restartEarly = usdInWindow(restart, UNLOCK_MS, USD_GEL_MS);
  assert(
    restartEarly.length > 0,
    "Disable/enable did not issue an early USD/GEL request before its 6h deadline",
  );
  assert(
    usdInWindow(restart, LOCK_MS, UNLOCK_MS).length === 0,
    "Disabled extension requested USD/GEL during the lock window",
  );
  print(
    `GJS_LIFECYCLE_CADENCE_DIAGNOSTIC_OK ${JSON.stringify({
      controlUsdBeforeDeadline: controlEarly,
      disableEnableRequests: restart.map(({ at, currency }) => ({ at, currency })),
      disableEnableUsdBeforeDeadline: restartEarly,
      lockMs: LOCK_MS,
      unlockMs: UNLOCK_MS,
      usdGelDeadlineMs: USD_GEL_MS,
    })}`,
  );
}

await checkLifecycleCadence();
