/** Retain only bounded diagnostic information, never a live Soup message. */
export class HTTPError extends Error {
  public readonly statusCode: number;

  public constructor(message: string, statusCode: number) {
    super(message);
    this.name = "HTTPError";
    this.statusCode = statusCode;
  }

  public format(separator = " "): string {
    return [this.message, `HTTP ${this.statusCode}`].join(separator);
  }
}

export const STATUS_TOO_MANY_REQUESTS = 429;

export function isErrTooManyRequests(error: unknown): error is HTTPError {
  return error instanceof HTTPError && error.statusCode === STATUS_TOO_MANY_REQUESTS;
}
