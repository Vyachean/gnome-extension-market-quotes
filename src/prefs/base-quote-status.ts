import type { Translate } from "./indicator-editor.js";

export function baseQuoteCompactStatus(
  kind: "base-quotes" | "base-targets",
  stale: boolean,
  translate: Translate,
): string {
  if (stale) {
    return translate("Cached · offline");
  }
  return kind === "base-targets" ? translate("Partial catalog") : translate("Rate hints");
}

export function pairCatalogCompactStatus(
  currentTradingStatus: "unverified" | undefined,
  exhaustive: boolean,
  stale: boolean,
  translate: Translate,
): string {
  if (currentTradingStatus === "unverified") {
    return translate("Trading status unverified");
  }
  if (stale) {
    return translate("Cached · offline");
  }
  return exhaustive ? translate("Catalog ready") : translate("Partial catalog");
}

export function baseQuoteStatus(
  baseMatches: boolean,
  stale: boolean,
  kind: "base-quotes" | "base-targets",
  translate: Translate,
): string {
  if (!baseMatches) {
    return translate(
      "Base changed. Load suggestions again for the selected base, or enter currencies manually.",
    );
  }
  if (stale) {
    if (kind === "base-targets") {
      return translate(
        "Showing stale exchange ticker target suggestions; manual values remain supported",
      );
    }
    return translate(
      "Showing stale base-conditioned rate suggestions; manual values remain supported",
    );
  }
  if (kind === "base-targets") {
    return translate("Partial CoinGecko target suggestions loaded; manual values remain supported");
  }
  return translate("Base-conditioned rate suggestions loaded; they are not exchange pairs");
}

export function pairCatalogStatus(
  currentTradingStatus: "unverified" | undefined,
  exhaustive: boolean,
  stale: boolean,
  translate: Translate,
): string {
  if (currentTradingStatus === "unverified") {
    if (stale) {
      return translate(
        "Showing stale pair hints; current trading status is unverified. Manual values remain supported",
      );
    }
    return translate(
      "Pair hints loaded; current trading status is unverified. Manual values remain supported",
    );
  }
  if (stale) {
    return translate("Showing stale cached suggestions; manual values remain supported");
  }
  return exhaustive
    ? translate("Provider catalog loaded")
    : translate("Partial provider catalog loaded; manual values remain supported");
}
