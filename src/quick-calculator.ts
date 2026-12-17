export type CalculatorSide = "base" | "quote";

export const MAX_AMOUNT_LENGTH = 64;
const OUTPUT_SIGNIFICANT_DIGITS = 12;

export function parseAmount(text: string, decimalSeparator: string): number | undefined {
  if (text.length === 0 || text.length > MAX_AMOUNT_LENGTH || decimalSeparator.length !== 1) {
    return undefined;
  }
  // A single locale decimal mark is accepted; grouping and signs are deliberately rejected.
  const normalized = text.replace(decimalSeparator, ".");
  if (!/^(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/u.test(normalized)) {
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

/** 12 significant digits; exponential notation retains representable small crypto values. */
export function formatAmount(value: number | undefined, decimalSeparator: string): string {
  if (value === undefined || !Number.isFinite(value)) {
    return "";
  }
  if (value === 0) {
    return "0";
  }
  return value
    .toPrecision(OUTPUT_SIGNIFICANT_DIGITS)
    .replace(/(?:\.0+|(?:(?<fraction>\.\d*?)0+))(?<exponent>e|$)/u, "$<fraction>$<exponent>")
    .replace(".", decimalSeparator);
}
