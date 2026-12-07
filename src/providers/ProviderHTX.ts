import * as BaseProvider from "./BaseProvider.js";

export class Api extends BaseProvider.Api {
  apiName = "HTX";

  apiDocs = [["API Docs", "https://www.htx.com/en-us/opend/newApiPages/"]];

  // Each API Key can send maximum of 100 https requests within 10 seconds
  // So 15 should be safe.
  interval = 15;

  getUrl({ base, quote }: BaseProvider.Ticker): string {
    return `https://api.htx.com/market/detail/${`merged?symbol=${base}${quote}`.toLowerCase()}`;
  }

  getLast(data: unknown): unknown {
    if (BaseProvider.field(data, "status") === "error") {
      BaseProvider.throwApiError(BaseProvider.field(data, "err-msg"));
    }
    return BaseProvider.list(BaseProvider.field(BaseProvider.field(data, "tick"), "bid"))[0];
  }

  override getDefaultTicker(): BaseProvider.Ticker {
    return { base: "btc", quote: "usdt" };
  }
}
