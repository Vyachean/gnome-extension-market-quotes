import { ERROR_MESSAGES, type CircuitBreaker } from "./api-service-utils.js";
import { HTTPError, isErrTooManyRequests, isPairRequestError } from "./http-error.js";
import { retryDelay } from "./retry-policy.js";
import * as PollConstants from "./poll-constants.js";

export interface FailureState {
  readonly failures: number;
  readonly blockedUntil: number;
  readonly rateLimitUntil: number;
  readonly serverBlockedUntil: number;
  readonly blockedError: Error | undefined;
}

export function updateFailureState(
  error: unknown,
  state: FailureState,
  breaker: CircuitBreaker,
  now: number,
  interval: number,
): { readonly state: FailureState; readonly blocked: Error | undefined } {
  const next: FailureState = {
    blockedError: state.blockedError,
    blockedUntil: state.blockedUntil,
    failures: state.failures,
    rateLimitUntil: state.rateLimitUntil,
    serverBlockedUntil: state.serverBlockedUntil,
  };
  if (isPairRequestError(error)) {
    const recovered: FailureState = {
      blockedError: undefined,
      blockedUntil: 0,
      failures: 0,
      rateLimitUntil: 0,
      serverBlockedUntil: next.serverBlockedUntil,
    };
    breaker.recordSuccess();
    return { blocked: undefined, state: recovered };
  }
  const {
    failures: previousFailures,
    rateLimitUntil: previousRateLimitUntil,
    serverBlockedUntil: previousServerBlockedUntil,
  } = next;
  const failures = previousFailures + 1;
  const rateLimited = isErrTooManyRequests(error);
  if (!rateLimited) {
    breaker.recordFailure();
  }
  const open = breaker.isOpen();
  const delay = retryDelay(failures, undefined, Math.random());
  const blockedUntil = now + Math.max(delay, open ? PollConstants.CIRCUIT_RECOVERY_MS : interval);
  let serverBlockedUntil = previousServerBlockedUntil;
  if (error instanceof HTTPError && error.retryAfterMs !== undefined) {
    serverBlockedUntil = Math.max(serverBlockedUntil, now + error.retryAfterMs);
  }
  let rateLimitUntil = previousRateLimitUntil;
  if (rateLimited) {
    rateLimitUntil = Math.max(rateLimitUntil, blockedUntil, serverBlockedUntil);
  }
  const blocked =
    rateLimited || open
      ? new Error(rateLimited ? ERROR_MESSAGES.RATE_LIMITED : ERROR_MESSAGES.PROVIDER_DISABLED)
      : undefined;
  return {
    blocked,
    state: {
      blockedError: blocked ?? next.blockedError,
      blockedUntil,
      failures,
      rateLimitUntil,
      serverBlockedUntil,
    },
  };
}
