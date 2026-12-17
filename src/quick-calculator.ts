export type CalculatorSide = "base" | "quote";

export const MAX_AMOUNT_LENGTH = 64;
const OUTPUT_SIGNIFICANT_DIGITS = 12;

export function parseAmount(text: string, decimalSeparator: string): number | undefined {
  if (text.length === 0 || text.length > MAX_AMOUNT_LENGTH || decimalSeparator.length !== 1) {
    return undefined;
  }
  // Accept only the active locale's decimal mark. In particular, a dot is not
  // Silently treat it as decimal punctuation in comma locales.
  const normalized = decimalSeparator === "." ? text : text.replace(decimalSeparator, ".");
  if (decimalSeparator !== "." && text.includes(".")) {
    return undefined;
  }
  if (
    !/^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:e[+-]?(?:[0-9]|[1-9][0-9]{1,2}|3(?:0[0-8]|1[0-9]|2[0-4])))?$/iu.test(
      normalized,
    )
  ) {
    return undefined;
  }
  const value = Number(normalized);
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

export function calculate(
  amount: number | undefined,
  side: CalculatorSide,
  rate: number | undefined,
): number | undefined {
  if (amount === undefined || !Number.isFinite(amount) || amount < 0) {
    return undefined;
  }
  if (rate === undefined || !Number.isFinite(rate) || rate <= 0) {
    return undefined;
  }
  const result = side === "base" ? amount * rate : amount / rate;
  return Number.isFinite(result) ? result : undefined;
}

/** 12 significant digits; bounded scientific notation preserves tiny values within input limits. */
export function formatAmount(value: number | undefined, decimalSeparator: string): string {
  if (value === undefined || !Number.isFinite(value)) {
    return "";
  }
  if (value === 0) {
    return "0";
  }
  let rounded = value.toPrecision(OUTPUT_SIGNIFICANT_DIGITS);
  // Rounding near Number.MAX_VALUE can produce a decimal that parses as Infinity.
  // Keep the original shortest round-trippable representation in that case.
  if (!Number.isFinite(Number(rounded))) {
    rounded = value.toString();
  }
  const [mantissa = "", exponent = ""] = rounded.split("e");
  const trimmed = mantissa.includes(".")
    ? mantissa.replace(/0+$/u, "").replace(/\.$/u, "")
    : mantissa;
  return `${trimmed.replace(".", decimalSeparator)}${exponent === "" ? "" : `e${exponent}`}`;
}
