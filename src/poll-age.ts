import type { QuoteHistory } from "./quote-history.js";
import type { Target } from "./poll-types.js";
import { checkAge } from "./poll-timers.js";
import { timeoutRemove } from "./timeouts.js";

export class PollAgeTimer {
  private source: number | undefined;
  public update(
    targets: readonly Target[],
    history: QuoteHistory,
    now: number,
    interval: number,
    expired: () => void,
  ): void {
    this.source = checkAge(targets, history, now, interval, this.source, expired);
  }
  public clear(): void {
    timeoutRemove(this.source);
    this.source = undefined;
  }
}
