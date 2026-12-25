import type { ProviderDataClass } from "./provider-classification.js";

type Translate = (message: string) => string;

/** Short, translated data-type name shown in the closed row and popup. Literal keys keep extraction exact. */
export function translateProviderClass(dataClass: ProviderDataClass, translate: Translate): string {
  const labels: Record<ProviderDataClass, () => string> = {
    "conversion-rate": () => translate("Crypto/fiat conversion"),
    "daily-reference-rate": () => translate("Daily FX reference rates"),
    "exchange-24h-close": () => translate("Crypto spot 24h close"),
    "exchange-btc-only": () => translate("Crypto spot ticker, BTC only"),
    "exchange-last-trade": () => translate("Crypto spot ticker"),
    "individual-market-ticker": () => translate("Crypto market ticker (one venue)"),
    retired: () => translate("Retired, not requestable"),
  };
  return labels[dataClass]();
}

/** Full translated description, used as tooltip and accessible description; never a stock or derivative claim. */
export function translateProviderClassDescription(
  dataClass: ProviderDataClass,
  translate: Translate,
): string {
  const descriptions: Record<ProviderDataClass, () => string> = {
    "conversion-rate": () =>
      translate(
        "Crypto/fiat conversion rate for one base unit; not an exchange trade or live market price.",
      ),
    "daily-reference-rate": () =>
      translate(
        "Daily official fiat reference rates from one source; not live and not an exchange trade.",
      ),
    "exchange-24h-close": () =>
      translate(
        "Crypto spot 24-hour close from one exchange; not a live trade or aggregate price.",
      ),
    "exchange-btc-only": () =>
      translate("Crypto spot ticker from one exchange; BTC base only, not an aggregate price."),
    "exchange-last-trade": () =>
      translate("Crypto spot last trade from one exchange; not an aggregate price."),
    "individual-market-ticker": () =>
      translate("Crypto market ticker from one exchange or DEX venue; not an aggregate price."),
    retired: () => translate("Retired, not requestable"),
  };
  return descriptions[dataClass]();
}
