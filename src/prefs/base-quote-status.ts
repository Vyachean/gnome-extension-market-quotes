import type { Translate } from "./indicator-editor.js";

export function compactSuggestionStatus(message: string): string {
  const known: readonly (readonly [string, string])[] = [
    ["Loading market suggestions", "Loading…"],
    ["Suggestions unavailable", "Suggestions unavailable"],
    ["Base changed", "Base changed · reload suggestions"],
    ["Showing stale exchange ticker target suggestions", "Cached · offline"],
    ["Showing stale base-conditioned rate suggestions", "Cached · offline"],
    ["Showing stale pair hints", "Cached · offline"],
    ["Showing stale cached suggestions", "Cached · offline"],
    ["Partial CoinGecko target suggestions", "Partial catalog"],
    ["Pair hints loaded; current trading status is unverified", "Trading status unverified"],
    ["Base-conditioned rate suggestions loaded", "Rate hints"],
    ["Partial provider catalog loaded", "Partial catalog"],
    ["Provider catalog loaded", "Catalog ready"],
  ];
  return known.find(([prefix]) => message.startsWith(prefix))?.[1] ?? message;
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
