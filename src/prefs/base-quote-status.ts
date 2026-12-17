import type { Translate } from "./indicator-editor.js";

export function baseQuoteStatus(
  baseMatches: boolean,
  stale: boolean,
  translate: Translate,
): string {
  if (!baseMatches) {
    return translate(
      "Base changed. Load suggestions again for the selected base, or enter currencies manually.",
    );
  }
  if (stale) {
    return translate(
      "Showing stale base-conditioned rate suggestions; manual values remain supported",
    );
  }
  return translate("Base-conditioned rate suggestions loaded; they are not exchange pairs");
}
