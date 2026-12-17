import {
  record,
  list,
  field,
  type BaseQuoteSuggestions,
  type BaseTargetSuggestions,
  type MarketCatalog,
  type MarketPair,
} from "./base-provider.js";
import { positivePrice, validateSymbol } from "../validation.js";

const MAX_PAIRS = 20_000;
const MAX_QUOTE_SUGGESTIONS = 2000;
const MAX_NAME_LENGTH = 100;

function pair(base: unknown, quote: unknown, baseName?: unknown, quoteName?: unknown): MarketPair {
  const result: MarketPair = { base: validateSymbol(base), quote: validateSymbol(quote) };
  if (typeof baseName === "string" && baseName.length <= MAX_NAME_LENGTH) {
    const named: { base: string; quote: string; baseName?: string; quoteName?: string } = {
      base: result.base,
      baseName,
      quote: result.quote,
    };
    if (typeof quoteName === "string" && quoteName.length <= MAX_NAME_LENGTH) {
      named.quoteName = quoteName;
    }
    return named;
  }
  return result;
}

function catalog(pairs: MarketPair[], exhaustive = false): MarketCatalog {
  if (pairs.length === 0 || pairs.length > MAX_PAIRS) {
    throw new Error("invalid market catalog size");
  }
  return { exhaustive, pairs };
}

export function parseBinanceCatalog(data: unknown): MarketCatalog {
  const rows = list(field(data, "symbols"));
  return catalog(
    rows
      .filter((row) => field(row, "status") === "TRADING")
      .map((row) => pair(field(row, "baseAsset"), field(row, "quoteAsset"))),
  );
}

function baseQuotes(baseValue: string | undefined, quotes: Iterable<unknown>): BaseQuoteSuggestions;
function baseQuotes(
  baseValue: string | undefined,
  quotes: Iterable<unknown>,
  kind: "base-targets",
): BaseTargetSuggestions;
function baseQuotes(
  baseValue: string | undefined,
  quotes: Iterable<unknown>,
  kind: "base-quotes" | "base-targets" = "base-quotes",
): BaseQuoteSuggestions | BaseTargetSuggestions {
  const base = validateSymbol(baseValue).toUpperCase();
  const values = [...new Set([...quotes].map((quote) => validateSymbol(quote)))].toSorted();
  if (values.length === 0 || values.length > MAX_QUOTE_SUGGESTIONS) {
    throw new Error("invalid quote suggestions size");
  }
  return { base, kind, quotes: values };
}

export function parseBitPayRates(data: unknown, base: string | undefined): BaseQuoteSuggestions {
  const rows = list(data);
  return baseQuotes(
    base,
    rows.map((row) => {
      const code = field(row, "code");
      positivePrice(field(row, "rate"));
      return code;
    }),
  );
}

export function parseCoinbaseRates(data: unknown, base: string | undefined): BaseQuoteSuggestions {
  const normalizedBase = validateSymbol(base).toUpperCase();
  const payload = field(data, "data");
  if (field(payload, "currency") !== normalizedBase) {
    throw new Error("unexpected base currency");
  }
  const rates = record(field(payload, "rates"));
  return baseQuotes(
    normalizedBase,
    Object.entries(rates).map(([quote, rate]) => {
      validateSymbol(quote);
      positivePrice(rate);
      return quote;
    }),
  );
}

export function parseCoinGeckoTargets(
  data: unknown,
  baseValue: string | undefined,
): BaseTargetSuggestions {
  const base = validateSymbol(baseValue).toUpperCase();
  const requestedId = base.toLowerCase();
  const rows = list(field(data, "tickers"));
  const targets = rows.flatMap((row) => {
    if (
      field(row, "coin_id") !== requestedId ||
      field(row, "is_stale") !== false ||
      field(row, "is_anomaly") !== false
    ) {
      return [];
    }
    return [field(row, "target")];
  });
  return baseQuotes(base, targets, "base-targets");
}

export function parseKrakenCatalog(data: unknown): MarketCatalog {
  if (list(field(data, "error")).length > 0) {
    throw new Error("Kraken catalog error");
  }
  const result = record(field(data, "result"));
  const pairs: MarketPair[] = [];
  for (const [pairKey, row] of Object.entries(result)) {
    if (field(row, "status") !== "online") {
      continue;
    }
    const wsname = field(row, "wsname");
    const base = field(row, "base");
    const quote = field(row, "quote");
    const alias = field(row, "altname");
    if (
      typeof wsname !== "string" ||
      typeof base !== "string" ||
      typeof quote !== "string" ||
      typeof alias !== "string" ||
      pairKey !== `${base}${quote}`
    ) {
      continue;
    }
    const separator = wsname.indexOf("/");
    if (separator <= 0 || separator !== wsname.lastIndexOf("/")) {
      continue;
    }
    pairs.push(
      pair(
        base,
        quote,
        separator > 0 ? wsname.slice(0, separator) : undefined,
        separator > 0 ? wsname.slice(separator + 1) : undefined,
      ),
    );
  }
  return catalog(pairs);
}

export function parseHitBtcCatalog(data: unknown): MarketCatalog {
  const rows = Object.entries(record(data));
  return catalog(
    rows.flatMap(([key, row]) => {
      if (field(row, "type") !== "spot" || field(row, "status") !== "working") {
        return [];
      }
      const base = field(row, "base_currency");
      const quote = field(row, "quote_currency");
      return typeof base === "string" && typeof quote === "string" && key === `${base}${quote}`
        ? [pair(base, quote)]
        : [];
    }),
  );
}

export function parseBitsoCatalog(data: unknown): MarketCatalog {
  if (field(data, "success") !== true) {
    throw new Error("Bitso catalog unsuccessful");
  }
  const rows = list(field(data, "payload"));
  return catalog(
    rows.map((row) => {
      const book = field(row, "book");
      if (typeof book !== "string") {
        throw new TypeError("invalid Bitso book");
      }
      const separator = book.indexOf("_");
      if (separator <= 0 || separator !== book.lastIndexOf("_")) {
        throw new Error("invalid Bitso book");
      }
      return pair(book.slice(0, separator), book.slice(separator + 1));
    }),
  );
}

export function parseBtcMarketsCatalog(data: unknown): MarketCatalog {
  return catalog(
    list(data)
      .filter((row) => field(row, "status") === "Online")
      .map((row) => {
        const marketId = field(row, "marketId");
        const base = field(row, "baseAssetName");
        const quote = field(row, "quoteAssetName");
        if (
          typeof marketId !== "string" ||
          typeof base !== "string" ||
          typeof quote !== "string" ||
          marketId !== `${base}-${quote}`
        ) {
          throw new Error("invalid BTC Markets identifier");
        }
        return pair(base, quote);
      }),
  );
}

export function parsePoloniexCatalog(data: unknown): MarketCatalog {
  return catalog(
    list(data)
      .filter((row) => field(row, "state") === "NORMAL")
      .map((row) => {
        const symbol = field(row, "symbol");
        const base = field(row, "baseCurrencyName");
        const quote = field(row, "quoteCurrencyName");
        if (
          typeof symbol !== "string" ||
          typeof base !== "string" ||
          typeof quote !== "string" ||
          symbol !== `${base}_${quote}`
        ) {
          throw new Error("invalid Poloniex market identifier");
        }
        return pair(base, quote);
      }),
  );
}
