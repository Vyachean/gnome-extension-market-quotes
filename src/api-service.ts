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
import { readBootId, readCheckpoint, writeCheckpoint } from "./quote-checkpoint.js";

export type { PriceData, Subscriber } from "./poll-types.js";

interface Service {
  readonly loops: PollLoop[];
  readonly networkMonitor: ReturnType<typeof Gio.NetworkMonitor.get_default>;
  readonly connectivity: ConnectivityLifecycle;
  readonly transport: HTTP.HttpTransport;
  subscribers: Subscriber[];
  userAgent: string;
  ready: boolean;
  bootId: string | null;
  readonly cancellable: Gio.Cancellable;
  io: Promise<void>;
  desired: ReturnType<typeof makeSnapshot> | undefined;
  writing: boolean;
}

let service: Service | undefined;
let retiredIO: Promise<void> = Promise.resolve();

function makeSnapshot(current: Service) {
  const entries = current.loops.flatMap((loop) => loop.checkpoint(Date.now()));
  return { bootId: current.bootId, entries, version: 1 as const };
}

/** Construct all dynamic polling and signal state for one extension enable generation. */
export function enable(): void {
  if (service !== undefined) {
    return;
  }
  const loops: PollLoop[] = [];
  let connectivity: ConnectivityLifecycle | undefined;
  let transport: HTTP.HttpTransport | undefined;
  try {
    transport = HTTP.createTransport();
    for (const provider of new Set(Object.values(Providers))) {
      if (!provider.retired) {
        loops.push(new PollLoop(provider, transport.getJSON));
      }
    }
    const networkMonitor = Gio.NetworkMonitor.get_default();
    connectivity = new ConnectivityLifecycle({
      connectNetwork: (changed) => connectNetworkMonitor(networkMonitor, changed),
      loops,
      refreshTransport: transport.refreshTransport,
      subscribeResume: (resumed, acquired, cancellable) => {
        try {
          Gio.bus_get(Gio.BusType.SYSTEM, cancellable, (_source, result) => {
            if (cancellable.is_cancelled()) {
              return;
            }
            try {
              const connection = Gio.bus_get_finish(result);
              if (cancellable.is_cancelled()) {
                return;
              }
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
    const current: Service = {
      bootId: null,
      connectivity,
      loops,
      networkMonitor,
      ready: false,
      subscribers: [],
      transport,
      userAgent: "",
      cancellable: new Gio.Cancellable(),
      io: Promise.resolve(),
      desired: undefined,
      writing: false,
    };
    service = current;
    for (const loop of loops) {
      loop.onStateChanged(() => {
        persist(current);
      });
    }
    connectivity.start(networkMonitor.network_available);
    const bootstrap = (async () => {
      await retiredIO;
      if (service !== current || current.cancellable.is_cancelled()) return;
      const [bootId, checkpoint] = await Promise.all([
        readBootId(),
        readCheckpoint(current.cancellable),
      ]);
      if (service !== current) {
        return;
      }
      current.bootId = bootId === "unknown" ? null : bootId;
      const wallNow = Date.now();
      const entries = checkpoint?.entries ?? [];
      if (checkpoint?.bootId !== bootId && bootId !== "unknown") {
        // Across reboot, wall deadlines are accepted only when still within a bounded future window.
      }
      for (const loop of loops) {
        loop.setSubscribers(current.subscribers, current.userAgent, false);
      }
      const currentBootId = bootId === "unknown" ? null : bootId;
      const savedBootId = checkpoint?.bootId === "unknown" ? null : (checkpoint?.bootId ?? null);
      for (const loop of loops) {
        loop.restoreCheckpoint(entries, wallNow, savedBootId, currentBootId);
      }
      current.ready = true;
      for (const loop of loops) {
        loop.setSubscribers(current.subscribers, current.userAgent);
      }
      persist(current);
    })();
    current.io = bootstrap.catch(() => {});
  } catch (error: unknown) {
    service = undefined;
    connectivity?.stop();
    for (const loop of loops) {
      loop.destroy();
    }
    transport?.destroy();
    throw error;
  }
}

export function setSubscribers(subscribers: Subscriber[], metadata?: unknown): void {
  const current = service;
  if (current === undefined) {
    return;
  }
  const userAgent = HTTP.getDefaultUserAgent(metadata, Config.PACKAGE_VERSION);
  current.userAgent = userAgent;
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
  current.subscribers = valid;
  if (current.ready) {
    for (const loop of current.loops) loop.setSubscribers(valid, userAgent);
  }
}

function persist(current: Service): void {
  if (service !== current || !current.ready) {
    return;
  }
  current.desired = makeSnapshot(current);
  if (current.writing) return;
  current.writing = true;
  current.io = (async () => {
    while (
      current.desired !== undefined &&
      service === current &&
      !current.cancellable.is_cancelled()
    ) {
      const snapshot = current.desired;
      current.desired = undefined;
      await writeCheckpoint(snapshot, current.cancellable);
    }
  })()
    .catch(() => {})
    .finally(() => {
      current.writing = false;
    });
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
  current.desired = undefined;
  current.cancellable.cancel();
  retiredIO = current.io.catch(() => {});
  current.connectivity.stop();
  for (const loop of current.loops) {
    loop.destroy();
  }
  current.transport.destroy();
}
