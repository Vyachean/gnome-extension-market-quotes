import * as BaseProvider from "./BaseProvider.js";
import { DefaultTickers } from "../defaults.js";

export class Api extends BaseProvider.Api {
  apiName = "BitPay";

  apiDocs = [["API Docs", "https://bitpay.com/api"]];

  interval = 60; // Unclear, should be safe

  getUrl({ base }: BaseProvider.Ticker): string {
    return `https://bitpay.com/api/rates/${base}`;
  }

  getLast(data: unknown, ticker: BaseProvider.Ticker): unknown {
    const result = BaseProvider.list(data).find(
      (row) => BaseProvider.field(row, "code") === ticker.quote,
    );
    if (result === undefined) {
      BaseProvider.throwNoData("quote", ticker.quote);
    }
    return BaseProvider.field(result, "rate");
  }

  override getDefaultTicker(): BaseProvider.Ticker {
    return DefaultTickers.BTC_USD;
  }
}
