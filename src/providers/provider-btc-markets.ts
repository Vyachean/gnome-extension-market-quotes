import * as BaseProvider from "./base-provider.js";

export class Api extends BaseProvider.Api {
  public readonly apiName = "BTCMarkets";

  public readonly apiDocs = [
    ["API Docs", "https://github.com/BTCMarkets/API/wiki/Market-data-API"],
    ["Active Markets (JSON)", "https://api.btcmarkets.net/v2/market/active"],
  ];

  public readonly interval = 10;

  public getUrl({ base, quote }: BaseProvider.Ticker): string {
    return `https://api.btcmarkets.net/market/${base}/${quote}/tick`;
  }

  public getLast(data: unknown): unknown {
    const record = BaseProvider.record(data);
    if (record["success"] === false) {
      throw new Error(`${String(record["errorCode"])}: ${String(record["errorMessage"])}`);
    }
    return record["lastPrice"];
  }

  public override getDefaultTicker(): BaseProvider.Ticker {
    return { base: "BTC", quote: "AUD" };
  }
}
