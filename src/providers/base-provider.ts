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
export function throwApiError(errorValue: unknown): never {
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

export interface Options extends Ticker {
  api: string;
  base: string;
  quote: string;
  format: string;
  attribute: string;
}

/**
 * Api definitions
 */
export abstract class Api {
  public abstract apiName: string;
  public abstract apiDocs: string[][];
  public abstract interval: number;

  public getLabel({ base, quote }: Ticker): string {
    return `${this.apiName} ${base}/${quote}`;
  }

  public abstract getUrl(options: Ticker): string;

  public abstract getLast(obj: unknown, ticker: Ticker): unknown;

  public getTicker({ base, quote }: Options): Ticker {
    return { base, quote };
  }

  public parseData(data: unknown, ticker: Ticker): number {
    validateSymbol(ticker.base);
    validateSymbol(ticker.quote);
    return positivePrice(this.getLast(data, ticker));
  }

  public getDefaultTicker(): Ticker {
    return { base: "BTC", quote: "USD" };
  }
}
