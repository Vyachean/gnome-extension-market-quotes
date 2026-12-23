import type { BaseProvider } from "./providers/index.js";
import type { QuoteHistory } from "./quote-history.js";
import type { Target } from "./poll-types.js";
import type { RefreshQueue } from "./refresh-queue.js";
import type { CircuitBreaker } from "./api-service-utils.js";
import { reportTransportError } from "./poll-transport.js";
import type { FailureState } from "./poll-failures.js";

interface PollErrorContext {
  readonly url: string;
  readonly error: unknown;
  readonly provider: BaseProvider.Api;
  readonly targets: readonly Target[];
  readonly history: QuoteHistory;
  readonly breaker: CircuitBreaker;
  readonly now: number;
  readonly interval: number;
  readonly state: FailureState;
  readonly setState: (state: FailureState) => void;
  readonly reportAll: (error: Error) => void;
  readonly intents: Set<string>;
  readonly queue: RefreshQueue;
}

export function handlePollError(context: PollErrorContext): void {
  reportTransportError(
    context.url,
    context.error,
    context.provider,
    context.targets,
    context.history,
    context.breaker,
    context.now,
    context.interval,
    context.state,
    context.setState,
    context.reportAll,
    context.intents,
    context.queue,
  );
}
