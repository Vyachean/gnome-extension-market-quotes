import type Gio from "gi://Gio";
import type { Target } from "./poll-types.js";
import type { RefreshQueue } from "./refresh-queue.js";
import { effectiveCadence, nextUrl, startUpdates } from "./poll-targets.js";

export interface PollRunner {
  readonly cancellable: () => Gio.Cancellable | undefined;
  readonly request: (
    url: string,
    options: { cancellable: Gio.Cancellable; userAgent: string },
  ) => Promise<unknown>;
  readonly targets: () => readonly Target[];
  readonly attempts: Map<string, number>;
  readonly due: Map<string, number>;
  readonly completed: Map<string, number>;
  readonly restoredAttemptBasis: Map<string, number>;
  readonly restoredIdentities?: Set<string>;
  readonly queue: RefreshQueue;
  readonly now: () => number;
  readonly deadlines: () => readonly number[];
  readonly interval: number;
  readonly breakerOpen: () => boolean;
  readonly userAgent: () => string;
  readonly receive: (url: string, data: unknown) => void;
  readonly fail: (url: string, error: unknown) => void;
  readonly setActiveUrl: (url: string | undefined) => void;
  readonly setNextAllowed: (time: number) => void;
  readonly schedule: (cancellable: Gio.Cancellable) => void;
  readonly scheduleChanged?: () => void;
  /**
   * Persist the attempt and pacing before network I/O when a checkpoint is wired. The owner
   * reports write failures itself; the hook never rejects.
   */
  readonly beforeRequest?: ((url: string) => Promise<void>) | undefined;
  readonly afterRequest?: (() => Promise<void>) | undefined;
}

function clearRestoredIdentities(runner: PollRunner, url: string): void {
  const identities = runner.restoredIdentities;
  if (identities === undefined) {
    return;
  }
  for (const identity of identities) {
    if (identity.startsWith(`${url}\n`)) {
      identities.delete(identity);
    }
  }
}

export async function runPoll(cancellable: Gio.Cancellable, runner: PollRunner): Promise<void> {
  let requested = false;
  try {
    if (runner.cancellable() !== cancellable) {
      return;
    }
    const now = runner.now();
    if (runner.deadlines().some((deadline) => deadline > now)) {
      return;
    }
    if (runner.breakerOpen()) {
      runner.setNextAllowed(now + runner.interval);
      return;
    }
    const ordinary = nextUrl(runner.targets(), runner.attempts, runner.due, now);
    const url = runner.queue.take(ordinary);
    if (url === undefined) {
      return;
    }
    runner.attempts.set(url, now);
    runner.setActiveUrl(url);
    runner.setNextAllowed(now + runner.interval);
    startUpdates(runner.targets(), url);
    // Without a checkpoint hook the request is issued in the same turn, as before persistence.
    if (runner.beforeRequest !== undefined) {
      await runner.beforeRequest(url);
    }
    if (runner.cancellable() !== cancellable) {
      return;
    }
    if (!runner.targets().some((target) => target.url === url)) {
      return;
    }
    try {
      requested = true;
      const data = await runner.request(url, { cancellable, userAgent: runner.userAgent() });
      if (runner.cancellable() === cancellable) {
        runner.receive(url, data);
      }
    } catch (error: unknown) {
      if (runner.cancellable() === cancellable) {
        runner.fail(url, error);
      }
    } finally {
      if (runner.cancellable() === cancellable) {
        runner.setActiveUrl(undefined);
        const completed = runner.now();
        runner.setNextAllowed(completed + runner.interval);
        runner.completed.set(url, completed);
        runner.restoredAttemptBasis.delete(url);
        clearRestoredIdentities(runner, url);
        runner.due.set(
          url,
          completed + (effectiveCadence(runner.targets()).get(url) ?? runner.interval),
        );
      }
    }
  } finally {
    if (requested && runner.cancellable() === cancellable) {
      await runner.afterRequest?.();
    }
    runner.schedule(cancellable);
    runner.scheduleChanged?.();
  }
}
