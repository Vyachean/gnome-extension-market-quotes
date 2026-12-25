import * as Config from "resource:///org/gnome/shell/misc/config.js";
import Gio from "gi://Gio";
import * as HTTP from "./http.js";
import {
  ConnectivityLifecycle,
  connectNetworkMonitor,
  subscribePrepareForSleep,
} from "./connectivity-lifecycle.js";
import { getProvider, Providers } from "./providers/index.js";
import { toError } from "./api-service-utils.js";
import { PollLoop } from "./poll-loop.js";
import { notify } from "./poll-targets.js";
import type { Subscriber } from "./poll-types.js";

export type { PriceData, Subscriber } from "./poll-types.js";

const pollLoops = [...new Set(Object.values(Providers))]
  .filter((provider) => !provider.retired)
  .map((provider) => new PollLoop(provider));
const networkMonitor = Gio.NetworkMonitor.get_default();
const connectivity = new ConnectivityLifecycle({
  connectNetwork: (changed) => connectNetworkMonitor(networkMonitor, changed),
  loops: pollLoops,
  refreshTransport: HTTP.refreshTransport,
  subscribeResume: (resumed) => {
    try {
      const connection = Gio.bus_get_sync(Gio.BusType.SYSTEM, null);
      return subscribePrepareForSleep(connection, resumed);
    } catch {
      // Logind is an optional resume hint; normal monitor-driven polling remains active.
      return null;
    }
  },
});

export function setSubscribers(subscribers: Subscriber[], metadata?: unknown): void {
  connectivity.start(networkMonitor.network_available);
  const userAgent = HTTP.getDefaultUserAgent(metadata, Config.PACKAGE_VERSION);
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

/** Queue a refresh through the owning provider loop and its existing budgets. */
export function requestRefresh(subscriber: Subscriber): void {
  try {
    const provider = getProvider(subscriber.options.api);
    const loop = pollLoops.find((candidate) => candidate.owns(provider));
    loop?.requestRefresh(subscriber);
  } catch (error: unknown) {
    notify(subscriber, () => {
      subscriber.onUpdateError(toError(error));
    });
  }
}

/**
 * Extension disable. Keeps same-process per-URL cadence and last quote so re-enable
 * restores them without an early request; see PollLoop.suspend.
 */
export function destroy(): void {
  connectivity.stop();
  for (const loop of pollLoops) {
    loop.suspend();
  }
}
