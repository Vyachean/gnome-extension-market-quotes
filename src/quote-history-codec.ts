import type { PriceData, Target } from "./poll-types.js";
import type { StoredQuote } from "./quote-history.js";

const MAX_HISTORY = 2;
/** Tolerated forward wall-clock skew for persisted timestamps when the boot id differs. */
const RESTORE_CLOCK_SKEW_MS = 60_000;
const MAX_RESTORED_RECEIPT_AGE_MS = 604_800_000;

type StoredPrice = StoredQuote["prices"][number];

export function toStoredPrice(price: PriceData): StoredPrice {
  const date = price.date.getTime();
  const { value } = price;
  return price.observedAt === undefined
    ? { date, value }
    : { date, observedAt: price.observedAt.getTime(), value };
}

function toPriceData(item: StoredPrice): PriceData {
  const date = new Date(item.date);
  const { value } = item;
  return item.observedAt === undefined
    ? { date, value }
    : { date, observedAt: new Date(item.observedAt), value };
}

export function hasRestorableHeader(
  target: Target,
  stored: StoredQuote,
  wallNow: number,
  receiptAge: number,
  sameBoot: boolean,
): boolean {
  if (stored.key !== target.key || stored.url !== target.url) {
    return false;
  }
  if (stored.prices.length > MAX_HISTORY || !Number.isFinite(stored.receivedAt.wallMs)) {
    return false;
  }
  if (!sameBoot && stored.receivedAt.wallMs > wallNow + RESTORE_CLOCK_SKEW_MS) {
    return false;
  }
  if (receiptAge > MAX_RESTORED_RECEIPT_AGE_MS) {
    return false;
  }
  return true;
}

function isRestorablePrice(item: StoredPrice, wallNow: number, sameBoot: boolean): boolean {
  if (!Number.isFinite(item.value) || !Number.isFinite(item.date)) {
    return false;
  }
  if (!sameBoot && item.date > wallNow + RESTORE_CLOCK_SKEW_MS) {
    return false;
  }
  return item.observedAt === undefined || Number.isFinite(item.observedAt);
}

/** Validated prices in stored order, or undefined when any entry is invalid or none remain. */
export function restorePrices(
  stored: StoredQuote["prices"],
  wallNow: number,
  sameBoot: boolean,
): PriceData[] | undefined {
  const prices: PriceData[] = [];
  for (const item of stored) {
    if (!isRestorablePrice(item, wallNow, sameBoot)) {
      return undefined;
    }
    prices.push(toPriceData(item));
  }
  return prices.length === 0 ? undefined : prices;
}
