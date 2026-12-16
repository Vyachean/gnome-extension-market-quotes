/**
 * Currency fraction digits retained for legacy `{v}` defaults. These are the
 * application's existing defaults, including legacy codes and historical
 * overrides; changing them can alter displayed values. When adding currencies,
 * consult CLDR supplemental currencyData for digits and review any default change
 * separately. Symbols use host Intl/ICU CLDR narrow symbols, so the host locale
 * data supplies updates without bundling another symbol set.
 */
interface CurrencyInfo {
  readonly decimal_digits: number;
}

const currencies = new Map<string, CurrencyInfo>([
  ["AED", { decimal_digits: 2 }],
  ["AFN", { decimal_digits: 0 }],
  ["ALL", { decimal_digits: 0 }],
  ["AMD", { decimal_digits: 0 }],
  ["AOA", { decimal_digits: 2 }],
  ["ARS", { decimal_digits: 2 }],
  ["AUD", { decimal_digits: 2 }],
  ["AWG", { decimal_digits: 2 }],
  ["AZN", { decimal_digits: 2 }],
  ["BAM", { decimal_digits: 2 }],
  ["BBD", { decimal_digits: 2 }],
  ["BDT", { decimal_digits: 2 }],
  ["BGN", { decimal_digits: 2 }],
  ["BHD", { decimal_digits: 3 }],
  ["BIF", { decimal_digits: 0 }],
  ["BMD", { decimal_digits: 2 }],
  ["BND", { decimal_digits: 2 }],
  ["BOB", { decimal_digits: 2 }],
  ["BRL", { decimal_digits: 2 }],
  ["BTC", { decimal_digits: 2 }],
  ["BWP", { decimal_digits: 2 }],
  ["BYN", { decimal_digits: 2 }],
  ["BYR", { decimal_digits: 0 }],
  ["BZD", { decimal_digits: 2 }],
  ["CAD", { decimal_digits: 2 }],
  ["CDF", { decimal_digits: 2 }],
  ["CHF", { decimal_digits: 2 }],
  ["CLP", { decimal_digits: 0 }],
  ["CNY", { decimal_digits: 2 }],
  ["COP", { decimal_digits: 0 }],
  ["CRC", { decimal_digits: 0 }],
  ["CVE", { decimal_digits: 2 }],
  ["CZK", { decimal_digits: 2 }],
  ["DJF", { decimal_digits: 0 }],
  ["DKK", { decimal_digits: 2 }],
  ["DOP", { decimal_digits: 2 }],
  ["DZD", { decimal_digits: 2 }],
  ["EGP", { decimal_digits: 2 }],
  ["ERN", { decimal_digits: 2 }],
  ["ETB", { decimal_digits: 2 }],
  ["EUR", { decimal_digits: 2 }],
  ["GBP", { decimal_digits: 2 }],
  ["GEL", { decimal_digits: 2 }],
  ["GHS", { decimal_digits: 2 }],
  ["GNF", { decimal_digits: 0 }],
  ["GTQ", { decimal_digits: 2 }],
  ["GYD", { decimal_digits: 0 }],
  ["HKD", { decimal_digits: 2 }],
  ["HNL", { decimal_digits: 2 }],
  ["HRK", { decimal_digits: 2 }],
  ["HUF", { decimal_digits: 0 }],
  ["IDR", { decimal_digits: 0 }],
  ["ILS", { decimal_digits: 2 }],
  ["INR", { decimal_digits: 2 }],
  ["IQD", { decimal_digits: 0 }],
  ["IRR", { decimal_digits: 0 }],
  ["ISK", { decimal_digits: 0 }],
  ["JMD", { decimal_digits: 2 }],
  ["JOD", { decimal_digits: 3 }],
  ["JPY", { decimal_digits: 0 }],
  ["KES", { decimal_digits: 2 }],
  ["KHR", { decimal_digits: 2 }],
  ["KMF", { decimal_digits: 0 }],
  ["KRW", { decimal_digits: 0 }],
  ["KWD", { decimal_digits: 3 }],
  ["KZT", { decimal_digits: 2 }],
  ["LBP", { decimal_digits: 0 }],
  ["LKR", { decimal_digits: 2 }],
  ["LRD", { decimal_digits: 2 }],
  ["LTL", { decimal_digits: 2 }],
  ["LVL", { decimal_digits: 2 }],
  ["LYD", { decimal_digits: 3 }],
  ["MAD", { decimal_digits: 2 }],
  ["MDL", { decimal_digits: 2 }],
  ["MGA", { decimal_digits: 0 }],
  ["MKD", { decimal_digits: 2 }],
  ["MMK", { decimal_digits: 0 }],
  ["MOP", { decimal_digits: 2 }],
  ["MUR", { decimal_digits: 0 }],
  ["MXN", { decimal_digits: 2 }],
  ["MYR", { decimal_digits: 2 }],
  ["MZN", { decimal_digits: 2 }],
  ["NAD", { decimal_digits: 2 }],
  ["NGN", { decimal_digits: 2 }],
  ["NIO", { decimal_digits: 2 }],
  ["NIS", { decimal_digits: 2 }],
  ["NOK", { decimal_digits: 2 }],
  ["NPR", { decimal_digits: 2 }],
  ["NZD", { decimal_digits: 2 }],
  ["OMR", { decimal_digits: 3 }],
  ["PAB", { decimal_digits: 2 }],
  ["PEN", { decimal_digits: 2 }],
  ["PHP", { decimal_digits: 2 }],
  ["PKR", { decimal_digits: 0 }],
  ["PLN", { decimal_digits: 2 }],
  ["PYG", { decimal_digits: 0 }],
  ["QAR", { decimal_digits: 2 }],
  ["RON", { decimal_digits: 2 }],
  ["RSD", { decimal_digits: 0 }],
  ["RUB", { decimal_digits: 2 }],
  ["RUR", { decimal_digits: 2 }],
  ["RWF", { decimal_digits: 0 }],
  ["SAR", { decimal_digits: 2 }],
  ["SDG", { decimal_digits: 2 }],
  ["SEK", { decimal_digits: 2 }],
  ["SGD", { decimal_digits: 2 }],
  ["SOS", { decimal_digits: 0 }],
  ["STD", { decimal_digits: 0 }],
  ["SYP", { decimal_digits: 0 }],
  ["THB", { decimal_digits: 2 }],
  ["TND", { decimal_digits: 3 }],
  ["TOP", { decimal_digits: 2 }],
  ["TRY", { decimal_digits: 2 }],
  ["TTD", { decimal_digits: 2 }],
  ["TWD", { decimal_digits: 2 }],
  ["TZS", { decimal_digits: 0 }],
  ["UAH", { decimal_digits: 2 }],
  ["UGX", { decimal_digits: 0 }],
  ["USD", { decimal_digits: 2 }],
  ["UYU", { decimal_digits: 2 }],
  ["UZS", { decimal_digits: 0 }],
  ["VEF", { decimal_digits: 2 }],
  ["VND", { decimal_digits: 0 }],
  ["XAF", { decimal_digits: 0 }],
  ["XOF", { decimal_digits: 0 }],
  ["YER", { decimal_digits: 0 }],
  ["ZAR", { decimal_digits: 2 }],
  ["ZMK", { decimal_digits: 0 }],
]);

export function getCurrencyInfo(code: string): CurrencyInfo | undefined {
  return currencies.get(code.toUpperCase());
}

const SYMBOL_CACHE_LIMIT = 128;
const symbolCache = new Map<string, string>();

/** Return the locale's compact currency symbol, falling back to the code. */
export function getCurrencySymbol(code: string, locale?: string): string {
  if (!/^[A-Za-z]{3}$/u.test(code)) {
    return code;
  }
  const normalizedCode = code.toUpperCase();
  // Bitcoin's symbol is a deliberate local choice; Intl reports the code.
  if (normalizedCode === "BTC") {
    return "₿";
  }
  const cacheKey = `${locale ?? ""}\u0000${normalizedCode}`;
  const cached = symbolCache.get(cacheKey);
  if (cached !== undefined) {
    symbolCache.delete(cacheKey);
    symbolCache.set(cacheKey, cached);
    return cached;
  }
  let result = code;
  try {
    const parts = new Intl.NumberFormat(locale, {
      currency: normalizedCode,
      currencyDisplay: "narrowSymbol",
      maximumFractionDigits: 0,
      minimumFractionDigits: 0,
      style: "currency",
    }).formatToParts(1);
    const symbol = parts.find((part) => part.type === "currency")?.value;
    // Intl uses the generic ¤ for the ISO XXX “unknown currency” marker.
    result = symbol === undefined || symbol === "¤" ? code : symbol;
  } catch {
    result = code;
  }
  symbolCache.set(cacheKey, result);
  if (symbolCache.size > SYMBOL_CACHE_LIMIT) {
    const oldest = symbolCache.keys().next().value;
    if (oldest !== undefined) {
      symbolCache.delete(oldest);
    }
  }
  return result;
}
