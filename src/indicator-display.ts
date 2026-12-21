import { HTTPError } from "./http-error.js";
import { isCategorizedError, type CategorizedError } from "./api-service-utils.js";

export const symbols = {
  down: "▼",
  error: "⚠",
  refresh: "⟳",
  unchanged: " ",
  up: "▲",
};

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
