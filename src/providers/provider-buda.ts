import * as BaseProvider from "./base-provider.js";
import type { Ticker } from "./base-provider.js";

export class Api extends BaseProvider.Api {
  public readonly apiName = "Buda";

  public readonly apiDocs = [["API Docs", "https://api.buda.com/#la-api-de-buda-com"]];

  public readonly interval = 60;

  public override getDefaultTicker(): Ticker {
    return { base: "BTC", quote: "CLP" };
  }

  public getUrl({ base, quote }: BaseProvider.Ticker): string {
    return `https://www.buda.com/api/v2/markets/${base}-${quote}/ticker`;
  }

  public getLast(data: unknown): unknown {
    return BaseProvider.list(
      BaseProvider.field(BaseProvider.field(data, "ticker"), "last_price"),
    )[0];
  }
}
