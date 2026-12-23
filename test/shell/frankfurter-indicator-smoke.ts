import type St from "gi://St";
import { assert } from "./assert.js";
import type { MarketIndicator } from "../../src/market-indicator.js";

export async function checkFrankfurterIndicator(
  indicator: Pick<MarketIndicator, "onUpdatePriceData" | "onUpdateError">,
  statusLabel: St.Label,
  base: St.Entry,
  quote: St.Entry,
  wait: (milliseconds: number) => Promise<void>,
): Promise<void> {
  const popupText = (): string => statusLabel.text;
  const firstReceipt = new Date("2026-12-23T12:00:00Z");
  indicator.onUpdatePriceData([
    { date: firstReceipt, observedAt: new Date("2026-12-21T00:00:00Z"), value: 2.5 },
    {
      date: new Date("2026-12-22T12:00:00Z"),
      observedAt: new Date("2026-12-20T00:00:00Z"),
      value: 2.4,
    },
  ]);
  await wait(100);
  assert(
    popupText().includes("Reference rate date: 2026-12-21"),
    "Reference date was not shown as YYYY-MM-DD",
  );
  assert(popupText().includes("Last received quote:"), "Receipt time was not shown separately");
  indicator.onUpdatePriceData([
    {
      date: new Date("2026-12-23T12:05:00Z"),
      observedAt: new Date("2026-12-21T00:00:00Z"),
      value: 2.6,
    },
    { date: firstReceipt, observedAt: new Date("2026-12-21T00:00:00Z"), value: 2.5 },
  ]);
  await wait(100);
  assert(
    popupText().includes("Reference rate date: 2026-12-21"),
    "Same-date revision changed source date",
  );
  base.text = "2";
  assert(quote.text.startsWith("5.2"), "Calculator did not use the revised reference rate");
  indicator.onUpdateError(new Error("offline fixture"));
  await wait(100);
  assert(
    popupText().includes("Reference rate date: 2026-12-21"),
    "Failure discarded last good source date",
  );
  assert(popupText().includes("offline fixture"), "Failure warning was not shown");
}
