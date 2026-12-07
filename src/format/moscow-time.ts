export const SATOSHIS_PER_BITCOIN = 100_000_000;
const SECONDS_DIGITS = 2;
const MINIMUM_DIGITS = 3;
const segments = ["🯰", "🯱", "🯲", "🯳", "🯴", "🯵", "🯶", "🯷", "🯸", "🯹"];

function getSegmentChar(value: number): string {
  const segment = segments[value];
  if (segment !== undefined) {
    return segment;
  }
  throw new Error("invalid input");
}

export function toSegmentStr(text: string): string {
  return text.replaceAll(/[0-9]/gu, (digit) => getSegmentChar(Number(digit)));
}

export function getMoscowTime(value: number | undefined): string {
  if (value === undefined || !Number.isFinite(value) || value <= 0) {
    return "--:--";
  }
  const satoshis = SATOSHIS_PER_BITCOIN / value;
  if (!Number.isFinite(satoshis)) {
    return "--:--";
  }
  const digits = satoshis.toFixed(0);
  if (!/^\d+$/u.test(digits)) {
    return "--:--";
  }
  const padded = digits.padStart(MINIMUM_DIGITS, "0");
  return `${padded.slice(0, -SECONDS_DIGITS)}:${padded.slice(-SECONDS_DIGITS)}`;
}
