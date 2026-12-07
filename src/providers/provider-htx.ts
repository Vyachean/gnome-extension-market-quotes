import * as BaseProvider from "./base-provider.js";

export class Api extends BaseProvider.Api {
  public readonly apiName = "HTX";

  public readonly apiDocs = [["API Docs", "https://www.htx.com/en-us/opend/newApiPages/"]];

  // Each API Key can send maximum of 100 https requests within 10 seconds
  // So 15 should be safe.
  public readonly interval = 15;

  public getUrl({ base, quote }: BaseProvider.Ticker): string {
    return `https://api.htx.com/market/detail/${`merged?symbol=${base}${quote}`.toLowerCase()}`;
  }

  public getLast(data: unknown): unknown {
    if (BaseProvider.field(data, "status") === "error") {
      BaseProvider.throwApiError(BaseProvider.field(data, "err-msg"));
    }
    return BaseProvider.list(BaseProvider.field(BaseProvider.field(data, "tick"), "bid"))[0];
  }

  public override getDefaultTicker(): BaseProvider.Ticker {
    return { base: "btc", quote: "usdt" };
  }
}
