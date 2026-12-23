import * as BaseProvider from "./base-provider.js";
import { validateSymbol } from "../validation.js";
import {
  parseFrankfurterRates,
  parseFrankfurterRows,
  type FrankfurterRow,
} from "./provider-rates.js";

function getFrankfurterObservation(data: unknown, ticker: BaseProvider.Ticker): FrankfurterRow {
  if (typeof data !== "object" || data === null) {
    throw new Error("invalid Frankfurter response");
  }
  const key = ticker.base.toUpperCase();
  const result = parseFrankfurterRows(data, key).find(
    (row) => row.quote === ticker.quote.toUpperCase(),
  );
  if (result === undefined) {
    BaseProvider.throwNoData("quote", ticker.quote);
  }
  return result;
}

export const provider = BaseProvider.defineProvider({
  apiDocs: [["Frankfurter rates and methodology", "https://frankfurter.dev/"]],
  apiName: "Frankfurter reference rates",
  catalogBaseConditioned: true,
  getCatalog: (base?: string): string =>
    `https://api.frankfurter.dev/v2/rates?base=${encodeURIComponent(validateSymbol(base).toUpperCase())}`,
  getDefaultTicker: () => ({ base: "EUR", quote: "USD" }),
  getLast: (data, ticker) => getFrankfurterObservation(data, ticker).rate,
  getUrl: ({ base }: BaseProvider.Ticker): string =>
    `https://api.frankfurter.dev/v2/rates?base=${encodeURIComponent(base.toUpperCase())}`,
  interval: 3600,
  parseCatalog: parseFrankfurterRates,
  parseObservation: (data, ticker) => {
    const row = getFrankfurterObservation(data, ticker);
    return { observedAt: row.date, value: row.rate };
  },
});
