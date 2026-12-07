import * as BaseProvider from "./base-provider.js";
import { ProviderIntervals, DefaultTickers } from "../defaults.js";

export class Api extends BaseProvider.Api {
  public readonly apiName = "CryptoCompare";

  public readonly apiDocs = [["API Docs", "https://min-api.cryptocompare.com/documentation"]];

  public readonly interval = ProviderIntervals.CAUTIOUS;

  public getUrl({ base, quote }: BaseProvider.Ticker): string {
    return `https://min-api.cryptocompare.com/data/price?fsym=${base}&tsyms=${quote}`;
  }

  public getLast(data: unknown, ticker: BaseProvider.Ticker): unknown {
    const record = BaseProvider.record(data);
    if (!Object.hasOwn(record, ticker.quote)) {
      BaseProvider.throwNoData("quote", ticker.quote);
    }
    return record[ticker.quote];
  }

  public override getDefaultTicker(): BaseProvider.Ticker {
    return DefaultTickers.BTC_USD;
  }
}
