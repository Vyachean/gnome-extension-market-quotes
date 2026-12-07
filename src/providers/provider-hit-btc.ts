import * as BaseProvider from "./base-provider.js";

export class Api extends BaseProvider.Api {
  public readonly apiName = "HitBTC";

  public readonly apiDocs = [["API Docs", "https://api.hitbtc.com/"]];

  public readonly interval = 15;

  public getUrl({ base, quote }: BaseProvider.Ticker): string {
    return `https://api.hitbtc.com/api/2/public/ticker/${BaseProvider.formatSymbol(base, quote)}`;
  }

  public getLast(data: unknown): unknown {
    return BaseProvider.field(data, "last");
  }
}
