import { HTTPError, isErrTooManyRequests } from "./http-error.js";

const FAILURE_THRESHOLD = 5;
const RECOVERY_TIMEOUT_MS = 60_000;
const MAX_DIAGNOSTIC_LENGTH = 200;
const MAX_ERROR_DOMAIN_LENGTH = 80;

export const ERROR_MESSAGES = {
  INVALID_RESPONSE: "Exchange returned invalid data. This may be temporary.",
  NETWORK_ERROR: "Unable to connect to exchange. Check your internet connection.",
  PROVIDER_DISABLED: "Provider is temporarily disabled due to repeated failures.",
  RATE_LIMITED: "Exchange rate limit exceeded. Data will update automatically.",
  UNKNOWN_ERROR: "An unexpected error occurred while fetching price data.",
} as const;

export type ErrorCategory = keyof typeof ERROR_MESSAGES;
export type CategorizedError = Error & { category: ErrorCategory; diagnostic?: string };
export type ContextualError = Error & {
  originalError: Error;
  category?: ErrorCategory;
  diagnostic?: string;
};

export function createCategorizedError(category: ErrorCategory): CategorizedError {
  return Object.assign(new Error(ERROR_MESSAGES[category]), { category });
}

export function isCategorizedError(error: unknown): error is CategorizedError {
  return (
    error instanceof Error &&
    "category" in error &&
    typeof error.category === "string" &&
    Object.hasOwn(ERROR_MESSAGES, error.category)
  );
}

export function toError(input: unknown): Error {
  if (input instanceof Error) {
    return input;
  }
  if (typeof input === "string") {
    return new Error(input.slice(0, MAX_DIAGNOSTIC_LENGTH));
  }
  if (typeof input === "object" && input !== null) {
    // Gio/GLib failures are not consistently surfaced as native Error instances.
    // Read only primitive diagnostic fields and never invoke methods on the value.
    let messageValue: unknown;
    let domainValue: unknown;
    let codeValue: unknown;
    try {
      messageValue = Reflect.get(input, "message");
      domainValue = Reflect.get(input, "domain");
      codeValue = Reflect.get(input, "code");
    } catch {
      return new Error("Unknown error");
    }
    const message = typeof messageValue === "string" ? messageValue : "Unknown error";
    let domain: string | undefined;
    if (typeof domainValue === "string") {
      domain = domainValue.slice(0, MAX_ERROR_DOMAIN_LENGTH);
    } else if (typeof domainValue === "number" && Number.isInteger(domainValue)) {
      domain = `domain ${domainValue}`;
    }
    const code =
      typeof codeValue === "number" && Number.isInteger(codeValue) ? codeValue : undefined;
    const detail = [domain, code === undefined ? undefined : `code ${code}`]
      .filter((part): part is string => part !== undefined)
      .join(", ");
    return new Error(`${message.slice(0, MAX_DIAGNOSTIC_LENGTH)}${detail ? ` (${detail})` : ""}`);
  }
  return new Error("Unknown error");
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
  const error: ContextualError = Object.assign(new Error(ERROR_MESSAGES.UNKNOWN_ERROR), {
    originalError,
  });

  // Determine error type and message
  // Only structured HTTP failures can indicate rate limiting.
  const isRateLimit = isErrTooManyRequests(originalError);

  if (isRateLimit) {
    error.category = "RATE_LIMITED";
  } else if (originalError instanceof HTTPError) {
    error.message = originalError.format();
  } else if (originalError.message.includes("fetch") || originalError.message.includes("Network")) {
    error.category = "NETWORK_ERROR";
  } else if (originalError.message.includes("JSON") || originalError.message.includes("parse")) {
    error.category = "INVALID_RESPONSE";
  } else {
    error.category = "UNKNOWN_ERROR";
    error.diagnostic = originalError.message.slice(0, MAX_DIAGNOSTIC_LENGTH);
  }

  if (error.category !== undefined) {
    error.message = ERROR_MESSAGES[error.category];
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
  return error;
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
