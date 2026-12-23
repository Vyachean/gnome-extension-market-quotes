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
  /** Optional requested cadence in seconds; omitted uses provider round-robin cadence. */
  update_interval?: number;
}

export interface QuoteObservation {
  readonly value: number;
  readonly observedAt: Date;
}

/** Stateless provider contract. Only validated values cross the price boundary. */
interface ProviderDefinition {
  readonly apiName: string;
  readonly apiDocs: string[][];
  readonly interval: number;
  readonly getUrl: (ticker: Ticker) => string;
  readonly getLast: (data: unknown, ticker: Ticker) => unknown;
  readonly parseObservation?: (data: unknown, ticker: Ticker) => QuoteObservation;
  readonly getDefaultTicker?: () => Ticker;
  readonly getCatalog?: (base?: string) => string;
  readonly parseCatalog?: (data: unknown, base?: string) => ProviderSuggestions;
  /** Catalog response depends on the requested base currency. */
  readonly catalogBaseConditioned?: boolean;
  readonly retired?: boolean;
}

export interface Api extends Omit<
  Required<ProviderDefinition>,
  "getCatalog" | "parseCatalog" | "parseObservation"
> {
  readonly getLabel: (ticker: Ticker) => string;
  readonly getTicker: (options: Options) => Ticker;
  readonly parseData: (data: unknown, ticker: Ticker) => number;
  readonly parseObservation?: ((data: unknown, ticker: Ticker) => QuoteObservation) | undefined;
  readonly loadCatalog: ((data: unknown, base?: string) => ProviderSuggestions) | undefined;
  readonly catalogUrl: ((base?: string) => string) | undefined;
  readonly catalogBaseConditioned: boolean;
}

function checkedTicker(ticker: Ticker): Ticker {
  return { base: validateSymbol(ticker.base), quote: validateSymbol(ticker.quote) };
}

export function defineProvider(definition: ProviderDefinition): Api {
  const getDefaultTicker = definition.getDefaultTicker ?? (() => ({ base: "BTC", quote: "USD" }));
  const { parseObservation } = definition;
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
    parseObservation:
      parseObservation === undefined
        ? undefined
        : (data: unknown, ticker: Ticker): QuoteObservation => {
            const { observedAt, value: rawValue } = parseObservation(data, checkedTicker(ticker));
            const value = positivePrice(rawValue);
            if (!(observedAt instanceof Date) || !Number.isFinite(observedAt.getTime())) {
              throw new TypeError("invalid observation date");
            }
            return { observedAt, value };
          },
    retired: definition.retired ?? false,
  });
}
