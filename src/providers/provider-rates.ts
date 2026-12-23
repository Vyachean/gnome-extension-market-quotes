import { list, field, type BaseQuoteSuggestions } from "./base-provider.js";
import { positivePrice, validateSymbol } from "../validation.js";

const MAX_QUOTE_SUGGESTIONS = 2000;

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;
const DATE_DIGITS = 10;

function baseQuotes(
  baseValue: string | undefined,
  quotes: Iterable<unknown>,
): BaseQuoteSuggestions {
  const base = validateSymbol(baseValue).toUpperCase();
  // GJS 1.74 lacks toSorted(); copy first to retain the non-mutating behavior.
  // oxlint-disable-next-line unicorn/no-array-sort -- required by supported GJS runtime
  const values = [...new Set([...quotes].map((quote) => validateSymbol(quote)))]
    .slice()
    .sort((a, b) => a.localeCompare(b));
  if (values.length === 0 || values.length > MAX_QUOTE_SUGGESTIONS) {
    throw new Error("invalid quote suggestions size");
  }
  return { base, kind: "base-quotes", quotes: values };
}

function sourceDate(value: unknown): Date {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) {
    throw new TypeError("invalid source date");
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, DATE_DIGITS) !== value) {
    throw new TypeError("invalid source date");
  }
  return date;
}

export interface FrankfurterRow {
  readonly base: string;
  readonly quote: string;
  readonly rate: number;
  readonly date: Date;
}

/** Validate one bounded Frankfurter response once for both catalogs and quote lookup. */
export function parseFrankfurterRows(
  data: unknown,
  baseValue: string | undefined,
): FrankfurterRow[] {
  const base = validateSymbol(baseValue).toUpperCase();
  const rows = list(data);
  if (rows.length > MAX_QUOTE_SUGGESTIONS) {
    throw new Error("invalid quote suggestions size");
  }
  const quotes = new Set<string>();
  const parsed: FrankfurterRow[] = [];
  for (const row of rows) {
    const rowBase = validateSymbol(field(row, "base")).toUpperCase();
    const quote = validateSymbol(field(row, "quote")).toUpperCase();
    const observationDate = sourceDate(field(row, "date"));
    const rawRate = field(row, "rate");
    if (rowBase !== base) {
      throw new Error("unexpected base currency");
    }
    if (typeof rawRate !== "number") {
      throw new TypeError("invalid price");
    }
    const rate = positivePrice(rawRate);
    if (quotes.has(quote)) {
      throw new Error("invalid Frankfurter row identity");
    }
    quotes.add(quote);
    parsed.push({ base, date: observationDate, quote, rate });
  }
  return parsed;
}

export function parseFrankfurterRates(
  data: unknown,
  baseValue: string | undefined,
): BaseQuoteSuggestions {
  const base = validateSymbol(baseValue).toUpperCase();
  const rows = parseFrankfurterRows(data, base);
  return baseQuotes(
    base,
    rows.filter((row) => row.quote !== base).map((row) => row.quote),
  );
}
