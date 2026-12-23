import * as BaseProvider from "./base-provider.js";
import { validateSymbol } from "../validation.js";
import { parseFrankfurterRates } from "./provider-rates.js";

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/u;
const DATE_DIGITS = 10;

function date(value: unknown): Date {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) {
    throw new TypeError("invalid Frankfurter source date");
  }
  const result = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(result.getTime()) || result.toISOString().slice(0, DATE_DIGITS) !== value) {
    throw new TypeError("invalid Frankfurter source date");
  }
  return result;
}

export const provider = BaseProvider.defineProvider({
  apiDocs: [["Frankfurter rates and methodology", "https://frankfurter.dev/"]],
  apiName: "Frankfurter reference rates",
  catalogBaseConditioned: true,
  getCatalog: (base?: string): string =>
    `https://api.frankfurter.dev/v2/rates?base=${encodeURIComponent(validateSymbol(base).toUpperCase())}`,
  getLast: (data: unknown, ticker: BaseProvider.Ticker): unknown => {
    const matches = BaseProvider.list(data).filter(
      (candidate) => BaseProvider.field(candidate, "quote") === ticker.quote.toUpperCase(),
    );
    const [row] = matches;
    if (matches.length !== 1) {
      throw new Error("ambiguous Frankfurter quote row");
    }
    if (row === undefined || BaseProvider.field(row, "base") !== ticker.base.toUpperCase()) {
      BaseProvider.throwNoData("quote", ticker.quote);
    }
    date(BaseProvider.field(row, "date"));
    return BaseProvider.field(row, "rate");
  },
  getObservationDate: (data, ticker) => {
    const matches = BaseProvider.list(data).filter(
      (candidate) => BaseProvider.field(candidate, "quote") === ticker.quote.toUpperCase(),
    );
    const [row] = matches;
    if (matches.length !== 1) {
      throw new Error("ambiguous Frankfurter quote row");
    }
    if (row === undefined || BaseProvider.field(row, "base") !== ticker.base.toUpperCase()) {
      BaseProvider.throwNoData("quote", ticker.quote);
    }
    return date(BaseProvider.field(row, "date"));
  },
  getUrl: ({ base }: BaseProvider.Ticker): string =>
    `https://api.frankfurter.dev/v2/rates?base=${encodeURIComponent(base.toUpperCase())}`,
  interval: 3600,
  parseCatalog: parseFrankfurterRates,
});
