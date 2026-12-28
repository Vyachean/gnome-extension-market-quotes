import type { BaseProvider } from "./providers/index.js";

export interface PriceData {
  readonly date: Date;
  /** Provider source observation time; transport receipt remains in date. */
  readonly observedAt?: Date;
  readonly value: number;
}

export interface Subscriber {
  readonly options: BaseProvider.Options;
  readonly onUpdateStart: () => void;
  readonly onUpdateStale?: () => void;
  readonly onUpdateError: (error: Error, opts?: { ticker: BaseProvider.Ticker }) => void;
  readonly onUpdatePriceData: (priceData: PriceData[]) => void;
  readonly onRefreshQueued?: (
    state: "queued" | "cooldown" | "loading" | "offline" | "idle",
  ) => void;
  readonly onScheduleChanged?: () => void;
}

/** Provider-level failure and cooldown deadlines on the monotonic clock. */
export interface FailureState {
  readonly failures: number;
  readonly blockedUntil: number;
  readonly rateLimitUntil: number;
  readonly serverBlockedUntil: number;
  readonly blockedError: Error | undefined;
}

export interface Target {
  readonly key: string;
  readonly ticker: BaseProvider.Ticker;
  readonly url: string;
  /** Effective requested cadence, bounded below by the provider's interval. */
  interval: number;
  readonly subscribers: Subscriber[];
}
