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
