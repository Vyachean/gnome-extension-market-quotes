import * as BaseProvider from "./base-provider.js";
import { ProviderIntervals } from "../defaults.js";

export class Api extends BaseProvider.Api {
  public readonly apiName = "Kraken";

  public readonly apiDocs = [
    ["API Docs", "https://www.kraken.com/help/api#public-market-data"],
    ["Asset Pairs (JSON)", "https://api.kraken.com/0/public/AssetPairs"],
  ];

  public readonly interval = ProviderIntervals.STANDARD;

  public getUrl({ base, quote }: BaseProvider.Ticker): string {
    return `https://api.kraken.com/0/public/Ticker?pair=${BaseProvider.formatSymbol(base, quote)}`;
  }

  public getLast(data: unknown, ticker: BaseProvider.Ticker): unknown {
    const errors = BaseProvider.field(data, "error");
    if (Array.isArray(errors) && errors.length > 0) {
      BaseProvider.throwApiError(errors[0]);
    }
    const pair = BaseProvider.formatSymbol(ticker.base, ticker.quote);
    const result = BaseProvider.record(BaseProvider.field(data, "result"));
    if (!Object.hasOwn(result, pair)) {
      BaseProvider.throwNoData("pair", pair);
    }
    return BaseProvider.list(BaseProvider.field(result[pair], "c"))[0];
  }

  public override getDefaultTicker(): BaseProvider.Ticker {
    return { base: "XXBT", quote: "ZUSD" };
  }
}
