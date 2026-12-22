export interface ConnectivityLoop {
  readonly setNetworkAvailable: (available: boolean) => void;
  readonly invalidateTransport: () => void;
}

export interface ConnectivityLifecycleOptions {
  readonly loops: readonly ConnectivityLoop[];
  readonly connectNetwork: (changed: (available: boolean) => void) => () => void;
  readonly subscribeResume: (resumed: () => void) => (() => void) | null;
  readonly refreshTransport: () => void;
}

/** Owns the network and resume callbacks for one API service lifecycle. */
export class ConnectivityLifecycle {
  private readonly options: ConnectivityLifecycleOptions;
  private disconnectNetwork: (() => void) | null = null;
  private unsubscribeResume: (() => void) | null = null;
  private networkAvailable: boolean | undefined;

  public constructor(options: ConnectivityLifecycleOptions) {
    this.options = options;
  }

  public start(initialAvailability: boolean): void {
    if (this.disconnectNetwork !== null) {
      return;
    }
    this.networkAvailable = initialAvailability;
    this.disconnectNetwork = this.options.connectNetwork((available) => {
      if (this.networkAvailable === available) {
        return;
      }
      this.networkAvailable = available;
      if (available) {
        this.options.refreshTransport();
      }
      for (const loop of this.options.loops) {
        loop.setNetworkAvailable(available);
      }
    });
    for (const loop of this.options.loops) {
      loop.setNetworkAvailable(initialAvailability);
    }
    this.unsubscribeResume = this.options.subscribeResume(() => {
      this.options.refreshTransport();
      for (const loop of this.options.loops) {
        loop.invalidateTransport();
      }
    });
  }

  public stop(): void {
    this.disconnectNetwork?.();
    this.disconnectNetwork = null;
    this.unsubscribeResume?.();
    this.unsubscribeResume = null;
    this.networkAvailable = undefined;
  }
}
