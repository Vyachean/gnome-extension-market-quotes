import * as BaseProvider from "./base-provider.js";

export class Api extends BaseProvider.Api {
  public readonly apiName = "Kucoin";

  public readonly apiDocs = [["API Docs", "https://docs.kucoin.com/"]];

  public readonly interval = 15;

  public getUrl({ base, quote }: BaseProvider.Ticker): string {
    return `https://openapi-v2.kucoin.com/api/v1/market/orderbook/level1?symbol=${`${base}-${quote}`.toUpperCase()}`;
  }

  public getLast(data: unknown): unknown {
    const code = BaseProvider.field(data, "code");
    if (code !== 200_000 && code !== "200000") {
      BaseProvider.throwApiError(BaseProvider.field(data, "msg"));
    }
    return BaseProvider.field(BaseProvider.field(data, "data"), "price");
  }

  public override getDefaultTicker(): BaseProvider.Ticker {
    return { base: "BTC", quote: "USDT" };
  }
}
