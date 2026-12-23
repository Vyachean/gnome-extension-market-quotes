import type { FailureState } from "./poll-failures.js";
import { resumeAfterTransportChange } from "./poll-transport.js";

interface ResumeContext {
  readonly state: FailureState;
  readonly now: number;
  readonly hasTargets: boolean;
  readonly online: boolean;
  readonly running: boolean;
  readonly checkAge: () => void;
  readonly start: () => void;
  readonly updateBlocked: (state: Pick<FailureState, "blockedUntil" | "blockedError">) => void;
}

export function resumePollLoop(context: ResumeContext): void {
  resumeAfterTransportChange(
    context.state,
    context.now,
    context.hasTargets,
    context.online,
    context.running,
    context.checkAge,
    context.start,
    context.updateBlocked,
  );
}

export function resumeCurrentPollLoop(
  state: FailureState,
  now: number,
  hasTargets: boolean,
  online: boolean,
  running: boolean,
  checkAge: () => void,
  start: () => void,
  updateBlocked: (state: Pick<FailureState, "blockedUntil" | "blockedError">) => void,
): void {
  resumePollLoop({ checkAge, hasTargets, now, online, running, start, state, updateBlocked });
}
