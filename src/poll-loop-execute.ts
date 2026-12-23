import type Gio from "gi://Gio";
import { runPoll, type PollRunner } from "./poll-runner.js";
import type { BaseProvider } from "./providers/index.js";
import type { Target } from "./poll-types.js";
import type { QuoteHistory } from "./quote-history.js";
import type { RefreshQueue } from "./refresh-queue.js";
import { receiveQuote } from "./poll-receive.js";

export function receiveCurrentQuote(
  provider: BaseProvider.Api,
  url: string,
  data: unknown,
  targets: readonly Target[],
  history: QuoteHistory,
  queue: RefreshQueue,
  intents: Set<string>,
  now: number,
  reset: () => void,
  checkAge: () => void,
): void {
  receiveQuote(
    provider,
    url,
    data,
    targets,
    history,
    queue,
    intents,
    now,
    new Date(),
    reset,
    checkAge,
  );
}

export function makeCurrentQuoteReceiver(
  provider: BaseProvider.Api,
  targets: () => readonly Target[],
  history: QuoteHistory,
  queue: RefreshQueue,
  intents: Set<string>,
  now: () => number,
  reset: () => void,
  checkAge: () => void,
): (url: string, data: unknown) => void {
  return (url, data) =>
    receiveCurrentQuote(
      provider,
      url,
      data,
      targets(),
      history,
      queue,
      intents,
      now(),
      reset,
      checkAge,
    );
}

export async function executePoll(cancellable: Gio.Cancellable, runner: PollRunner): Promise<void> {
  await runPoll(cancellable, runner);
}
