import Gio from "gi://Gio";
import GObject from "gi://GObject";
import type GLib from "gi://GLib";

export function connectNetworkMonitor(
  monitor: ReturnType<typeof Gio.NetworkMonitor.get_default>,
  changed: (available: boolean) => void,
): () => void {
  const signal = GObject.signal_connect(
    monitor,
    "network-changed",
    (_monitor, available: boolean) => {
      changed(available);
    },
  );
  return () => {
    GObject.signal_handler_disconnect(monitor, signal);
  };
}

export function handlePrepareForSleep(parameters: GLib.Variant, resumed: () => void): void {
  if (!parameters.get_child_value(0).get_boolean()) {
    resumed();
  }
}

export function subscribePrepareForSleep(
  connection: Gio.DBusConnection,
  resumed: () => void,
): () => void {
  const subscription = connection.signal_subscribe(
    "org.freedesktop.login1",
    "org.freedesktop.login1.Manager",
    "PrepareForSleep",
    "/org/freedesktop/login1",
    null,
    Gio.DBusSignalFlags.NONE,
    (_connection, _sender, _path, _interface, _signal, parameters) => {
      handlePrepareForSleep(parameters, resumed);
    },
  );
  return () => {
    connection.signal_unsubscribe(subscription);
  };
}

export interface ConnectivityLoop {
  readonly setNetworkAvailable: (available: boolean) => void;
  readonly invalidateTransport: () => void;
}

export interface ConnectivityLifecycleOptions {
  readonly loops: readonly ConnectivityLoop[];
  readonly connectNetwork: (changed: (available: boolean) => void) => () => void;
  readonly subscribeResume: (
    resumed: () => void,
    acquired: (unsubscribe: (() => void) | null) => void,
    cancellable: Gio.Cancellable,
  ) => void;
  readonly refreshTransport: () => void;
}

/** Owns the network and resume callbacks for one API service lifecycle. */
export class ConnectivityLifecycle {
  private readonly options: ConnectivityLifecycleOptions;
  private disconnectNetwork: (() => void) | null = null;
  private unsubscribeResume: (() => void) | null = null;
  private networkAvailable: boolean | undefined;
  private generation = 0;
  private readonly cancellable = new Gio.Cancellable();

  public constructor(options: ConnectivityLifecycleOptions) {
    this.options = options;
  }

  public start(initialAvailability: boolean): void {
    if (this.disconnectNetwork !== null) {
      return;
    }
    this.networkAvailable = initialAvailability;
    this.generation += 1;
    const { generation } = this;
    this.disconnectNetwork = this.options.connectNetwork((available) => {
      if (generation !== this.generation) {
        return;
      }
      if (this.networkAvailable === available) {
        return;
      }
      this.networkAvailable = available;
      if (available) {
        this.options.refreshTransport();
      }
      const { loops } = this.options;
      for (const loop of loops) {
        loop.setNetworkAvailable(available);
      }
    });
    for (const loop of this.options.loops) {
      loop.setNetworkAvailable(initialAvailability);
    }
    this.options.subscribeResume(
      () => {
        if (generation !== this.generation) {
          return;
        }
        this.options.refreshTransport();
        for (const loop of this.options.loops) {
          loop.invalidateTransport();
        }
      },
      (unsubscribe) => {
        if (generation !== this.generation) {
          try {
            unsubscribe?.();
          } catch (error: unknown) {
            logError(
              error instanceof Error ? error : new Error(String(error)),
              "Unable to retire late resume subscription",
            );
          }
          return;
        }
        this.unsubscribeResume = unsubscribe;
      },
      this.cancellable,
    );
  }

  public stop(): void {
    this.generation += 1;
    this.cancellable.cancel();
    const { disconnectNetwork, unsubscribeResume } = this;
    this.disconnectNetwork = null;
    this.unsubscribeResume = null;
    this.networkAvailable = undefined;
    // Each signal source is optional and can already be gone during shutdown.
    // Retire both handles first, then let either cleanup fail independently.
    try {
      disconnectNetwork?.();
    } catch (error: unknown) {
      logError(
        error instanceof Error ? error : new Error(String(error)),
        "Unable to disconnect network monitor",
      );
    }
    try {
      unsubscribeResume?.();
    } catch (error: unknown) {
      logError(
        error instanceof Error ? error : new Error(String(error)),
        "Unable to unsubscribe resume signal",
      );
    }
  }
}
