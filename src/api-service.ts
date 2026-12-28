import * as Config from "resource:///org/gnome/shell/misc/config.js";
import Gio from "gi://Gio";
import * as HTTP from "./http.js";
import {
  ConnectivityLifecycle,
  connectNetworkMonitor,
  subscribePrepareForSleep,
} from "./connectivity-lifecycle.js";
import { CheckpointWriter } from "./checkpoint-writer.js";
import { getProvider, Providers } from "./providers/index.js";
import { toError } from "./api-service-utils.js";
import { PollLoop } from "./poll-loop.js";
import { scheduleSnapshot } from "./api-service-snapshot.js";
import { notify } from "./poll-targets.js";
import type { Subscriber } from "./poll-types.js";
import {
  readBootId,
  readCheckpoint,
  writeCheckpoint,
  type Checkpoint,
  type CheckpointReadStatus,
} from "./quote-checkpoint.js";

export type { PriceData, Subscriber } from "./poll-types.js";

type NetworkMonitor = ReturnType<typeof Gio.NetworkMonitor.get_default>;

interface Service {
  readonly loops: PollLoop[];
  readonly networkMonitor: NetworkMonitor;
  readonly connectivity: ConnectivityLifecycle;
  readonly transport: HTTP.HttpTransport;
  readonly writer: CheckpointWriter;
  readonly cancellable: Gio.Cancellable;
  subscribers: Subscriber[];
  userAgent: string;
  ready: boolean;
  checkpointWriteFailed: boolean;
  checkpointReadStatus: CheckpointReadStatus | null;
  bootId: string | null;
  io: Promise<void>;
}

let service: Service | undefined;
let retiredIO: Promise<void> = Promise.resolve();

function makeSnapshot(current: Service): Checkpoint {
  const entries = current.loops.flatMap((loop) => loop.checkpoint(Date.now()));
  return { bootId: current.bootId, entries, version: 1 };
}

async function persist(current: Service): Promise<void> {
  if (service !== current || !current.ready) {
    return;
  }
  const receipt = await current.writer.save(makeSnapshot(current));
  if (!receipt.ok && service === current) {
    if (!current.checkpointWriteFailed) {
      current.checkpointWriteFailed = true;
      logError(toError(receipt.error), "Quote checkpoint write failed; state is not persisted");
    }
  } else if (receipt.ok && service === current) {
    if (current.checkpointWriteFailed) {
      log("Quote checkpoint writes have recovered");
    }
    current.checkpointWriteFailed = false;
  }
}

function createLoops(transport: HTTP.HttpTransport): PollLoop[] {
  const loops: PollLoop[] = [];
  for (const provider of new Set(Object.values(Providers))) {
    if (!provider.retired) {
      loops.push(new PollLoop(provider, transport.getJSON));
    }
  }
  return loops;
}

function createConnectivity(
  loops: PollLoop[],
  transport: HTTP.HttpTransport,
  networkMonitor: NetworkMonitor,
): ConnectivityLifecycle {
  return new ConnectivityLifecycle({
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
}

async function bootstrapGeneration(current: Service): Promise<void> {
  await retiredIO;
  if (service !== current) {
    return;
  }
  const [bootId, checkpoint] = await Promise.all([
    readBootId(current.cancellable),
    readCheckpoint(current.cancellable, {
      onStatus: (status) => {
        if (service !== current || current.checkpointReadStatus === status) {
          return;
        }
        const previous = current.checkpointReadStatus;
        current.checkpointReadStatus = status;
        if (status === "ok" || status === "missing") {
          if (previous !== null && previous !== "missing") {
            log("Quote checkpoint read recovered");
          }
          return;
        }
        logError(
          new Error(`checkpoint read status: ${status}`),
          "Quote checkpoint unavailable; starting with validated state only",
        );
      },
    }),
  ]);
  if (service !== current) {
    return;
  }
  const currentBootId = bootId === "unknown" ? null : bootId;
  current.bootId = currentBootId;
  const wallNow = Date.now();
  const entries = checkpoint?.entries ?? [];
  const savedBootId = checkpoint?.bootId === "unknown" ? null : (checkpoint?.bootId ?? null);
  for (const loop of current.loops) {
    loop.setSubscribers(current.subscribers, current.userAgent, false);
  }
  for (const loop of current.loops) {
    loop.restoreCheckpoint(entries, wallNow, savedBootId, currentBootId);
    loop.beginGeneration();
  }
  current.ready = true;
  for (const loop of current.loops) {
    loop.setSubscribers(current.subscribers, current.userAgent);
  }
  await persist(current);
}

export function enable(): void {
  if (service !== undefined) {
    return;
  }
  let loops: PollLoop[] = [];
  let connectivity: ConnectivityLifecycle | undefined;
  let transport: HTTP.HttpTransport | undefined;
  try {
    transport = HTTP.createTransport();
    loops = createLoops(transport);
    const networkMonitor = Gio.NetworkMonitor.get_default();
    connectivity = createConnectivity(loops, transport, networkMonitor);
    const current: Service = {
      bootId: null,
      cancellable: new Gio.Cancellable(),
      checkpointReadStatus: null,
      checkpointWriteFailed: false,
      connectivity,
      io: Promise.resolve(),
      loops,
      networkMonitor,
      ready: false,
      subscribers: [],
      transport,
      userAgent: "",
      writer: new CheckpointWriter(writeCheckpoint),
    };
    service = current;
    for (const loop of loops) {
      loop.onStateChanged(async () => {
        await persist(current);
      });
    }
    connectivity.start(networkMonitor.network_available);
    current.io = bootstrapGeneration(current).catch(async (error: unknown) => {
      if (service !== current) {
        return;
      }
      logError(toError(error), "Quote checkpoint bootstrap failed; starting cold");
      // Drop partially restored state so this generation starts cold instead of half-restored.
      for (const loop of current.loops) {
        loop.destroy();
      }
      current.ready = true;
      for (const loop of current.loops) {
        loop.beginGeneration();
        loop.setSubscribers(current.subscribers, current.userAgent);
      }
      await persist(current);
    });
  } catch (error: unknown) {
    service = undefined;
    for (const loop of loops) {
      loop.onStateChanged();
    }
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
    for (const loop of current.loops) {
      loop.setSubscribers(valid, userAgent);
    }
    current.io = current.io.then(() => persist(current));
  }
}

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

export const getScheduleSnapshot = (subscriber: Subscriber): ReturnType<PollLoop["snapshot"]> =>
  service === undefined || !service.ready ? undefined : scheduleSnapshot(service.loops, subscriber);

export function destroy(): void {
  const current = service;
  service = undefined;
  if (current === undefined) {
    return;
  }
  current.cancellable.cancel();
  current.subscribers = [];
  for (const loop of current.loops) {
    loop.onStateChanged();
  }
  current.connectivity.stop();
  for (const loop of current.loops) {
    loop.destroy();
  }
  current.transport.destroy();
  const settling: Promise<void> = Promise.allSettled([current.io, current.writer.retire()]).then(
    () => {
      if (retiredIO === settling) {
        retiredIO = Promise.resolve();
      }
    },
  );
  retiredIO = settling;
}
