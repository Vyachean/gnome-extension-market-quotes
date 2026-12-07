import { Defaults } from "./defaults.js";
import { getProvider } from "./providers/index.js";
import { field, parseSettingsJson, validateFormat, validateSymbol } from "./validation.js";

export type IndicatorOptions = typeof Defaults;
export const INDICATORS_KEY = "indicators";
export const FIRST_RUN_KEY = "first-run";

/** Preserve legacy settings on disk; normalize and validate them before use. */
export function parseIndicator(raw: string): IndicatorOptions {
  const value = parseSettingsJson(raw);
  const api = field(value, "api") ?? Defaults.api;
  if (typeof api !== "string") {
    throw new Error("invalid provider identifier");
  }
  getProvider(api);
  const base = validateSymbol(field(value, "base") ?? field(value, "coin") ?? Defaults.base);
  const quote = validateSymbol(field(value, "quote") ?? field(value, "currency") ?? Defaults.quote);
  const showChange = field(value, "show_change") ?? Defaults.show_change;
  if (typeof showChange !== "boolean") {
    throw new Error("invalid change indicator setting");
  }
  const attribute = field(value, "attribute") ?? Defaults.attribute;
  if (attribute !== Defaults.attribute) {
    throw new Error("unsupported price attribute");
  }
  const format = validateFormat(field(value, "format") ??
    (field(value, "show_base_currency") === true ? "{b}/{q} {v}" : Defaults.format));
  return { api, base, quote, show_change: showChange, attribute, format };
}
