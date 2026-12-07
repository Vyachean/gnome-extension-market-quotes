interface Request {
  readonly host: string;
  readonly time: number;
}

/** A rolling host budget, using a caller-provided monotonic clock. */
export class RateLimiter {
  private requests: Request[] = [];
  private readonly period: number;
  private readonly limit: number;

  public constructor(period: number, limit: number) {
    this.period = period;
    this.limit = limit;
  }

  public rateLimit(host: string, now: number): boolean {
    const cutoff = now - this.period;
    this.requests = this.requests.filter((request) => request.time > cutoff);
    const count = this.requests.filter((request) => request.host === host).length;
    if (count >= this.limit) {
      return true;
    }
    this.requests.push({ host, time: now });
    return false;
  }

  public clear(): void {
    this.requests = [];
  }
}
