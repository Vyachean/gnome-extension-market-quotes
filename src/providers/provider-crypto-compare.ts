import * as BaseProvider from "./base-provider.js";

function unavailable(): never {
  throw new Error("CryptoCompare public API requires authentication. Select another provider.");
}

// Keep the legacy key so existing configurations can be edited without data loss.
export const provider = BaseProvider.defineProvider({
  apiDocs: [["API Docs", "https://developers.coindesk.com/documentation/data-api/introduction"]],
  apiName: "CryptoCompare (retired)",
  getLast: unavailable,
  getUrl: unavailable,
  interval: 60,
  retired: true,
});
