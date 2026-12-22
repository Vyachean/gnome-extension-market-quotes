import { ConnectivityLifecycle, type ConnectivityLoop } from "../../src/connectivity-lifecycle.js";

function assert(condition: boolean, message: string): void {
  if (!condition) {
    throw new Error(message);
  }
}

const signals: {
  networkHandler: ((available: boolean) => void) | null;
  resumeHandler: (() => void) | null;
} = { networkHandler: null, resumeHandler: null };
let networkConnections = 0;
let resumeSubscriptions = 0;
let disconnects = 0;
let unsubscriptions = 0;
let transportRetirements = 0;
let networkChanges = 0;
let resumeInvalidations = 0;

const loop: ConnectivityLoop = {
  invalidateTransport: () => {
    resumeInvalidations += 1;
  },
  setNetworkAvailable: () => {
    networkChanges += 1;
  },
};
const lifecycle = new ConnectivityLifecycle({
  connectNetwork: (changed) => {
    networkConnections += 1;
    signals.networkHandler = changed;
    return () => {
      disconnects += 1;
      signals.networkHandler = null;
    };
  },
  loops: [loop],
  refreshTransport: () => {
    transportRetirements += 1;
  },
  subscribeResume: (resumed) => {
    resumeSubscriptions += 1;
    signals.resumeHandler = resumed;
    return () => {
      unsubscriptions += 1;
      signals.resumeHandler = null;
    };
  },
});

lifecycle.start(false);
lifecycle.start(false);
assert(networkConnections === 1 && resumeSubscriptions === 1, "Signals were registered twice");
assert(networkChanges === 1, "Initial offline state was not delivered once");
const emitNetwork = (available: boolean): void => signals.networkHandler?.(available);
const emitResume = (): void => signals.resumeHandler?.();
assert(
  signals.networkHandler !== null && signals.resumeHandler !== null,
  "Signal handlers were not installed",
);
emitNetwork(false);
emitResume();
emitResume();
assert(transportRetirements === 2, "Resume did not retire transport for each resume event");
assert(resumeInvalidations === 2, "Resume did not invalidate each poll loop");
assert(networkChanges === 1, "Duplicate offline event changed loop state");
emitNetwork(true);
emitNetwork(true);
assert(networkChanges === 2, "Reconnect or duplicate event handling was incorrect");
assert(transportRetirements === 3, "Reconnect did not retire transport exactly once");
lifecycle.stop();
emitNetwork(false);
emitResume();
assert(disconnects === 1 && unsubscriptions === 1, "Owned signals were not disconnected");
assert(
  networkChanges === 2 && resumeInvalidations === 2,
  "Retired handlers still invoked callbacks",
);
lifecycle.start(false);
assert(networkConnections === 2 && resumeSubscriptions === 2, "Re-enable did not reconnect once");
lifecycle.stop();
assert(disconnects === 2 && unsubscriptions === 2, "Re-enabled signals were not cleaned up");
console.log("GJS_SIGNAL_WIRING_SMOKE_OK simulated=synthetic-adapter physical-suspend=not-tested");
