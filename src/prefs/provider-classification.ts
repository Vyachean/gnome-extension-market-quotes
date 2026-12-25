/**
 * Factual data-type classification for provider keys, taken from the checked-in adapter contracts
 * in docs/provider-price-contracts.md. Pure module: no GTK or GI imports.
 */
export type ProviderDataClass =
  | "exchange-last-trade"
  | "exchange-24h-close"
  | "exchange-btc-only"
  | "conversion-rate"
  | "individual-market-ticker"
  | "daily-reference-rate"
  | "retired";

const CLASSES = new Map<string, ProviderDataClass>([
  ["binance", "exchange-last-trade"],
  ["binanceFutures", "retired"],
  ["bit2c", "retired"],
  ["bitfinex", "exchange-last-trade"],
  ["bitmex", "retired"],
  ["bitpay", "conversion-rate"],
  ["bitso", "exchange-last-trade"],
  ["bitstamp", "exchange-last-trade"],
  ["btcmarkets", "exchange-last-trade"],
  ["buda", "exchange-last-trade"],
  ["bybit", "retired"],
  ["bybitPerpetual", "retired"],
  ["cexio", "exchange-last-trade"],
  ["coinbase", "conversion-rate"],
  ["coingecko", "individual-market-ticker"],
  ["cryptocompare", "retired"],
  ["frankfurter", "daily-reference-rate"],
  ["gate", "exchange-last-trade"],
  ["hitbtc", "exchange-last-trade"],
  ["htx", "exchange-last-trade"],
  // Saved legacy key for HTX; it must classify exactly like the HTX adapter.
  ["huobi", "exchange-last-trade"],
  ["kraken", "exchange-last-trade"],
  ["kucoin", "exchange-last-trade"],
  ["mexc", "exchange-last-trade"],
  ["paymium", "exchange-btc-only"],
  ["poloniex", "exchange-24h-close"],
]);

/** Returns the data-type class for a provider key, or undefined for an unknown key. */
export function providerDataClass(key: string): ProviderDataClass | undefined {
  return CLASSES.get(key);
}
