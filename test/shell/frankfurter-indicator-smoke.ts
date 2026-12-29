import St from "gi://St";
import { assert } from "./assert.js";
import type { MarketIndicator } from "../../src/market-indicator.js";
import * as PopupMenu from "resource:///org/gnome/shell/ui/popupMenu.js";
import type { Target } from "../../src/poll-types.js";
import { provider } from "../../src/providers/provider-frankfurter.js";
import { QuoteHistory } from "../../src/quote-history.js";
import { installVirtualWallClock } from "./virtual-wall-clock.js";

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
export function calculatorEntries(menu: unknown): [St.Entry, St.Entry] {
  if (!(menu instanceof PopupMenu.PopupMenu)) {
    throw new TypeError("Calculator menu unavailable");
  }
  const entries = menu.box
    .get_children()
    .flatMap((item) =>
      item instanceof PopupMenu.PopupBaseMenuItem
        ? item.get_children().filter((child) => child instanceof St.Entry)
        : [],
    );
  assert(entries.length === 2, "Calculator does not expose two native entries");
  const [base, quote] = entries;
  assert(base instanceof St.Entry && quote instanceof St.Entry, "Calculator entries unavailable");
  return [base, quote];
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

function assertPopupWidth(widths: readonly number[], current: number): void {
  const [baseline] = widths;
  assert(baseline !== undefined, "Calculator popup width baseline unavailable");
  assert(
    widths.every((width) => Math.abs(baseline - width) <= 1) && Math.abs(baseline - current) <= 1,
    "Calculator popup width changed after a quote update",
  );
}

export function panelStatus(button: unknown): St.Label | undefined {
  if (!(button instanceof St.Widget)) {
    return undefined;
  }
  const layout = button.get_first_child();
  if (!(layout instanceof St.BoxLayout)) {
    return undefined;
  }
  return layout
    .get_children()
    .find(
      (child): child is St.Label =>
        child instanceof St.Label && child.get_style_class_name().includes("market-quotes-status"),
    );
}

function assertFutureObservationRejected(
  history: QuoteHistory,
  target: Target,
  data: unknown,
  receivedAt: Date,
): void {
  const accepted = history.receive(provider, target, data, receivedAt);
  assert(!accepted, "Future source date was accepted");
}

function receiptAge(minutes: number, hours: number, remainder: number): string {
  if (minutes < 1) {
    return "<1 min";
  }
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hourText = `${hours} h`;
  if (remainder === 0) {
    return hourText;
  }
  return `${hourText} ${remainder} min`;
}

function assertReceipt(text: string, details: string, receipt: Date): void {
  const minutes = Math.floor((Date.now() - receipt.getTime()) / 60_000);
  const age = receiptAge(minutes, Math.floor(minutes / 60), minutes % 60);
  assert(text.includes(`Updated ${age} ago`), `Elapsed receipt age was not shown: ${text}`);
  assert(
    details.includes(`Receipt time: ${receipt.toLocaleString()}`),
    "Exact receipt time was not shown in mapped details",
  );
}

function assertDirection(label: St.Label, marker: string, message: string): void {
  assert(label.visible, "Frankfurter panel direction status is hidden");
  assert(label.text.includes(marker), message);
}

function popupDetailsText(details: PopupMenu.PopupSubMenuMenuItem): string {
  return details.menu.box
    .get_children()
    .filter((item): item is PopupMenu.PopupMenuItem => item instanceof PopupMenu.PopupMenuItem)
    .map((item) => item.label.text)
    .join("\n");
}

async function openPopupDetails(
  details: PopupMenu.PopupSubMenuMenuItem,
  wait: (milliseconds: number) => Promise<void>,
): Promise<string> {
  details.menu.open();
  await wait(100);
  assert(details.menu.isOpen && details.menu.actor.mapped, "Frankfurter details did not map");
  return popupDetailsText(details);
}

function utcDay(offset: number, origin: Date): string {
  return new Date(
    Date.UTC(origin.getUTCFullYear(), origin.getUTCMonth(), origin.getUTCDate() + offset),
  )
    .toISOString()
    .slice(0, 10);
}

async function checkInitialFrankfurterQuote(
  history: QuoteHistory,
  target: Target,
  sourceDate: string,
  received: (offset: number) => Date,
  findStatus: () => St.Label | undefined,
  findDetails: () => PopupMenu.PopupSubMenuMenuItem | undefined,
  widths: readonly number[],
  getMenuWidth: () => number,
  wait: (milliseconds: number) => Promise<void>,
): Promise<{ details: PopupMenu.PopupSubMenuMenuItem; statusLabel: St.Label }> {
  assert(
    history.receive(provider, target, row(sourceDate, 2.5), received(-2)),
    "Initial Frankfurter observation rejected",
  );
  await wait(100);
  assertPopupWidth(widths, getMenuWidth());
  const statusLabel = findStatus();
  assert(statusLabel instanceof St.Label, "Frankfurter popup status unavailable");
  const details = findDetails();
  assert(
    details instanceof PopupMenu.PopupSubMenuMenuItem,
    "Frankfurter details disclosure unavailable",
  );
  assert(
    statusLabel.text.includes("Updated "),
    "Relative receipt age was not shown in primary status",
  );
  const rows = await openPopupDetails(details, wait);
  assert(
    rows.includes(`Reference rate date: ${sourceDate}`),
    "Reference date was not shown as YYYY-MM-DD",
  );
  assert(
    popupDetailsText(details).includes(`Receipt time: ${received(-2).toLocaleString()}`),
    "Exact receipt time missing from mapped details",
  );
  details.menu.close();
  return { details, statusLabel };
}

async function checkRevisionAndFailure(
  history: QuoteHistory,
  target: Target,
  sourceDate: string,
  futureDate: string,
  received: (offset: number) => Date,
  directionLabel: St.Label,
  details: PopupMenu.PopupSubMenuMenuItem,
  statusLabel: St.Label,
  base: St.Entry,
  quote: St.Entry,
  wait: (milliseconds: number) => Promise<void>,
): Promise<void> {
  assert(
    history.receive(provider, target, row(sourceDate, 2.6), received(0)),
    "Same-day revised observation rejected",
  );
  await wait(100);
  const revisionDetails = await openPopupDetails(details, wait);
  assert(
    revisionDetails.includes(`Reference rate date: ${sourceDate}`),
    "Same-date revision changed source date",
  );
  assertDirection(directionLabel, "▲", "Revised quote did not compare against prior source day");
  base.text = "2";
  assert(quote.text.startsWith("5.2"), "Calculator did not use the revised reference rate");
  assertReceipt(statusLabel.text, popupDetailsText(details), received(0));
  details.menu.close();
  const retainedRate = quote.text;
  assertFutureObservationRejected(history, target, row(futureDate, 99), received(0));
  await wait(100);
  assert(quote.text === retainedRate, "Failure replaced calculator rate");
  const failedDetails = await openPopupDetails(details, wait);
  assert(
    failedDetails.includes(`Reference rate date: ${sourceDate}`),
    "Failure discarded last good source date",
  );
  const latestDetails = popupDetailsText(details);
  assert(latestDetails.includes("future source date"), "Failure warning was not shown");
  assert(
    latestDetails.includes(`Receipt time: ${received(0).toLocaleString()}`),
    "Failure discarded last successful receipt",
  );
  details.menu.close();
}

export async function checkFrankfurterIndicator(
  indicator: Pick<MarketIndicator, "onUpdatePriceData" | "onUpdateError" | "options">,
  findPopupStatusLabel: () => St.Label | undefined,
  findPopupDetails: () => PopupMenu.PopupSubMenuMenuItem | undefined,
  findPanelStatusLabel: () => St.Label | undefined,
  base: St.Entry,
  quote: St.Entry,
  widths: readonly number[],
  getMenuWidth: () => number,
  wait: (milliseconds: number) => Promise<void>,
): Promise<void> {
  const wallOrigin = Date.UTC(2026, 11, 28, 12, 0, 0);
  const restoreClock = installVirtualWallClock(() => wallOrigin);
  try {
    const utcToday = new Date();
    const history = new QuoteHistory();
    const target = targetFor(indicator);
    const received = (offset: number): Date => new Date(`${utcDay(offset, utcToday)}T12:00:00Z`);
    const firstDay = utcDay(-3, utcToday);
    const secondDay = utcDay(-2, utcToday);
    const futureDay = utcDay(1, utcToday);
    const { details, statusLabel } = await checkInitialFrankfurterQuote(
      history,
      target,
      firstDay,
      received,
      findPopupStatusLabel,
      findPopupDetails,
      widths,
      getMenuWidth,
      wait,
    );
    assert(
      history.receive(provider, target, row(secondDay, 2.4), received(-1)),
      "Second source day rejected",
    );
    await wait(100);
    const directionLabel = findPanelStatusLabel();
    assert(directionLabel instanceof St.Label, "Frankfurter panel direction status unavailable");
    assertDirection(directionLabel, "▼", "Direction did not compare distinct source dates");
    await checkRevisionAndFailure(
      history,
      target,
      secondDay,
      futureDay,
      received,
      directionLabel,
      details,
      statusLabel,
      base,
      quote,
      wait,
    );
  } finally {
    restoreClock();
  }
}
