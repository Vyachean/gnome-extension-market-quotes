import * as Intervals from "../intervals.js";

export const CADENCE_UNITS = [
  { label: "seconds", seconds: 1 },
  { label: "minutes", seconds: 60 },
  { label: "hours", seconds: 3600 },
  { label: "days", seconds: 86_400 },
] as const;

export function parseCadenceAmount(text: string, unitIndex: number): number | undefined {
  const unit = CADENCE_UNITS[unitIndex];
  if (unit === undefined || !/^[0-9]+$/u.test(text)) {
    return undefined;
  }
  const amount = Number(text);
  const seconds = amount * unit.seconds;
  return Number.isSafeInteger(seconds) &&
    seconds >= Intervals.MINIMUM_INTERVAL_SECONDS &&
    seconds <= Intervals.MAXIMUM_INTERVAL_SECONDS
    ? seconds
    : undefined;
}

export function convertCadenceAmount(seconds: number, unitIndex: number): string | undefined {
  const unit = CADENCE_UNITS[unitIndex];
  return unit !== undefined && Number.isSafeInteger(seconds) && seconds % unit.seconds === 0
    ? String(seconds / unit.seconds)
    : undefined;
}

export function chosenCadenceUnit(seconds: number): number {
  for (let index = CADENCE_UNITS.length - 1; index >= 0; index -= 1) {
    const unit = CADENCE_UNITS[index];
    if (unit !== undefined && seconds % unit.seconds === 0) {
      return index;
    }
  }
  return 0;
}
