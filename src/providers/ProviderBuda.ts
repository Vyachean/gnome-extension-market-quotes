import * as BaseProvider from "./BaseProvider.js";
import type { Ticker } from "./BaseProvider.js";

export class Api extends BaseProvider.Api {
  apiName = "Buda";

  apiDocs = [["API Docs", "https://api.buda.com/#la-api-de-buda-com"]];

  interval = 60;

  override getDefaultTicker(): Ticker {
    return { base: "BTC", quote: "CLP" };
  }

  getUrl({ base, quote }: BaseProvider.Ticker): string {
    return `https://www.buda.com/api/v2/markets/${base}-${quote}/ticker`;
  }

  getLast(data: unknown): unknown {
    return BaseProvider.list(
      BaseProvider.field(BaseProvider.field(data, "ticker"), "last_price"),
    )[0];
  }
}
