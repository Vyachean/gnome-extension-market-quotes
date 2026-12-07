/** Retain only bounded diagnostic information, never a live Soup message. */
export class HTTPError extends Error {
  public readonly statusCode: number;

  public readonly retryAfterMs: number | undefined;

  public constructor(message: string, statusCode: number, retryAfterMs?: number) {
    super(message);
    this.name = "HTTPError";
    this.statusCode = statusCode;
    this.retryAfterMs = retryAfterMs;
  }

  public format(separator = " "): string {
    return [this.message, `HTTP ${this.statusCode}`].join(separator);
  }
}

export const STATUS_TOO_MANY_REQUESTS = 429;

export function isErrTooManyRequests(error: unknown): error is HTTPError {
  return error instanceof HTTPError && error.statusCode === STATUS_TOO_MANY_REQUESTS;
}

// These client errors describe a request/market, not the provider's availability.
const STATUS_BAD_REQUEST = 400;
const STATUS_NOT_FOUND = 404;
const STATUS_GONE = 410;
const STATUS_UNPROCESSABLE_CONTENT = 422;
const PAIR_ERROR_STATUSES = new Set([
  STATUS_BAD_REQUEST,
  STATUS_NOT_FOUND,
  STATUS_GONE,
  STATUS_UNPROCESSABLE_CONTENT,
]);

export function isPairRequestError(error: unknown): boolean {
  return error instanceof HTTPError && PAIR_ERROR_STATUSES.has(error.statusCode);
}
