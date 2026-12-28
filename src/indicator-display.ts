import { HTTPError } from "./http-error.js";
import { isCategorizedError, type CategorizedError } from "./api-service-utils.js";

const DATE_LENGTH = 10;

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

/** Derive the primary status from data and request state without treating age as failure. */
export function quoteStatus(state: QuotePresentation, gettext: (text: string) => string): string {
  if (!state.hasRate) {
    if (state.refresh === "offline") {
      return gettext("Offline; updates resume when connected");
    }
    if (state.refresh === "loading") {
      return gettext("Refreshing quote");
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
  pair: string,
  state: QuotePresentation,
  receipt: Date | undefined,
  observedAt: Date | undefined,
  error: unknown,
  gettext: (text: string) => string,
): string {
  let text = `${provider} · ${pair}\n${quoteStatus(state, gettext)}`;
  if (receipt !== undefined) {
    text += `\n${gettext("Last received quote")}: ${receipt.toLocaleString()}`;
  }
  if (observedAt !== undefined) {
    text += `\n${gettext("Reference rate date")}: ${observedAt.toISOString().slice(0, DATE_LENGTH)}`;
  }
  if (error !== undefined) {
    text += `\n${formatStatusError(error, gettext).slice(0, MAX_ERROR_LENGTH)}`;
  }
  return text;
}
