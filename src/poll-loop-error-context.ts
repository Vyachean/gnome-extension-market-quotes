import { handlePollError } from "./poll-loop-error.js";
import type { BaseProvider } from "./providers/index.js";
import type { QuoteHistory } from "./quote-history.js";
import type { Target } from "./poll-types.js";
import type { RefreshQueue } from "./refresh-queue.js";
import type { CircuitBreaker } from "./api-service-utils.js";
import type { FailureState } from "./poll-failures.js";

export function reportPollError(
  url: string,
  error: unknown,
  provider: BaseProvider.Api,
  targets: readonly Target[],
  history: QuoteHistory,
  breaker: CircuitBreaker,
  interval: number,
  state: FailureState,
  setState: (state: FailureState) => void,
  reportAll: (error: Error) => void,
  intents: Set<string>,
  queue: RefreshQueue,
  now: number,
): void {
  handlePollError({
    breaker,
    error,
    history,
    intents,
    interval,
    now,
    provider,
    queue,
    reportAll,
    setState,
    state,
    targets,
    url,
  });
}
