export const Defaults = {
  api: "bitstamp",
  attribute: "last",
  base: "BTC",
  format: "{v} {qs}",
  quote: "USD",
  show_change: true,
};

// Keep the original fallback values for legacy partial configurations.
// New indicators demonstrate the general-purpose fiat exchange-rate use case.
export const NewIndicatorDefaults: typeof Defaults = {
  api: "coinbase",
  attribute: "last",
  base: "USD",
  format: "{b}/{q} {v}",
  quote: "EUR",
  show_change: true,
};

// Common update intervals for providers (in seconds)
export const ProviderIntervals = {
  CAUTIOUS: 15,
  STANDARD: 10,
} as const;

// Common default trading pairs
export const DefaultTickers = {
  BTC_EUR: { base: "BTC", quote: "EUR" },
  BTC_USD: { base: "BTC", quote: "USD" },
  BTC_USDT: { base: "BTC", quote: "USDT" },
} as const;
