import * as BaseProvider from "./base-provider.js";

/**
 * Base class for Bybit spot and perpetual trading implementations
 * Consolidates common logic to reduce duplication
 */
export abstract class BybitApi extends BaseProvider.Api {
  public readonly apiDocs = [
    ["API Docs", "https://bybit-exchange.github.io/docs/v5/market/tickers"],
    ["Symbols", "https://bybit-exchange.github.io/docs/v5/enum#symbol"],
  ];

  /* Quote https://bybit-exchange.github.io/docs/v5/rate-limit
   * `No more than 120 requests are allowed in any 5-second window.`
   */
  public readonly interval = 10;

  /** Subclasses must define the trading category (spot or linear) */
  public abstract getCategory(): string;

  public getUrl({ base, quote }: BaseProvider.Ticker): string {
    const symbol = BaseProvider.formatSymbol(base, quote);
    const category = this.getCategory();
    return `https://api.bybit.com/v5/market/tickers?category=${category}&symbol=${symbol}`;
  }

  public getLast(data: unknown, ticker: BaseProvider.Ticker): unknown {
    if (BaseProvider.field(data, "retCode") !== 0) {
      BaseProvider.throwApiError(BaseProvider.field(data, "retMsg"));
    }
    const result = BaseProvider.field(data, "result");
    if (BaseProvider.field(result, "category") !== this.getCategory()) {
      throw new Error("unexpected ticker category");
    }
    const symbol = BaseProvider.formatSymbol(ticker.base, ticker.quote);
    const rows = BaseProvider.list(BaseProvider.field(result, "list"));
    const matching = rows.filter((row) => BaseProvider.field(row, "symbol") === symbol);
    if (matching.length !== 1) {
      throw new Error("unexpected ticker symbol");
    }
    return BaseProvider.field(matching[0], "lastPrice");
  }

  public override getDefaultTicker(): BaseProvider.Ticker {
    return { base: "BTC", quote: "USDT" };
  }
}
