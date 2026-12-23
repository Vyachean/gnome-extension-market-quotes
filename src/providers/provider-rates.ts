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
  const values = [...new Set([...quotes].map((quote) => validateSymbol(quote)))].toSorted();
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

export function parseFrankfurterRates(
  data: unknown,
  baseValue: string | undefined,
): BaseQuoteSuggestions {
  const base = validateSymbol(baseValue).toUpperCase();
  const rows = list(data);
  if (rows.length > MAX_QUOTE_SUGGESTIONS) {
    throw new Error("invalid quote suggestions size");
  }
  const quotes = new Set<string>();
  for (const row of rows) {
    if (field(row, "base") !== base) {
      throw new Error("unexpected base currency");
    }
    const quote = validateSymbol(field(row, "quote")).toUpperCase();
    sourceDate(field(row, "date"));
    positivePrice(field(row, "rate"));
    if (quote === base) {
      continue;
    }
    if (quotes.has(quote)) {
      throw new Error("invalid Frankfurter row identity");
    }
    quotes.add(quote);
  }
  return baseQuotes(base, quotes);
}
