import { HTTPError } from "./http-error.js";
import { isCategorizedError, type CategorizedError } from "./api-service-utils.js";

const DATE_LENGTH = 10;
const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;

function duration(
  milliseconds: number,
  gettext: (text: string) => string,
  estimate = false,
): string {
  if (!estimate && milliseconds < MINUTE_MS) {
    return gettext("less than a minute");
  }
  const minutes = estimate
    ? Math.max(1, Math.ceil(milliseconds / MINUTE_MS))
    : Math.floor(milliseconds / MINUTE_MS);
  if (minutes < MINUTES_PER_HOUR) {
    if (minutes === 1) {
      return gettext("%d minute").replace("%d", "1");
    }
    return gettext("%d minutes").replace("%d", String(minutes));
  }
  const hours = Math.floor(minutes / MINUTES_PER_HOUR);
  const remaining = minutes % MINUTES_PER_HOUR;
  return remaining === 0
    ? gettext("%d hours").replace("%d", String(hours))
    : gettext("%d hours and %d minutes")
        .replace("%d", String(hours))
        .replace("%d", String(remaining));
}

export const symbols = {
  down: "▼",
  error: "⚠",
  refresh: "⟳",
  unchanged: " ",
  up: "▲",
};

export interface QuotePresentation {
  readonly hasRate: boolean;
  readonly stale: boolean;
  readonly hasError: boolean;
  readonly refresh: "queued" | "waiting" | "cooldown" | "loading" | "offline" | "idle";
}
export interface SchedulePresentation {
  readonly online: boolean;
  readonly cadence: number;
  readonly dueIn: number;
  readonly deadlineIn: number;
  readonly cooldownIn: number;
  readonly queued: boolean;
  readonly inFlight: boolean;
  readonly restored: boolean;
  readonly receiptAge?: number | undefined;
  readonly waiting?: boolean;
}

/** Derive the primary status from data and request state without treating age as failure. */
export function quoteStatus(state: QuotePresentation, gettext: (text: string) => string): string {
  if (!state.hasRate) {
    if (state.refresh === "offline") {
      return gettext("Offline; updates resume when connected");
    }
    if (state.refresh === "loading") {
      return gettext("Refreshing quote");
    }
    if (state.refresh === "cooldown") {
      return gettext("Waiting for provider cooldown");
    }
    if (state.refresh === "queued") {
      return gettext("Refresh queued");
    }
    if (state.refresh === "waiting") {
      return gettext("Waiting for another quote request");
    }
    if (state.hasError) {
      return gettext("No valid rate; conversion unavailable");
    }
    return gettext("Waiting for first quote");
  }
  if (state.refresh === "offline") {
    return gettext("Last known rate · updates resume when connected");
  }
  if (state.refresh === "cooldown") {
    return gettext("Last known rate · waiting for provider cooldown");
  }
  if (state.refresh === "queued") {
    return gettext("Last known rate · refresh queued");
  }
  if (state.refresh === "waiting") {
    return gettext("Last known rate · waiting for update");
  }
  if (state.refresh === "loading") {
    return gettext("Last known rate · updating now");
  }
  if (state.hasError) {
    return gettext("Last known rate · couldn't update; will retry automatically");
  }
  if (state.stale) {
    return gettext("Last known rate · update delayed");
  }
  return gettext("Rate is current");
}

export const MAX_ERROR_LENGTH = 512;

export function direction(previous: number, current: number): string {
  if (previous > current) {
    return symbols.down;
  }
  if (previous < current) {
    return symbols.up;
  }
  return symbols.unchanged;
}

export function formatCategorizedError(
  error: CategorizedError,
  gettext: (text: string) => string,
): string {
  const translations = {
    INVALID_RESPONSE: gettext("Exchange returned invalid data. This may be temporary."),
    NETWORK_ERROR: gettext("Unable to connect to exchange. Check your internet connection."),
    PROVIDER_DISABLED: gettext("Provider is temporarily disabled due to repeated failures."),
    RATE_LIMITED: gettext("Exchange rate limit exceeded. Data will update automatically."),
    UNKNOWN_ERROR: gettext("An unexpected error occurred while fetching price data."),
  };
  let message = translations[error.category];
  if (error.diagnostic !== undefined && error.diagnostic !== "") {
    message += `\n${gettext("Details")}: ${error.diagnostic}`;
  }
  return message;
}

export function formatStatusError(error: unknown, gettext: (text: string) => string): string {
  if (error instanceof HTTPError) {
    return error.format("\n\n");
  }
  if (isCategorizedError(error)) {
    return formatCategorizedError(error, gettext);
  }
  return error instanceof Error ? error.message : gettext("Unknown error");
}

function hasUnknownDueSchedule(schedule: SchedulePresentation | undefined): boolean {
  return (
    schedule !== undefined &&
    schedule.online &&
    !schedule.inFlight &&
    !schedule.queued &&
    schedule.waiting !== true &&
    schedule.dueIn <= 0 &&
    schedule.deadlineIn <= 0 &&
    schedule.cooldownIn <= 0
  );
}

function healthyTiming(
  age: string | undefined,
  schedule: SchedulePresentation | undefined,
  gettext: (text: string) => string,
): string {
  const updated = age === undefined ? "" : gettext("Updated %s ago").replace("%s", age);
  if (
    schedule === undefined ||
    !schedule.online ||
    schedule.inFlight ||
    schedule.queued ||
    schedule.waiting === true
  ) {
    return updated;
  }
  const wait = Math.max(schedule.dueIn, schedule.deadlineIn, schedule.cooldownIn);
  if (wait <= 0) {
    return updated;
  }
  const next = duration(wait, gettext, true);
  return age === undefined
    ? gettext("Next attempt ≥%s").replace("%s", next)
    : gettext("Updated %s ago · Next attempt ≥%s").replace("%s", age).replace("%s", next);
}

function scheduleTiming(schedule: SchedulePresentation, gettext: (text: string) => string): string {
  if (!schedule.online) {
    return "";
  }
  if (schedule.inFlight || schedule.queued || schedule.waiting === true) {
    return "";
  }
  const wait = Math.max(schedule.dueIn, schedule.deadlineIn, schedule.cooldownIn);
  return wait > 0 ? gettext("Next attempt ≥%s").replace("%s", duration(wait, gettext, true)) : "";
}

export function formatQuotePopup(
  provider: string,
  state: QuotePresentation,
  receipt: Date | undefined,
  _observedAt: Date | undefined,
  _error: unknown,
  gettext: (text: string) => string,
  schedule?: SchedulePresentation,
  now = Date.now(),
): string {
  const primaryState: QuotePresentation = hasUnknownDueSchedule(schedule)
    ? {
        hasError: state.hasError,
        hasRate: state.hasRate,
        refresh: "waiting",
        stale: state.stale,
      }
    : state;
  const status = quoteStatus(primaryState, gettext);
  let text = provider;
  const healthy =
    state.hasRate &&
    !state.stale &&
    !state.hasError &&
    state.refresh === "idle" &&
    !hasUnknownDueSchedule(schedule);
  const age =
    receipt === undefined
      ? undefined
      : duration(Math.max(0, schedule?.receiptAge ?? now - receipt.getTime()), gettext);
  text += healthy
    ? `\n${healthyTiming(age, schedule, gettext)}`
    : `\n${status}${age === undefined ? "" : `\n${gettext("Updated %s ago").replace("%s", age)}`}`;
  if (!healthy && schedule !== undefined) {
    const timing = scheduleTiming(schedule, gettext);
    if (timing !== "") {
      text += `\n${timing}`;
    }
  }
  return text;
}

export function formatQuotePopupDetails(
  receipt: Date | undefined,
  observedAt: Date | undefined,
  error: unknown,
  gettext: (text: string) => string,
): string[] {
  const details: string[] = [];
  if (receipt !== undefined) {
    details.push(`${gettext("Receipt time")}: ${receipt.toLocaleString()}`);
  }
  if (observedAt !== undefined) {
    details.push(
      `${gettext("Reference rate date")}: ${observedAt.toISOString().slice(0, DATE_LENGTH)}`,
    );
  }
  if (error !== undefined) {
    details.push(formatStatusError(error, gettext).slice(0, MAX_ERROR_LENGTH));
  }
  return details;
}
