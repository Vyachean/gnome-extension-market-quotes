/**
 * Common provider utility functions to reduce code duplication
 */

// Helper to throw "no data for X" errors
export function throwNoData(field: string, value: string): never {
  throw new Error(`no data for ${field} ${value}`);
}

// Helper to extract error message from various response formats
export function throwApiError(errorValue: unknown): never {
  throw new Error(typeof errorValue === "string" && errorValue.length > 0 ? errorValue : "unknown error");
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
  private tickers: Ticker[] = [];

  abstract apiName: string;
  abstract apiDocs: string[][];
  abstract interval: number;

  getLabel({ base, quote }: Ticker): string {
    return `${this.apiName} ${base}/${quote}`;
  }

  private getTickerInstance(ticker: Ticker): Ticker {
    const match = this.tickers.find((t) => t.base === ticker.base && t.quote === ticker.quote);
    if (match) {
      return match;
    }
    this.tickers.push(ticker);
    return ticker;
  }

  abstract getUrl(options: Ticker): string;

  abstract getLast(obj: unknown, ticker: Ticker): unknown;

  getTicker({ base, quote }: Options): Ticker {
    return this.getTickerInstance({ base, quote });
  }

  parseData(data: unknown, ticker: Ticker): number {
    const raw = this.getLast(data, ticker);
    if (typeof raw !== "number" && (typeof raw !== "string" || raw.trim().length === 0)) {
      throw new Error("invalid price");
    }
    const price = Number(raw);
    if (!Number.isFinite(price) || price <= 0) throw new Error("invalid price");
    return price;
  }

  getDefaultTicker(): Ticker {
    return { base: "BTC", quote: "USD" };
  }
}

export function record(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error("invalid response object");
  return value as Record<string, unknown>;
}

export function field(value: unknown, key: string): unknown {
  const object = record(value);
  return Object.hasOwn(object, key) ? object[key] : undefined;
}

export function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error("invalid response list");
  return value as unknown[];
}
