import * as BaseProvider from "./base-provider.js";

export class Api extends BaseProvider.Api {
  public readonly apiName = "CoinGecko";

  public readonly apiDocs = [
    ["API Docs", "https://www.coingecko.com/api/docs/v3#/coins/get_coins_list"],
    ["Coins List (JSON)", "https://api.coingecko.com/api/v3/coins/list"],
  ];

  // ```
  //   7 Dec 2018= Due to the overwhelming requests we are receiving, we are
  //   Updating our api limit from 10/second to 300/minute, that is 13
  //   Million requests/month!
  // ```
  public readonly interval = 10;

  public getUrl({ base }: BaseProvider.Ticker): string {
    return `https://api.coingecko.com/api/v3/coins/${base}/tickers`.toLowerCase();
  }

  public getLast(data: unknown, ticker: BaseProvider.Ticker): unknown {
    const quote = ticker.quote.toUpperCase();
    const row = BaseProvider.list(BaseProvider.field(data, "tickers")).find(
      (item) => BaseProvider.field(item, "target") === quote,
    );
    if (row === undefined) {
      throw new Error(`no quote currency ${quote}`);
    }
    return BaseProvider.field(row, "last");
  }

  public override getDefaultTicker(): BaseProvider.Ticker {
    return { base: "bitcoin", quote: "usd" };
  }
}
