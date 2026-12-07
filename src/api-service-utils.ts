import { HTTPError, isErrTooManyRequests } from "./http-error.js";

const FAILURE_THRESHOLD = 5;
const RECOVERY_TIMEOUT_MS = 60_000;
const MAX_DIAGNOSTIC_LENGTH = 200;

export const ERROR_MESSAGES = {
  INVALID_RESPONSE: "Exchange returned invalid data. This may be temporary.",
  NETWORK_ERROR: "Unable to connect to exchange. Check your internet connection.",
  PROVIDER_DISABLED: "Provider is temporarily disabled due to repeated failures.",
  RATE_LIMITED: "Exchange rate limit exceeded. Data will update automatically.",
  UNKNOWN_ERROR: "An unexpected error occurred while fetching price data.",
} as const;

export type ContextualError = Error & { originalError: Error };

export function toError(input: unknown): Error {
  return input instanceof Error
    ? input
    : new Error(typeof input === "string" ? input : "Unknown error");
}

export function createContextualError(
  input: unknown,
  context?: {
    url?: string;
    ticker?: { base: string; quote: string };
    provider?: { apiName: string };
  },
): ContextualError {
  const originalError = toError(input);
  const error = new Error(ERROR_MESSAGES.UNKNOWN_ERROR);

  // Determine error type and message
  // Only structured HTTP failures can indicate rate limiting.
  const isRateLimit = isErrTooManyRequests(originalError);

  if (isRateLimit) {
    error.message = ERROR_MESSAGES.RATE_LIMITED;
  } else if (originalError instanceof HTTPError) {
    error.message = originalError.format();
  } else if (originalError.message.includes("fetch") || originalError.message.includes("Network")) {
    error.message = ERROR_MESSAGES.NETWORK_ERROR;
  } else if (originalError.message.includes("JSON") || originalError.message.includes("parse")) {
    error.message = ERROR_MESSAGES.INVALID_RESPONSE;
  } else {
    error.message = `${ERROR_MESSAGES.UNKNOWN_ERROR} ${originalError.message.slice(0, MAX_DIAGNOSTIC_LENGTH)}`;
  }

  // Add context information
  const contextParts: string[] = [];
  if (context?.provider) {
    contextParts.push(`Provider: ${context.provider.apiName}`);
  }
  if (context?.ticker) {
    contextParts.push(`Pair: ${context.ticker.base}/${context.ticker.quote}`);
  }
  if (context?.url !== undefined) {
    contextParts.push(`URL: ${context.url}`);
  }

  if (contextParts.length > 0) {
    error.message += ` (${contextParts.join(", ")})`;
  }

  // Preserve original error for debugging
  return Object.assign(error, { originalError });
}

export class CircuitBreaker {
  private failures = 0;
  private lastFailureTime = 0;
  private state: "CLOSED" | "OPEN" | "HALF_OPEN" = "CLOSED";
  private readonly now: () => number;

  public constructor(now: () => number = Date.now) {
    this.now = now;
  }

  public isOpen(): boolean {
    if (this.state === "OPEN") {
      // Check if we should transition to HALF_OPEN
      if (this.now() - this.lastFailureTime >= RECOVERY_TIMEOUT_MS) {
        this.state = "HALF_OPEN";
        return false;
      }
      return true;
    }
    return false;
  }

  public recordSuccess(): void {
    this.failures = 0;
    this.lastFailureTime = 0;
    this.state = "CLOSED";
  }

  public recordFailure(): void {
    this.failures += 1;
    this.lastFailureTime = this.now();

    if (this.failures >= FAILURE_THRESHOLD) {
      this.state = "OPEN";
    }
  }

  public getState(): string {
    return this.state;
  }
}
