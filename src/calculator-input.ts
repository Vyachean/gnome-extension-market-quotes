import { AMOUNT_EXPONENT_DIGITS, AMOUNT_MANTISSA, MAX_AMOUNT_LENGTH } from "./quick-calculator.js";

// The incomplete alternatives are the prefixes of the complete grammar.
const DRAFT_PATTERN = new RegExp(
  `^(?:|\\.|${AMOUNT_MANTISSA}(?:e[+-]?(?:${AMOUNT_EXPONENT_DIGITS})?)?)$`,
  "iu",
);

export function isValidAmountDraft(text: string, decimalSeparator: string): boolean {
  if (text.length > MAX_AMOUNT_LENGTH || decimalSeparator.length !== 1) {
    return false;
  }
  if (decimalSeparator !== "." && text.includes(".")) {
    return false;
  }
  const normalized = decimalSeparator === "." ? text : text.replace(decimalSeparator, ".");
  return DRAFT_PATTERN.test(normalized);
}
