import * as Config from "resource:///org/gnome/shell/misc/config.js";
import Gio from "gi://Gio";
import GObject from "gi://GObject";
import * as HTTP from "./http.js";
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
let networkSignal = 0;

function watchNetwork(): void {
  if (networkSignal !== 0) {
    return;
  }
  networkSignal = GObject.signal_connect(
    networkMonitor,
    "network-changed",
    (available: boolean) => {
      if (available) {
        // A suspend/resume may keep the route marked available while invalidating sockets.
        for (const loop of pollLoops) {
          loop.setNetworkAvailable(false);
        }
        // Soup pools can contain sockets from before Wi-Fi or VPN reconnection.
        HTTP.refreshTransport();
      }
      for (const loop of pollLoops) {
        loop.setNetworkAvailable(available);
      }
    },
  );
  const available = networkMonitor.network_available;
  for (const loop of pollLoops) {
    loop.setNetworkAvailable(available);
  }
}

export function setSubscribers(subscribers: Subscriber[], metadata?: unknown): void {
  watchNetwork();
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

export function destroy(): void {
  if (networkSignal !== 0) {
    GObject.signal_handler_disconnect(networkMonitor, networkSignal);
    networkSignal = 0;
  }
  for (const loop of pollLoops) {
    loop.destroy();
  }
}
