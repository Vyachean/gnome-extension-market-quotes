import {
  createContextualError,
  isCategorizedError,
  type CircuitBreaker,
} from "./api-service-utils.js";
import type { BaseProvider } from "./providers/index.js";
import type { QuoteHistory } from "./quote-history.js";
import type { Target } from "./poll-types.js";
import { updateFailureState, type FailureState } from "./poll-failures.js";
import { targetsForUrl } from "./poll-targets.js";
import type { RefreshQueue } from "./refresh-queue.js";

export function reportTransportFailure(
  url: string,
  error: unknown,
  provider: BaseProvider.Api,
  targets: readonly Target[],
  history: QuoteHistory,
  breaker: CircuitBreaker,
  now: number,
  interval: number,
  state: FailureState,
  setState: (next: FailureState) => void,
  reportAll: (error: Error) => void,
): void {
  const result = updateFailureState(error, state, breaker, now, interval);
  setState(result.state);
  if (result.blocked !== undefined) {
    reportAll(result.blocked);
    return;
  }
  for (const target of targetsForUrl(targets, url)) {
    history.reportError(target, createContextualError(error, { provider, ticker: target.ticker }));
  }
}

export function reportTransportError(
  url: string,
  error: unknown,
  provider: BaseProvider.Api,
  targets: readonly Target[],
  history: QuoteHistory,
  breaker: CircuitBreaker,
  now: number,
  interval: number,
  state: FailureState,
  setState: (next: FailureState) => void,
  reportAll: (error: Error) => void,
  intents: Set<string>,
  queue: RefreshQueue,
): void {
  intents.delete(url);
  queue.delete(url);
  reportTransportFailure(
    url,
    error,
    provider,
    targets,
    history,
    breaker,
    now,
    interval,
    state,
    setState,
    reportAll,
  );
}

export function canResume(state: FailureState, now: number): boolean {
  return state.rateLimitUntil <= now && state.serverBlockedUntil <= now;
}

export function transportDeadlines(
  nextAllowed: number,
  blockedUntil: number,
  rateLimitUntil: number,
  serverBlockedUntil: number,
): readonly number[] {
  return [nextAllowed, blockedUntil, rateLimitUntil, serverBlockedUntil];
}

export function preserveRateLimit(state: FailureState): boolean {
  return isCategorizedError(state.blockedError) && state.blockedError.category === "RATE_LIMITED";
}

export function resumeTransport(state: FailureState, now: number): FailureState {
  return {
    blockedError: canResume(state, now) ? undefined : state.blockedError,
    blockedUntil: preserveRateLimit(state) ? state.blockedUntil : 0,
    failures: state.failures,
    rateLimitUntil: state.rateLimitUntil,
    serverBlockedUntil: state.serverBlockedUntil,
  };
}

export function reconcileTransport(
  state: FailureState,
  now: number,
  hasTargets: boolean,
  online: boolean,
  hasCancellable: boolean,
  checkAge: () => void,
  schedule: () => void,
): FailureState {
  const next = resumeTransport(state, now);
  if (hasTargets) {
    checkAge();
  }
  if (online && hasTargets && !hasCancellable) {
    schedule();
  }
  return next;
}

export function resumeAfterTransportChange(
  state: FailureState,
  now: number,
  hasTargets: boolean,
  online: boolean,
  hasCancellable: boolean,
  checkAge: () => void,
  schedule: () => void,
  setState: (next: FailureState) => void,
): void {
  setState(reconcileTransport(state, now, hasTargets, online, hasCancellable, checkAge, schedule));
}
