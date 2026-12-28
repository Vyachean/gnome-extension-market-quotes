import { getProvider } from "./providers/index.js";
import type { PollLoop } from "./poll-loop.js";
import type { Subscriber } from "./poll-types.js";

export function scheduleSnapshot(
  loops: readonly PollLoop[],
  subscriber: Subscriber,
): ReturnType<PollLoop["snapshot"]> {
  try {
    const provider = getProvider(subscriber.options.api);
    return loops.find((loop) => loop.owns(provider))?.snapshot(subscriber.options);
  } catch {
    return undefined;
  }
}
