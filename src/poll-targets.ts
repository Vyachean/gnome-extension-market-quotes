import { getProvider, type BaseProvider } from "./providers/index.js";
import { toError } from "./api-service-utils.js";
import type { Subscriber, Target } from "./poll-types.js";
import type { RefreshQueue } from "./refresh-queue.js";
import type { QuoteHistory } from "./quote-history.js";
import * as Intervals from "./intervals.js";
import { REQUEST_TIME_BUDGET_MS } from "./poll-budget.js";

/** Subscriber failures must not interrupt another indicator or the polling loop. */
export function notify(subscriber: Subscriber, callback: () => void): void {
  try {
    callback();
  } catch (error: unknown) {
    try {
      subscriber.onUpdateError(toError(error));
    } catch {
      // The individual widget is no longer usable.
    }
  }
}

export function collectTargets(
  provider: BaseProvider.Api,
  subscribers: readonly Subscriber[],
): Target[] {
  const targets = new Map<string, Target>();
  for (const subscriber of subscribers) {
    const { options } = subscriber;
    try {
      if (getProvider(options.api).apiName !== provider.apiName) {
        continue;
      }
      const url = provider.getUrl(options);
      const ticker = { base: options.base, quote: options.quote };
      const key = JSON.stringify([ticker.base, ticker.quote]);
      const targetKey = JSON.stringify([url, key]);
      const existing = targets.get(targetKey);
      if (existing === undefined) {
        const minimum = provider.interval * Intervals.MILLISECONDS_PER_SECOND;
        const requested = options.update_interval ?? provider.interval;
        targets.set(targetKey, {
          interval: Math.max(minimum, requested * Intervals.MILLISECONDS_PER_SECOND),
          key,
          subscribers: [subscriber],
          ticker,
          url,
        });
      } else {
        existing.subscribers.push(subscriber);
        const requested = options.update_interval ?? provider.interval;
        existing.interval = Math.min(
          existing.interval,
          Math.max(
            provider.interval * Intervals.MILLISECONDS_PER_SECOND,
            requested * Intervals.MILLISECONDS_PER_SECOND,
          ),
        );
      }
    } catch (error: unknown) {
      notify(subscriber, () => {
        subscriber.onUpdateError(toError(error));
      });
    }
  }
  return [...targets.values()];
}

export function retainTargetState(
  next: readonly Target[],
  history: QuoteHistory,
  queue: RefreshQueue,
  intents: Set<string>,
  attempts: Map<string, number>,
  due: Map<string, number>,
  completed: Map<string, number>,
  restoredAttemptBasis: Map<string, number>,
  restoredIdentities: Set<string>,
): Set<string> {
  const urls = new Set(next.map((target) => target.url));
  history.retain(next);
  queue.retain(urls);
  for (const url of intents) {
    if (!urls.has(url)) {
      intents.delete(url);
    }
  }
  for (const url of attempts.keys()) {
    if (!urls.has(url)) {
      attempts.delete(url);
    }
  }
  for (const url of due.keys()) {
    if (!urls.has(url)) {
      due.delete(url);
    }
  }
  for (const url of completed.keys()) {
    if (!urls.has(url)) {
      completed.delete(url);
    }
  }
  for (const url of restoredAttemptBasis.keys()) {
    if (!urls.has(url)) {
      restoredAttemptBasis.delete(url);
    }
  }
  const identities = new Set(next.map((target) => `${target.url}\n${target.key}`));
  for (const identity of restoredIdentities) {
    if (!identities.has(identity)) {
      restoredIdentities.delete(identity);
    }
  }
  return urls;
}

export function effectiveCadence(targets: readonly Target[]): Map<string, number> {
  const cadence = new Map<string, number>();
  for (const target of targets) {
    cadence.set(target.url, Math.min(cadence.get(target.url) ?? Infinity, target.interval));
  }
  return cadence;
}

export function quoteAgeDeadlines(
  targets: readonly Target[],
  minimumInterval: number,
): Map<string, number> {
  const cadence = effectiveCadence(targets);
  const contention = cadence.size * (minimumInterval + REQUEST_TIME_BUDGET_MS);
  return new Map([...cadence].map(([url, value]) => [url, value + contention]));
}

export function configureTargets(
  provider: BaseProvider.Api,
  subscribers: readonly Subscriber[],
  history: QuoteHistory,
  queue: RefreshQueue,
  intents: Set<string>,
  attempts: Map<string, number>,
  due: Map<string, number>,
  completed: Map<string, number>,
  restoredAttemptBasis: Map<string, number>,
  restoredIdentities: Set<string>,
  activeUrl: string | undefined,
  cancel: () => void,
  clearAge: () => void,
  now: number,
): Target[] {
  const next = collectTargets(provider, subscribers);
  const urls = retainTargetState(
    next,
    history,
    queue,
    intents,
    attempts,
    due,
    completed,
    restoredAttemptBasis,
    restoredIdentities,
  );
  const cadence = effectiveCadence(next);
  // A pair with no retained quote on an already-fetched URL is acquired now, paced as usual.
  // The shared request also serves existing subscribers of that URL.
  const acquiring = new Set(
    next
      .filter(
        (target) =>
          completed.has(target.url) &&
          !history.hasQuoteFor(target) &&
          !restoredIdentities.has(`${target.url}\n${target.key}`),
      )
      .map((target) => target.url),
  );
  for (const target of next) {
    const last = completed.get(target.url);
    const restoredAttempt = restoredAttemptBasis.get(target.url);
    const basis = Math.max(
      last ?? Number.NEGATIVE_INFINITY,
      restoredAttempt ?? Number.NEGATIVE_INFINITY,
    );
    if (basis !== Number.NEGATIVE_INFINITY) {
      const cadenceDue = basis + (cadence.get(target.url) ?? target.interval);
      due.set(target.url, acquiring.has(target.url) ? now : cadenceDue);
    }
  }
  if (next.length === 0 || (activeUrl !== undefined && !urls.has(activeUrl))) {
    cancel();
  }
  if (next.length === 0) {
    queue.clear();
    clearAge();
  } else {
    for (const target of next) {
      history.replay(target);
    }
  }
  return next;
}

/** Extension disable: drop queued intents, due times and transient errors; keep cadence and quotes. */
export function clearLiveState(
  queue: RefreshQueue,
  intents: Set<string>,
  due: Map<string, number>,
  history: QuoteHistory,
): void {
  due.clear();
  queue.clear();
  intents.clear();
  history.clearErrors();
}

export function sameTargets(left: readonly Target[], right: readonly Target[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  const keys = new Set(right.map((target) => JSON.stringify([target.key, target.url])));
  return left.every((target) => keys.has(JSON.stringify([target.key, target.url])));
}

export function nextUrl(
  targets: readonly Target[],
  attempts: ReadonlyMap<string, number>,
  due: ReadonlyMap<string, number> = new Map(),
  now = Number.POSITIVE_INFINITY,
): string | undefined {
  let selected: string | undefined;
  let oldest = Number.POSITIVE_INFINITY;
  for (const { url } of targets) {
    if ((due.get(url) ?? Number.NEGATIVE_INFINITY) > now) {
      continue;
    }
    const time = attempts.get(url) ?? Number.NEGATIVE_INFINITY;
    if (time < oldest) {
      selected = url;
      oldest = time;
    }
  }
  return selected;
}

export function startUpdates(targets: readonly Target[], url: string): void {
  for (const target of targets) {
    if (target.url !== url) {
      continue;
    }
    for (const subscriber of target.subscribers) {
      notify(subscriber, () => {
        subscriber.onUpdateStart();
      });
    }
  }
}

export function targetsForUrl(targets: readonly Target[], url: string): Target[] {
  return targets.filter((target) => target.url === url);
}

export function notifyRefresh(
  targets: readonly Target[],
  url: string,
  state: "queued" | "cooldown" | "loading" | "offline",
): void {
  for (const target of targetsForUrl(targets, url)) {
    for (const subscriber of target.subscribers) {
      notify(subscriber, () => subscriber.onRefreshQueued?.(state));
    }
  }
}
