import { renderTemplate } from "./template.js";
import { getCurrencyInfo, getCurrencySymbol } from "./currency-data.js";
import { getMoscowTime, SATOSHIS_PER_BITCOIN, toSegmentStr } from "./moscow-time.js";

const DEFAULT_DIGITS = 2;
const MAX_DIGITS = 8;
const THOUSAND = 1000;
const SCALES = new Map<string, number>([
  ["", 1],
  ["m", 1 / THOUSAND],
  ["k", THOUSAND],
  ["sat", SATOSHIS_PER_BITCOIN],
]);

function formatValue(value: number | undefined, factor: number, digits: number): string {
  const scaled = value === undefined ? undefined : value * factor;
  if (scaled === undefined || !Number.isFinite(scaled)) {
    return (0).toFixed(digits).replaceAll("0", "–");
  }
  return scaled.toLocaleString(undefined, {
    maximumFractionDigits: digits,
    minimumFractionDigits: digits,
  });
}

interface FormatOptions {
  readonly base: string;
  readonly quote: string;
  readonly format: string;
}

function resolveValue(key: string, value: number | undefined, options: FormatOptions): string {
  const { base, quote } = options;
  switch (key) {
    case "b": {
      return base;
    }
    case "bs": {
      return getCurrencySymbol(base);
    }
    case "btc": {
      return "₿";
    }
    case "moscow": {
      return getMoscowTime(value);
    }
    case "q": {
      return quote;
    }
    case "qs": {
      return getCurrencySymbol(quote);
    }
    case "raw": {
      return value === undefined ? "undefined" : String(value);
    }
    default: {
      break;
    }
  }
  const match = /^(?<prefix>m|k|sat)?v(?<digits>[0-8])?$/u.exec(key);
  if (match?.groups === undefined) {
    return "";
  }
  const factor = SCALES.get(match.groups["prefix"] ?? "");
  if (factor === undefined) {
    return "";
  }
  const specified = match.groups["digits"];
  const digits =
    specified === undefined
      ? (getCurrencyInfo(quote)?.decimal_digits ?? DEFAULT_DIGITS)
      : Number(specified);
  return formatValue(value, factor, Math.min(MAX_DIGITS, digits));
}

/** Compute only placeholders actually used by the current indicator. */
export function format(value: number | undefined, options: FormatOptions): string {
  const cache = new Map<string, string>();
  return renderTemplate(
    options.format,
    (key) => {
      const cached = cache.get(key);
      if (cached !== undefined) {
        return cached;
      }
      const formatted = resolveValue(key, value, options);
      cache.set(key, formatted);
      return formatted;
    },
    toSegmentStr,
  );
}

type GettextFunc = (v: string) => string;

/**
 * Documented placeholders as [literal placeholder, description] pairs, in display order.
 * Precision ranges list every supported digit count (0 through 8) as literal text, not as a pattern.
 */
export function formatHelpRows(_: GettextFunc): readonly (readonly [string, string])[] {
  return [
    ["{q}", _("Quote currency code")],
    ["{qs}", _("Quote currency symbol")],
    ["{b}", _("Base currency code")],
    ["{bs}", _("Base currency symbol")],
    ["{btc}", _("Bitcoin symbol (₿)")],
    ["{v}", _("formatted value with defaults")],
    ["{mv}", _("formatted value with defaults, divided by ") + THOUSAND.toLocaleString()],
    ["{kv}", _("formatted value with defaults, multiplied by ") + THOUSAND.toLocaleString()],
    [
      "{satv}",
      _("formatted value with defaults, multiplied by ") + SATOSHIS_PER_BITCOIN.toLocaleString(),
    ],
    ["{v0} … {v8}", _("formatted value with 0 to 8 decimals, for example {v3}")],
    ["{mv0} … {mv8}", _("divided by 1,000, with 0 to 8 decimals, for example {mv3}")],
    ["{kv0} … {kv8}", _("multiplied by 1,000, with 0 to 8 decimals, for example {kv3}")],
    [
      "{satv0} … {satv8}",
      _("multiplied by 100,000,000, with 0 to 8 decimals, for example {satv3}"),
    ],
    ["{moscow}", _("formatted in moscow time")],
    ["{moscow!segment}", _("formatted in moscow time as segment characters")],
    ["{raw}", _("raw value without additional formatting")],
  ];
}
