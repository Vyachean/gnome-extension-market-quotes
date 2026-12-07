import { Defaults } from "./defaults.js";
import { formatTemplate } from "./format/template.js";
import { getProvider } from "./providers/index.js";
import { field, parseSettingsJson, validateFormat, validateSymbol } from "./validation.js";

export type IndicatorOptions = typeof Defaults;
export const INDICATORS_KEY = "indicators";
export const FIRST_RUN_KEY = "first-run";

/** Preserve legacy settings on disk; normalize and validate them before use. */
export function parseIndicator(raw: string): IndicatorOptions {
  const value = parseSettingsJson(raw);
  const read = (key: string, fallback: unknown): unknown =>
    Object.hasOwn(value, key) ? field(value, key) : fallback;
  const api = read("api", Defaults.api);
  if (typeof api !== "string") {
    throw new TypeError("invalid provider identifier");
  }
  getProvider(api);
  const base = validateSymbol(read("base", read("coin", Defaults.base)));
  const quote = validateSymbol(read("quote", read("currency", Defaults.quote)));
  const showChange = read("show_change", Defaults.show_change);
  if (typeof showChange !== "boolean") {
    throw new TypeError("invalid change indicator setting");
  }
  const attribute = read("attribute", Defaults.attribute);
  if (attribute !== Defaults.attribute) {
    throw new Error("unsupported price attribute");
  }
  const legacyShowBase = read("show_base_currency", false);
  if (typeof legacyShowBase !== "boolean") {
    throw new TypeError("invalid legacy base display setting");
  }
  const format = validateFormat(read("format", legacyShowBase ? "{b}/{q} {v}" : Defaults.format));
  formatTemplate(format, {}, (text) => text);
  return { api, attribute, base, format, quote, show_change: showChange };
}
