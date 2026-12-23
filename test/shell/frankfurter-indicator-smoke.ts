import St from "gi://St";
import { assert } from "./assert.js";
import type { MarketIndicator } from "../../src/market-indicator.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import type { Target } from "../../src/poll-types.js";
import { provider } from "../../src/providers/provider-frankfurter.js";
import { QuoteHistory } from "../../src/quote-history.js";

function row(date: string, rate: number): unknown {
  return [{ base: "USD", date, quote: "GEL", rate }];
}
export function frankfurterStatus(menuBox: St.Widget): St.Label | undefined {
  const status = menuBox
    .get_children()
    .find(
      (item) => item instanceof PopupMenu.PopupMenuItem && item.label.text.includes("Frankfurter"),
    );
  return status instanceof PopupMenu.PopupMenuItem ? status.label : undefined;
}

function targetFor(
  indicator: Pick<MarketIndicator, "onUpdatePriceData" | "onUpdateError" | "options">,
): Target {
  return {
    interval: provider.interval,
    key: "shell-smoke-frankfurter-usd-gel",
    subscribers: [
      {
        onUpdateError: (error) => {
          indicator.onUpdateError(error);
        },
        onUpdatePriceData: (prices) => {
          indicator.onUpdatePriceData(prices);
        },
        onUpdateStart: () => {
          // QuoteHistory requires this lifecycle callback for its subscriber contract.
        },
        options: indicator.options,
      },
    ],
    ticker: { base: "USD", quote: "GEL" },
    url: provider.getUrl({ base: "USD", quote: "GEL" }),
  };
}

function assertPopupWidth(widths: readonly [number, number], current: number): void {
  assert(
    Math.abs(widths[0] - widths[1]) <= 1 && Math.abs(widths[0] - current) <= 1,
    "Calculator popup width changed after a quote update",
  );
}

export async function checkFrankfurterIndicator(
  indicator: Pick<MarketIndicator, "onUpdatePriceData" | "onUpdateError" | "options">,
  findStatusLabel: () => St.Label | undefined,
  base: St.Entry,
  quote: St.Entry,
  widths: readonly [number, number],
  getMenuWidth: () => number,
  wait: (milliseconds: number) => Promise<void>,
): Promise<void> {
  const utcToday = new Date();
  const day = (offset: number): string => {
    const value = new Date(
      Date.UTC(utcToday.getUTCFullYear(), utcToday.getUTCMonth(), utcToday.getUTCDate() + offset),
    );
    return value.toISOString().slice(0, 10);
  };
  const history = new QuoteHistory();
  const target = targetFor(indicator);
  const received = (offset: number): Date => new Date(`${day(offset)}T12:00:00Z`);
  const firstDay = day(-3);
  const secondDay = day(-2);
  assert(
    history.receive(provider, target, row(firstDay, 2.5), received(-2)),
    "Initial Frankfurter observation rejected",
  );
  await wait(100);
  assertPopupWidth(widths, getMenuWidth());
  const statusLabel = findStatusLabel();
  assert(statusLabel instanceof St.Label, "Frankfurter popup status unavailable");
  const popupText = (): string => statusLabel.text;
  assert(
    popupText().includes(`Reference rate date: ${firstDay}`),
    "Reference date was not shown as YYYY-MM-DD",
  );
  assert(popupText().includes("Last received quote:"), "Receipt time was not shown separately");
  assert(
    history.receive(provider, target, row(secondDay, 2.4), received(-1)),
    "Second source day rejected",
  );
  await wait(100);
  assert(statusLabel.text.includes("▼"), "Direction did not compare distinct source dates");
  assert(
    history.receive(provider, target, row(secondDay, 2.6), received(0)),
    "Same-day revised observation rejected",
  );
  await wait(100);
  assert(
    popupText().includes(`Reference rate date: ${secondDay}`),
    "Same-date revision changed source date",
  );
  assert(statusLabel.text.includes("▲"), "Revised quote did not compare against prior source day");
  base.text = "2";
  assert(quote.text.startsWith("5.2"), "Calculator did not use the revised reference rate");
  const receiptMatch = /Last received quote: (?<receipt>[^\n]+)/u.exec(popupText());
  const lastReceipt = receiptMatch?.groups?.["receipt"];
  assert(lastReceipt !== undefined && lastReceipt.length > 0, "Last receipt timestamp unavailable");
  assert(!lastReceipt.includes(secondDay), "Receipt timestamp was replaced by source date");
  const retainedRate = quote.text;
  history.receive(provider, target, row(day(1), 99), received(0));
  await wait(100);
  assert(quote.text === retainedRate, "Failure replaced calculator rate");
  assert(
    popupText().includes(`Reference rate date: ${secondDay}`),
    "Failure discarded last good source date",
  );
  assert(popupText().includes("future source date"), "Failure warning was not shown");
}
