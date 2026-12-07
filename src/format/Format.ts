import { formatTemplate } from "./template.js";
import { CurrencyData } from "./CurrencyData.js";
import { getMoscowTime, toSegmentStr } from "./moscowTime.js";

const defaultDigits = 2;

export function format(
  value: number | undefined,
  { base, quote, format }: { base: string; quote: string; format: string },
): string {
  const getSymbol = (code: string) =>
    Object.hasOwn(CurrencyData, code)
      ? CurrencyData[code as keyof typeof CurrencyData].symbol_native
      : undefined;

  const info = Object.hasOwn(CurrencyData, quote)
    ? CurrencyData[quote as keyof typeof CurrencyData]
    : undefined;

  const formatData: Record<string, string | number | undefined> = {
    raw: value,
    b: base,
    q: quote,
    btc: "₿",
    bs: getSymbol(base) || base,
    qs: getSymbol(quote) || quote,
    moscow: getMoscowTime(value),
  };

  const formatValueWithDigits = (value: number | undefined, scale: number, digits: number) => {
    if (value === undefined) {
      return (0).toFixed(digits).replace(/0/g, "–");
    }
    return (value * scale).toLocaleString(undefined /* locale */, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    });
  };

  const scale = [
    ["", 1],
    ["m", 0.001],
    ["k", 1000],
    ["sat", 1e8],
  ] as const;
  scale.forEach(([prefix, scale]) => {
    formatData[`${prefix}v`] = formatValueWithDigits(
      value,
      scale,
      info ? info.decimal_digits : defaultDigits,
    );
    for (let i = 0; i < 9; i++) {
      formatData[`${prefix}v${i}`] = formatValueWithDigits(value, scale, i);
    }
  });

  return formatTemplate(format, formatData, toSegmentStr);
}

type GettextFunc = (v: string) => string;

export function tooltipText(_: GettextFunc) {
  const pad = (s: string, w: number) =>
    s +
    " ".repeat(Math.max(0, w - s.length));

  const rows = [
    ["q", _("Quote currency code")],
    ["qs", _("Quote currency symbol")],
    ["b", _("Base currency code")],
    ["bs", _("Base currency symbol")],
    ["btc", _("Bitcoin symbol (₿)")],
    ["v", _("formatted value with defaults")],
    ["mv", _("formatted value with defaults, divided by ") + (1000).toLocaleString()],
    ["kv", _("formatted value with defaults, multiplied by ") + (1000).toLocaleString()],
    ["satv", _("formatted value with defaults, multiplied by ") + (1e8).toLocaleString()],
    ["(m|k|sat)v0", _("formatted value with 0 decimals")],
    ["(m|k|sat)v1", _("formatted value with 1 decimal")],
    ["(m|k|sat)v2", _("formatted value with 2 decimals")],
    ["...", ""],
    ["(m|k|sat)v8", _("formatted value with 8 decimals")],
    ["moscow", _("formatted in moscow time")],
    ["moscow!segment", _("formatted in moscow time as segment characters")],
    ["raw", _("raw value without additional formatting")],
  ] as const;
  return rows.map(([a, b]) => `<tt>${pad(a, 16)}</tt>${b}`)
    .join("\n");
}
