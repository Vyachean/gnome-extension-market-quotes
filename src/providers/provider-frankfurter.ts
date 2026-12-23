import * as BaseProvider from "./base-provider.js";
import { validateSymbol } from "../validation.js";
import { parseFrankfurterRates, parseFrankfurterRows } from "./provider-rates.js";

export const provider = BaseProvider.defineProvider({
  apiDocs: [["Frankfurter rates and methodology", "https://frankfurter.dev/"]],
  apiName: "Frankfurter reference rates",
  catalogBaseConditioned: true,
  getDefaultTicker: () => ({ base: "EUR", quote: "USD" }),
  getCatalog: (base?: string): string =>
    `https://api.frankfurter.dev/v2/rates?base=${encodeURIComponent(validateSymbol(base).toUpperCase())}`,
  getLast: (data, ticker) => getFrankfurterObservation(data, ticker).rate,
  parseObservation: (data, ticker) => {
    const row = getFrankfurterObservation(data, ticker);
    return { value: row.rate, observedAt: row.date };
  },
  getUrl: ({ base }: BaseProvider.Ticker): string =>
    `https://api.frankfurter.dev/v2/rates?base=${encodeURIComponent(base.toUpperCase())}`,
  interval: 3600,
  parseCatalog: parseFrankfurterRates,
});

function getFrankfurterObservation(data: unknown, ticker: BaseProvider.Ticker) {
  if (typeof data !== "object" || data === null) throw new Error("invalid Frankfurter response");
  const key = ticker.base.toUpperCase();
  const parsed = new Map(parseFrankfurterRows(data, key).map((row) => [row.quote, row]));
  const result = parsed.get(ticker.quote.toUpperCase());
  if (result === undefined) BaseProvider.throwNoData("quote", ticker.quote);
  return result;
}
