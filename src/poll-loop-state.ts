import { currentFailureState, type FailureState } from "./poll-failures.js";

export function pollFailureState(
  failures: number,
  blockedUntil: number,
  rateLimitUntil: number,
  serverBlockedUntil: number,
  blockedError: Error | undefined,
): FailureState {
  return currentFailureState(
    failures,
    blockedUntil,
    rateLimitUntil,
    serverBlockedUntil,
    blockedError,
  );
}
