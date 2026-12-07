import { renderTemplate } from "./template.js";
import { getCurrencyInfo } from "./currency-data.js";
import { getMoscowTime, SATOSHIS_PER_BITCOIN, toSegmentStr } from "./moscow-time.js";

const DEFAULT_DIGITS = 2;
const MAX_DIGITS = 8;
const THOUSAND = 1000;
const TOOLTIP_WIDTH = 16;
const SCALES = new Map<string, number>([
  ["", 1],
  ["m", 1 / THOUSAND],
  ["k", THOUSAND],
  ["sat", SATOSHIS_PER_BITCOIN],
]);

function pad(text: string): string {
  return text + " ".repeat(Math.max(0, TOOLTIP_WIDTH - text.length));
}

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
      return getCurrencyInfo(base)?.symbol_native ?? base;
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
      return getCurrencyInfo(quote)?.symbol_native ?? quote;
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

export function tooltipText(_: GettextFunc): string {
  const rows = [
    ["q", _("Quote currency code")],
    ["qs", _("Quote currency symbol")],
    ["b", _("Base currency code")],
    ["bs", _("Base currency symbol")],
    ["btc", _("Bitcoin symbol (₿)")],
    ["v", _("formatted value with defaults")],
    ["mv", _("formatted value with defaults, divided by ") + THOUSAND.toLocaleString()],
    ["kv", _("formatted value with defaults, multiplied by ") + THOUSAND.toLocaleString()],
    [
      "satv",
      _("formatted value with defaults, multiplied by ") + SATOSHIS_PER_BITCOIN.toLocaleString(),
    ],
    ["(m|k|sat)v0", _("formatted value with 0 decimals")],
    ["(m|k|sat)v1", _("formatted value with 1 decimal")],
    ["(m|k|sat)v2", _("formatted value with 2 decimals")],
    ["...", ""],
    ["(m|k|sat)v8", _("formatted value with 8 decimals")],
    ["moscow", _("formatted in moscow time")],
    ["moscow!segment", _("formatted in moscow time as segment characters")],
    ["raw", _("raw value without additional formatting")],
  ] as const;
  return rows.map(([key, description]) => `${pad(key)}${description}`).join("\n");
}
