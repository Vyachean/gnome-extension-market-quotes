import type { Subscriber, Target } from "./poll-types.js";
import { notifyRefresh } from "./poll-targets.js";
import type { RefreshQueue } from "./refresh-queue.js";

export function requestRefresh(
  url: string,
  online: boolean,
  activeUrl: string | undefined,
  now: number,
  targets: readonly Target[],
  deadlines: readonly number[],
  intents: Set<string>,
  queue: RefreshQueue,
  schedule: () => void,
): void {
  intents.add(url);
  queue.enqueue(url);
  if (!online) {
    notifyRefresh(targets, url, "offline");
    return;
  }
  if (activeUrl === url) {
    notifyRefresh(targets, url, "loading");
    return;
  }
  const deadline = Math.max(...deadlines);
  notifyRefresh(targets, url, deadline > now ? "cooldown" : "queued");
  schedule();
}

export function requestSubscriberRefresh(
  subscriber: Subscriber,
  targets: readonly Target[],
  online: boolean,
  activeUrl: string | undefined,
  now: number,
  deadlines: readonly number[],
  intents: Set<string>,
  queue: RefreshQueue,
  schedule: () => void,
): void {
  const target = targets.find((candidate) => candidate.subscribers.includes(subscriber));
  if (target !== undefined) {
    requestRefresh(
      target.url,
      online,
      activeUrl,
      now,
      targets,
      deadlines,
      intents,
      queue,
      schedule,
    );
  }
}

export function updateNetworkAvailability(
  available: boolean,
  online: boolean,
  intents: ReadonlySet<string>,
  targets: readonly Target[],
  queue: RefreshQueue,
  cancel: () => void,
  resume: () => void,
): boolean {
  if (online === available) {
    return online;
  }
  if (available) {
    for (const url of intents) {
      queue.enqueue(url);
      notifyRefresh(targets, url, "queued");
    }
    resume();
  } else {
    for (const url of intents) {
      notifyRefresh(targets, url, "offline");
    }
    cancel();
  }
  return available;
}
