import type { PollLoop } from "../../src/poll-loop.js";
import type { IndicatorOptions } from "../../src/settings.js";
import { assert } from "./assert.js";

export function assertOwnerSnapshots(
  loop: PollLoop,
  btc: IndicatorOptions,
  usd: IndicatorOptions,
): void {
  assert(loop.snapshot(btc)?.cadence === 3_600_000, "BTC/USD snapshot omitted its hourly cadence");
  assert(
    loop.snapshot(usd)?.cadence === 21_600_000,
    "USD/GEL snapshot omitted its six-hour cadence",
  );
  loop.setNetworkAvailable(false);
  assert(loop.snapshot(btc)?.online === false, "Offline state is missing without manual refresh");
  loop.setNetworkAvailable(true);
}

export function assertTwentyMinuteSnapshots(
  loop: PollLoop,
  btc: IndicatorOptions,
  usd: IndicatorOptions,
): void {
  const btcSnapshot = loop.snapshot(btc);
  assert(btcSnapshot?.receiptAge === 20 * 60_000, "BTC/USD age is not 20 minutes");
  assert(btcSnapshot.dueIn === 40 * 60_000, "BTC/USD due time is not 40 minutes away");
  const usdSnapshot = loop.snapshot(usd);
  assert(usdSnapshot?.receiptAge === 19 * 60_000, "USD/GEL age is not 19 minutes");
  assert(
    usdSnapshot.dueIn === 5 * 3_600_000 + 41 * 60_000,
    "USD/GEL due time is not 5 h 41 min away",
  );
}
