import type { BaseProvider } from "./providers/index.js";
import type { QuoteHistory } from "./quote-history.js";
import type { RefreshQueue } from "./refresh-queue.js";
import type { Target } from "./poll-types.js";
import { targetsForUrl } from "./poll-targets.js";

/** Apply a validated transport response and clear the matching manual intent. */
export function receiveQuote(
  provider: BaseProvider.Api,
  url: string,
  data: unknown,
  targets: readonly Target[],
  history: QuoteHistory,
  queue: RefreshQueue,
  intents: Set<string>,
  now: number,
  receivedAt: Date,
  resetRecovery: () => void,
  checkAge: () => void,
): void {
  resetRecovery();
  intents.delete(url);
  queue.delete(url);
  for (const target of targetsForUrl(targets, url)) {
    history.receive(provider, target, data, receivedAt, now);
  }
  checkAge();
}
