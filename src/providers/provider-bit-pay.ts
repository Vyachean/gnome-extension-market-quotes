import * as BaseProvider from "./base-provider.js";
import { DefaultTickers } from "../defaults.js";

export class Api extends BaseProvider.Api {
  public readonly apiName = "BitPay";

  public readonly apiDocs = [["API Docs", "https://bitpay.com/api"]];

  public readonly interval = 60; // Unclear, should be safe

  public getUrl({ base }: BaseProvider.Ticker): string {
    return `https://bitpay.com/api/rates/${base}`;
  }

  public getLast(data: unknown, ticker: BaseProvider.Ticker): unknown {
    const result = BaseProvider.list(data).find(
      (row) => BaseProvider.field(row, "code") === ticker.quote,
    );
    if (result === undefined) {
      BaseProvider.throwNoData("quote", ticker.quote);
    }
    return BaseProvider.field(result, "rate");
  }

  public override getDefaultTicker(): BaseProvider.Ticker {
    return DefaultTickers.BTC_USD;
  }
}
