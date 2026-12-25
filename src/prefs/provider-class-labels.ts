import type { ProviderDataClass } from "./provider-classification.js";

type Translate = (message: string) => string;

/** Short, translated description of a provider's data type. Literal keys keep extraction exact. */
export function translateProviderClass(dataClass: ProviderDataClass, translate: Translate): string {
  const labels: Record<ProviderDataClass, () => string> = {
    "conversion-rate": () => translate("Crypto/fiat conversion rate"),
    "daily-reference-rate": () => translate("Daily reference rate, not live"),
    "exchange-24h-close": () => translate("Spot exchange 24h close"),
    "exchange-btc-only": () => translate("Exchange ticker, BTC base only"),
    "exchange-last-trade": () => translate("Spot exchange last trade"),
    "individual-market-ticker": () => translate("Individual market ticker, not aggregate"),
    retired: () => translate("Retired, not requestable"),
  };
  return labels[dataClass]();
}
