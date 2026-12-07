import * as Config from "resource:///org/gnome/shell/misc/config.js";
import { getDefaultUserAgent } from "./http.js";
import { getProvider, Providers } from "./providers/index.js";
import { toError } from "./api-service-utils.js";
import { PollLoop } from "./poll-loop.js";
import { notify } from "./poll-targets.js";
import type { Subscriber } from "./poll-types.js";

export type { PriceData, Subscriber } from "./poll-types.js";

const pollLoops = [...new Set(Object.values(Providers))]
  .filter((provider) => !provider.retired)
  .map((provider) => new PollLoop(provider));

export function setSubscribers(subscribers: Subscriber[], metadata?: unknown): void {
  const userAgent = getDefaultUserAgent(metadata, Config.PACKAGE_VERSION);
  const valid: Subscriber[] = [];
  for (const subscriber of subscribers) {
    try {
      const provider = getProvider(subscriber.options.api);
      if (provider.retired) {
        // Compatibility records throw a diagnostic without performing any I/O.
        provider.getUrl(subscriber.options);
        continue;
      }
      valid.push(subscriber);
    } catch (error: unknown) {
      notify(subscriber, () => {
        subscriber.onUpdateError(toError(error));
      });
    }
  }
  for (const loop of pollLoops) {
    loop.setSubscribers(valid, userAgent);
  }
}

export function destroy(): void {
  for (const loop of pollLoops) {
    loop.destroy();
  }
}
