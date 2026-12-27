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

interface Service {
  readonly loops: PollLoop[];
  readonly networkMonitor: ReturnType<typeof Gio.NetworkMonitor.get_default>;
  readonly connectivity: ConnectivityLifecycle;
}

let service: Service | undefined;

/** Construct all dynamic polling and signal state for one extension enable generation. */
export function enable(): void {
  if (service !== undefined) {
    return;
  }
  const loops: PollLoop[] = [];
  let connectivity: ConnectivityLifecycle | undefined;
  try {
    for (const provider of new Set(Object.values(Providers))) {
      if (!provider.retired) {
        loops.push(new PollLoop(provider));
      }
    }
    const networkMonitor = Gio.NetworkMonitor.get_default();
    connectivity = new ConnectivityLifecycle({
      connectNetwork: (changed) => connectNetworkMonitor(networkMonitor, changed),
      loops,
      refreshTransport: HTTP.refreshTransport,
      subscribeResume: (resumed, acquired) => {
        try {
          Gio.bus_get(Gio.BusType.SYSTEM, null, (_source, result) => {
            try {
              const connection = Gio.bus_get_finish(result);
              acquired(subscribePrepareForSleep(connection, resumed));
            } catch {
              // Logind is an optional resume hint; network monitoring remains active.
              acquired(null);
            }
          });
        } catch {
          // A synchronous bus setup failure must not disable network monitoring.
          acquired(null);
        }
      },
    });
    service = { connectivity, loops, networkMonitor };
    connectivity.start(networkMonitor.network_available);
  } catch (error: unknown) {
    service = undefined;
    connectivity?.stop();
    for (const loop of loops) {
      loop.destroy();
    }
    throw error;
  }
}

export function setSubscribers(subscribers: Subscriber[], metadata?: unknown): void {
  const current = service;
  if (current === undefined) {
    return;
  }
  const userAgent = HTTP.getDefaultUserAgent(metadata, Config.PACKAGE_VERSION);
  const valid: Subscriber[] = [];
  for (const subscriber of subscribers) {
    try {
      const provider = getProvider(subscriber.options.api);
      if (provider.retired) {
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
  for (const loop of current.loops) {
    loop.setSubscribers(valid, userAgent);
  }
}

/** Queue refresh through the current enable generation and provider budgets. */
export function requestRefresh(subscriber: Subscriber): void {
  const current = service;
  if (current === undefined) {
    return;
  }
  try {
    const provider = getProvider(subscriber.options.api);
    current.loops.find((candidate) => candidate.owns(provider))?.requestRefresh(subscriber);
  } catch (error: unknown) {
    notify(subscriber, () => {
      subscriber.onUpdateError(toError(error));
    });
  }
}

/** Retire every object owned by this enable generation. */
export function destroy(): void {
  const current = service;
  service = undefined;
  if (current === undefined) {
    return;
  }
  current.connectivity.stop();
  for (const loop of current.loops) {
    loop.destroy();
  }
}
