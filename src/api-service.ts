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
let sleepSubscription = 0;
let sleepConnection: Gio.DBusConnection | undefined;
let networkAvailable: boolean | undefined;

function watchNetwork(): void {
  if (networkSignal !== 0) {
    return;
  }
  networkSignal = GObject.signal_connect(
    networkMonitor,
    "network-changed",
    (_monitor: Gio.NetworkMonitor, available: boolean) => {
      // Ignore duplicate route churn. Resume invalidation is handled
      // Independently by logind below.
      if (networkAvailable === available) {
        return;
      }
      networkAvailable = available;
      if (available) {
        HTTP.refreshTransport();
      }
      for (const loop of pollLoops) {
        loop.setNetworkAvailable(available);
      }
    },
  );
  const available = networkMonitor.network_available;
  networkAvailable = available;
  for (const loop of pollLoops) {
    loop.setNetworkAvailable(available);
  }
  if (sleepSubscription === 0) {
    try {
      const connection = Gio.bus_get_sync(Gio.BusType.SYSTEM, null);
      const subscription = connection.signal_subscribe(
        "org.freedesktop.login1",
        "org.freedesktop.login1.Manager",
        "PrepareForSleep",
        "/org/freedesktop/login1",
        null,
        Gio.DBusSignalFlags.NONE,
        (_connection, _sender, _path, _interface, _signal, parameters) => {
          const sleeping = parameters.get_child_value(0).get_boolean();
          if (!sleeping) {
            HTTP.refreshTransport();
            for (const loop of pollLoops) {
              loop.invalidateTransport();
            }
          }
        },
      );
      sleepConnection = connection;
      sleepSubscription = subscription;
    } catch {
      // Logind is an optional resume hint; normal monitor-driven polling remains active.
    }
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

export function destroy(): void {
  if (networkSignal !== 0) {
    GObject.signal_handler_disconnect(networkMonitor, networkSignal);
    networkSignal = 0;
  }
  if (sleepSubscription !== 0) {
    try {
      sleepConnection?.signal_unsubscribe(sleepSubscription);
    } catch {
      // Cleanup of the independent poll loops must not depend on D-Bus availability.
    }
    sleepSubscription = 0;
    sleepConnection = undefined;
  }
  networkAvailable = undefined;
  for (const loop of pollLoops) {
    loop.destroy();
  }
}
