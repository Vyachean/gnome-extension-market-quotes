import { ERROR_MESSAGES } from "./api-service-utils.js";
import type { CircuitBreaker } from "./api-service-utils.js";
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
  const next = Object.assign({}, state);
  if (isPairRequestError(error)) {
    const recovered: FailureState = Object.assign({}, next, {
      failures: 0,
      blockedUntil: 0,
      rateLimitUntil: 0,
      blockedError: undefined,
    });
    breaker.recordSuccess();
    return { state: recovered, blocked: undefined };
  }
  const failures = next.failures + 1;
  const rateLimited = isErrTooManyRequests(error);
  if (!rateLimited) {
    breaker.recordFailure();
  }
  const open = breaker.isOpen();
  const delay = retryDelay(failures, undefined, Math.random());
  const blockedUntil = now + Math.max(delay, open ? PollConstants.CIRCUIT_RECOVERY_MS : interval);
  let serverBlockedUntil = next.serverBlockedUntil;
  if (error instanceof HTTPError && error.retryAfterMs !== undefined) {
    serverBlockedUntil = Math.max(serverBlockedUntil, now + error.retryAfterMs);
  }
  let rateLimitUntil = next.rateLimitUntil;
  if (rateLimited) {
    rateLimitUntil = Math.max(rateLimitUntil, blockedUntil, serverBlockedUntil);
  }
  const blocked =
    rateLimited || open
      ? new Error(rateLimited ? ERROR_MESSAGES.RATE_LIMITED : ERROR_MESSAGES.PROVIDER_DISABLED)
      : undefined;
  return {
    state: {
      failures,
      blockedUntil,
      rateLimitUntil,
      serverBlockedUntil,
      blockedError: blocked ?? next.blockedError,
    },
    blocked,
  };
}
