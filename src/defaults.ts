export const Defaults = {
  api: "bitstamp",
  attribute: "last",
  base: "BTC",
  format: "{v} {qs}",
  quote: "USD",
  show_change: true,
};

// Common update intervals for providers (in seconds)
export const ProviderIntervals = {
  CAUTIOUS: 15, // Some providers use 15 seconds for rate limiting
  STANDARD: 10, // Most providers use 10 seconds
} as const;

// Common default trading pairs
export const DefaultTickers = {
  BTC_EUR: { base: "BTC", quote: "EUR" },
  BTC_USD: { base: "BTC", quote: "USD" },
  BTC_USDT: { base: "BTC", quote: "USDT" },
} as const;
