import * as BaseProvider from "./base-provider.js";

export class Api extends BaseProvider.Api {
  public readonly apiName = "Poloniex";

  public readonly apiDocs = [
    ["API Docs", "https://api-docs.poloniex.com/"],
    ["Market Data", "https://api-docs.poloniex.com/spot/api/public/market-data"],
  ];

  public readonly interval = 10;

  public getUrl(_options: BaseProvider.Ticker): string {
    return "https://api.poloniex.com/markets/ticker24h";
  }

  public getLast(data: unknown, ticker: BaseProvider.Ticker): unknown {
    const pair = `${ticker.base}_${ticker.quote}`;
    const row = BaseProvider.list(data).find((item) => BaseProvider.field(item, "symbol") === pair);
    if (row === undefined) {
      throw new Error(`no data for pair ${pair}`);
    }
    return BaseProvider.field(row, "close");
  }

  public override getDefaultTicker(): BaseProvider.Ticker {
    return { base: "BTC", quote: "USDT" };
  }
}
