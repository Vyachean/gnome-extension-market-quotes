import * as BaseProvider from "./BaseProvider.js";

export class Api extends BaseProvider.Api {
  apiName = "Kucoin";

  apiDocs = [["API Docs", "https://docs.kucoin.com/"]];

  interval = 15;

  getUrl({ base, quote }: BaseProvider.Ticker): string {
    return (
      "https://openapi-v2.kucoin.com/api/v1/market/orderbook/level1?symbol=" +
      `${base}-${quote}`.toUpperCase()
    );
  }

  getLast(data: unknown): unknown {
    const code = BaseProvider.field(data, "code");
    if (code !== 200000 && code !== "200000")
      BaseProvider.throwApiError(BaseProvider.field(data, "msg"));
    return BaseProvider.field(BaseProvider.field(data, "data"), "price");
  }

  override getDefaultTicker(): BaseProvider.Ticker {
    return { base: "BTC", quote: "USDT" };
  }
}
