import { HTTPError } from "./http-error.js";
import { isCategorizedError, type CategorizedError } from "./api-service-utils.js";

const DATE_LENGTH = 10;
const MINUTE_MS = 60_000;
const MINUTES_PER_HOUR = 60;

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
  readonly refresh: "queued" | "cooldown" | "loading" | "offline" | "idle";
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
  if (state.refresh === "loading") {
    return gettext("Last known rate · refreshing");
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

export function formatQuotePopup(
  provider: string,
  state: QuotePresentation,
  receipt: Date | undefined,
  observedAt: Date | undefined,
  error: unknown,
  gettext: (text: string) => string,
  schedule?: SchedulePresentation,
  now = Date.now(),
): string {
  let text = `${provider}\n${quoteStatus(state, gettext)}`;
  if (receipt !== undefined) {
    const elapsed = Math.max(0, now - receipt.getTime());
    const minutes = Math.floor(elapsed / MINUTE_MS);
    let age = `${minutes} min`;
    if (minutes >= MINUTES_PER_HOUR) {
      age = `${Math.floor(minutes / MINUTES_PER_HOUR)} h ${minutes % MINUTES_PER_HOUR} min`;
    }
    text += `\n${gettext("Last successful update")}: ${age} ${gettext("ago")}`;
  }
  if (schedule !== undefined) {
    if (schedule.online) {
      const wait = Math.max(
        schedule.dueIn,
        schedule.deadlineIn,
        schedule.inFlight ? schedule.cadence : 0,
      );
      const minutes = Math.ceil(wait / MINUTE_MS);
      let estimate: string;
      if (minutes < 1) {
        estimate = gettext("less than a minute");
      } else if (minutes < MINUTES_PER_HOUR) {
        estimate = `${minutes} ${gettext("min")}`;
      } else {
        estimate = `${Math.floor(minutes / MINUTES_PER_HOUR)} h ${minutes % MINUTES_PER_HOUR} min`;
      }
      text += `\n${gettext("Estimated next update")}: ${estimate}`;
    } else {
      text += `\n${gettext("Next update")}: ${gettext("when connected")}`;
    }
  }
  if (observedAt !== undefined) {
    text += `\n${gettext("Reference rate date")}: ${observedAt.toISOString().slice(0, DATE_LENGTH)}`;
  }
  if (error !== undefined) {
    text += `\n${formatStatusError(error, gettext).slice(0, MAX_ERROR_LENGTH)}`;
  }
  return text;
}
