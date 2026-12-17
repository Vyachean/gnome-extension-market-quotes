import { positivePrice, validateSymbol } from "../validation.js";
export { record, field, list } from "../validation.js";

/**
 * Common provider utility functions to reduce code duplication
 */

// Helper to throw "no data for X" errors
export function throwNoData(field: string, value: string): never {
  throw new Error(`no data for ${field} ${value}`);
}

// Helper to extract error message from various response formats
export function throwApiError(errorValue?: unknown): never {
  throw new Error(
    typeof errorValue === "string" && errorValue.length > 0 ? errorValue : "unknown error",
  );
}

// Helper for case conversion commonly used in symbol formatting
export function formatSymbol(base: string, quote: string): string {
  return `${base}${quote}`.toUpperCase();
}

/** Reject source timestamps too old or implausibly far ahead of local time. */
const MILLISECONDS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const MAX_SOURCE_AGE_MINUTES = 5;
const TIMESTAMP_SECONDS_CUTOFF = 100_000_000_000;
const SOURCE_TIMESTAMP_MAX_AGE_MS =
  MAX_SOURCE_AGE_MINUTES * SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND;
const SOURCE_TIMESTAMP_FUTURE_SKEW_MS = SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND;
const MAX_TIMESTAMP_TEXT_LENGTH = 64;

export function assertRecentSourceTimestamp(
  value: unknown,
  now = Date.now(),
  maxAgeMs = SOURCE_TIMESTAMP_MAX_AGE_MS,
): void {
  let timestamp: number;
  if (typeof value === "number" && Number.isFinite(value)) {
    timestamp = value < TIMESTAMP_SECONDS_CUTOFF ? value * MILLISECONDS_PER_SECOND : value;
  } else if (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= MAX_TIMESTAMP_TEXT_LENGTH
  ) {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) {
      timestamp = numeric < TIMESTAMP_SECONDS_CUTOFF ? numeric * MILLISECONDS_PER_SECOND : numeric;
    } else {
      timestamp = Date.parse(value);
    }
  } else {
    throw new Error("missing or invalid source timestamp");
  }
  if (
    !Number.isFinite(timestamp) ||
    timestamp < now - maxAgeMs ||
    timestamp > now + SOURCE_TIMESTAMP_FUTURE_SKEW_MS
  ) {
    throw new Error("stale or future source timestamp");
  }
}

export interface Ticker {
  base: string;
  quote: string;
}

export interface MarketPair extends Ticker {
  readonly baseName?: string;
  readonly quoteName?: string;
}

export interface MarketCatalog {
  readonly pairs: readonly MarketPair[];
  /** Public exchange catalogs may omit markets, so they are hints rather than validation. */
  readonly exhaustive: boolean;
  /** Present when the source establishes pair identity but not whether trading is active. */
  readonly currentTradingStatus?: "unverified";
}

interface BaseConditionedSuggestions {
  readonly base: string;
  readonly quotes: readonly string[];
}

export interface BaseQuoteSuggestions extends BaseConditionedSuggestions {
  readonly kind: "base-quotes";
}

export interface BaseTargetSuggestions extends BaseConditionedSuggestions {
  readonly kind: "base-targets";
}

export type ProviderSuggestions =
  | (MarketCatalog & { readonly kind?: "pairs" })
  | BaseQuoteSuggestions
  | BaseTargetSuggestions;

export interface Options extends Ticker {
  api: string;
  base: string;
  quote: string;
  format: string;
  attribute: string;
}

/** Stateless provider contract. Only validated values cross the price boundary. */
interface ProviderDefinition {
  readonly apiName: string;
  readonly apiDocs: string[][];
  readonly interval: number;
  readonly getUrl: (ticker: Ticker) => string;
  readonly getLast: (data: unknown, ticker: Ticker) => unknown;
  readonly getDefaultTicker?: () => Ticker;
  readonly getCatalog?: (base?: string) => string;
  readonly parseCatalog?: (data: unknown, base?: string) => ProviderSuggestions;
  /** Catalog response depends on the requested base currency. */
  readonly catalogBaseConditioned?: boolean;
  readonly retired?: boolean;
}

export interface Api extends Omit<Required<ProviderDefinition>, "getCatalog" | "parseCatalog"> {
  readonly getLabel: (ticker: Ticker) => string;
  readonly getTicker: (options: Options) => Ticker;
  readonly parseData: (data: unknown, ticker: Ticker) => number;
  readonly loadCatalog: ((data: unknown, base?: string) => ProviderSuggestions) | undefined;
  readonly catalogUrl: ((base?: string) => string) | undefined;
  readonly catalogBaseConditioned: boolean;
}

function checkedTicker(ticker: Ticker): Ticker {
  return { base: validateSymbol(ticker.base), quote: validateSymbol(ticker.quote) };
}

export function defineProvider(definition: ProviderDefinition): Api {
  const getDefaultTicker = definition.getDefaultTicker ?? (() => ({ base: "BTC", quote: "USD" }));
  return Object.freeze({
    apiDocs: definition.apiDocs,
    apiName: definition.apiName,
    catalogBaseConditioned: definition.catalogBaseConditioned ?? false,
    catalogUrl: definition.getCatalog,
    getDefaultTicker: (): Ticker => checkedTicker(getDefaultTicker()),
    getLabel: ({ base, quote }: Ticker): string => `${definition.apiName} ${base}/${quote}`,
    getLast: (data: unknown, ticker: Ticker): unknown =>
      definition.getLast(data, checkedTicker(ticker)),
    getTicker: (options: Options): Ticker => checkedTicker(options),
    getUrl: (ticker: Ticker): string => definition.getUrl(checkedTicker(ticker)),
    interval: definition.interval,
    loadCatalog: definition.parseCatalog,
    parseData: (data: unknown, ticker: Ticker): number =>
      positivePrice(definition.getLast(data, checkedTicker(ticker))),
    retired: definition.retired ?? false,
  });
}
