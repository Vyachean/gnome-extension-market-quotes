import { Defaults } from "./defaults.js";
import * as Intervals from "./intervals.js";
import { formatTemplate } from "./format/template.js";
import { format as formatQuote } from "./format/format.js";
import { getProvider } from "./providers/index.js";
import {
  field,
  MAX_SETTINGS_LENGTH,
  parseSettingsJson,
  validateFormat,
  validateSymbol,
} from "./validation.js";

export type IndicatorOptions = typeof Defaults & { update_interval?: number };
export const INDICATORS_KEY = "indicators";
export const FIRST_RUN_KEY = "first-run";
// Bound the work performed by Shell and preferences, not the stored settings.
export const MAX_ACTIVE_INDICATORS = 32;
/** Caps aggregate parsing/rendering work across saved entries (UTF-16 code units). */
export const MAX_CONFIGURATION_LENGTH = MAX_ACTIVE_INDICATORS * MAX_SETTINGS_LENGTH;
/** Oversized rows are invalid individually and must not consume the aggregate budget. */
export function configurationWithinLimit(raws: readonly string[], initialLength = 0): boolean {
  let total = initialLength;
  if (total < 0 || total > MAX_CONFIGURATION_LENGTH) {
    return false;
  }
  for (const raw of raws) {
    // Oversized rows are preserved in storage but never parsed or activated.
    if (raw.length > MAX_SETTINGS_LENGTH) {
      continue;
    }
    if (total + raw.length > MAX_CONFIGURATION_LENGTH) {
      return false;
    }
    total += raw.length;
  }
  return true;
}
/** Keep activation diagnostics bounded even for hostile settings. */
export const MAX_CONFIGURATION_DIAGNOSTICS = 8;
const PREVIEW_PRICE = 123.45;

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
  const updateInterval = Object.hasOwn(value, "update_interval")
    ? field(value, "update_interval")
    : undefined;
  if (
    updateInterval !== undefined &&
    (typeof updateInterval !== "number" ||
      !Number.isInteger(updateInterval) ||
      updateInterval < Intervals.MINIMUM_INTERVAL_SECONDS ||
      updateInterval > Intervals.MAXIMUM_INTERVAL_SECONDS)
  ) {
    throw new TypeError("invalid update interval");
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
  const result: IndicatorOptions = {
    api,
    attribute,
    base,
    format,
    quote,
    show_change: showChange,
  };
  if (typeof updateInterval === "number") {
    result.update_interval = updateInterval;
  }
  return result;
}

/** Strict checks for edited drafts; untouched legacy rows remain readable and preserved. */
export function validateEditedIndicator(options: IndicatorOptions): IndicatorOptions {
  const validated = parseIndicator(JSON.stringify(options));
  const provider = getProvider(validated.api);
  if (provider.retired) {
    throw new Error("unsupported provider");
  }
  provider.getUrl(validated);
  // Validate each complete field against the documented vocabulary. The renderer
  // Intentionally resolves unknown fields to an empty string for old saved rows;
  // Edited drafts must not save a typo that silently disappears from the output.
  const remainder = validated.format.replaceAll(
    /\{\{|\}\}|\{(?<index>0\.)?(?<field>b|bs|btc|q|qs|raw|moscow|(?:m|k|sat)?v[0-8]?)(?<transform>!segment)?\}/gu,
    "",
  );
  if (/[{}]/u.test(remainder) || formatQuote(PREVIEW_PRICE, validated).trim() === "") {
    throw new Error("invalid or empty indicator format");
  }
  return validated;
}

export function previewIndicator(options: IndicatorOptions): string {
  return formatQuote(PREVIEW_PRICE, validateEditedIndicator(options));
}
