import { record, list, field, type MarketCatalog, type MarketPair } from "./base-provider.js";
import { validateSymbol } from "../validation.js";

const MAX_PAIRS = 20_000;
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
