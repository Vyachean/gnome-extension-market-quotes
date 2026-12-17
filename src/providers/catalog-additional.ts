import { field, list, record, type MarketCatalog, type MarketPair } from "./base-provider.js";
import { validateSymbol } from "../validation.js";

const MAX_PAIRS = 20_000;
const KUCOIN_SUCCESS_CODE = 200_000;

function pair(base: unknown, quote: unknown): MarketPair {
  return { base: validateSymbol(base), quote: validateSymbol(quote) };
}

function catalog(pairs: MarketPair[]): MarketCatalog {
  if (pairs.length === 0 || pairs.length > MAX_PAIRS) {
    throw new Error("invalid market catalog size");
  }
  return { exhaustive: false, pairs };
}

export function parseBitstampCatalog(data: unknown): MarketCatalog {
  const rows = list(data);
  const pairs = rows
    .filter(
      (row) =>
        field(row, "market_type") === "SPOT" &&
        field(row, "trading") === "Enabled" &&
        field(row, "matching") === "Enabled",
    )
    .map((row) => {
      const base = field(row, "base_currency");
      const quote = field(row, "counter_currency");
      const symbol = field(row, "market_symbol");
      if (
        typeof base !== "string" ||
        typeof quote !== "string" ||
        typeof symbol !== "string" ||
        symbol.toUpperCase() !== `${base}${quote}`.toUpperCase()
      ) {
        throw new Error("invalid Bitstamp market identifier");
      }
      return pair(base, quote);
    });
  return catalog(pairs);
}

export function parseBudaCatalog(data: unknown): MarketCatalog {
  const rows = list(field(data, "markets"));
  const pairs = rows
    .filter((row) => field(row, "disabled") === false)
    .map((row) => {
      const base = field(row, "base_currency");
      const quote = field(row, "quote_currency");
      const id = field(row, "id");
      if (
        typeof base !== "string" ||
        typeof quote !== "string" ||
        typeof id !== "string" ||
        id.toUpperCase() !== `${base}-${quote}`.toUpperCase()
      ) {
        throw new Error("invalid Buda market identifier");
      }
      return pair(base, quote);
    });
  return catalog(pairs);
}

export function parseCexioCatalog(data: unknown): MarketCatalog {
  if (field(data, "ok") !== "ok" || field(data, "e") !== "currency_limits") {
    throw new Error("CEX.IO catalog unsuccessful");
  }
  const payload = record(field(data, "data"));
  const pairs = list(field(payload, "pairs")).map((row) =>
    pair(field(row, "symbol1"), field(row, "symbol2")),
  );
  return Object.assign(catalog(pairs), { currentTradingStatus: "unverified" as const });
}

export function parseGateCatalog(data: unknown): MarketCatalog {
  const rows = list(data);
  const pairs = rows
    .filter((row) => {
      const status = field(row, "trade_status");
      return typeof status === "string" && ["tradable", "buyable", "sellable"].includes(status);
    })
    .map((row) => {
      const base = field(row, "base");
      const quote = field(row, "quote");
      const id = field(row, "id");
      if (
        typeof base !== "string" ||
        typeof quote !== "string" ||
        typeof id !== "string" ||
        id !== `${base}_${quote}`
      ) {
        throw new Error("invalid Gate market identifier");
      }
      return pair(base, quote);
    });
  return catalog(pairs);
}

export function parseKucoinCatalog(data: unknown): MarketCatalog {
  const code = field(data, "code");
  if (code !== "200000" && code !== KUCOIN_SUCCESS_CODE) {
    throw new Error("KuCoin catalog unsuccessful");
  }
  const rows = list(field(data, "data"));
  const pairs = rows
    .filter((row) => field(row, "enableTrading") === true)
    .map((row) => {
      const base = field(row, "baseCurrency");
      const quote = field(row, "quoteCurrency");
      const symbol = field(row, "symbol");
      if (
        typeof base !== "string" ||
        typeof quote !== "string" ||
        typeof symbol !== "string" ||
        symbol !== `${base}-${quote}`
      ) {
        throw new Error("invalid KuCoin market identifier");
      }
      return pair(base, quote);
    });
  return catalog(pairs);
}

export function parseHTXCatalog(data: unknown): MarketCatalog {
  if (field(data, "status") !== "ok") {
    throw new Error("HTX catalog unsuccessful");
  }
  const rows = list(field(data, "data"));
  const pairs = rows
    .filter((row) => field(row, "state") === "online")
    .map((row) => {
      const base = field(row, "base-currency");
      const quote = field(row, "quote-currency");
      const symbol = field(row, "symbol");
      if (
        typeof base !== "string" ||
        typeof quote !== "string" ||
        typeof symbol !== "string" ||
        symbol !== `${base}${quote}`
      ) {
        throw new Error("invalid HTX market identifier");
      }
      return pair(base, quote);
    });
  return catalog(pairs);
}

export function parseMexcCatalog(data: unknown): MarketCatalog {
  const rows = list(field(data, "symbols"));
  const pairs = rows
    .filter((row) => field(row, "status") === "1")
    .map((row) => {
      const base = field(row, "baseAsset");
      const quote = field(row, "quoteAsset");
      const symbol = field(row, "symbol");
      if (
        typeof base !== "string" ||
        typeof quote !== "string" ||
        typeof symbol !== "string" ||
        symbol !== `${base}${quote}`
      ) {
        throw new Error("invalid MEXC market identifier");
      }
      return pair(base, quote);
    });
  return catalog(pairs);
}
