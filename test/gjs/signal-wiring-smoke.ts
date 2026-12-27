import Gio from "gi://Gio";
import GLib from "gi://GLib";
import Soup from "gi://Soup";
import { ConnectivityLifecycle, handlePrepareForSleep } from "../../src/connectivity-lifecycle.js";
import * as HTTP from "../../src/http.js";
import { PollLoop } from "../../src/poll-loop.js";
import type { Subscriber } from "../../src/poll-types.js";
import { getProvider } from "../../src/providers/index.js";

function assert(condition: boolean, message: string): asserts condition {
  if (!condition) {
    throw new Error(message);
  }
}
function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, ms, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    });
  });
}
async function waitFor(predicate: () => boolean, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  const poll = async (): Promise<void> => {
    if (predicate() || Date.now() >= deadline) {
      return;
    }
    await wait(10);
    await poll();
  };
  await poll();
  assert(predicate(), "Timed out waiting for recovered TLS quote");
}

const certPath = GLib.build_filenamev([
  GLib.get_current_dir(),
  "test/fixtures/http-test-only-cert.pem",
]);
const tls = Gio.TlsCertificate.new_from_files(certPath, "test/fixtures/http-test-only-key.pem");
const database = Gio.TlsFileDatabase.new(certPath);
const server = new Soup.Server({ tls_certificate: tls });
let heldCount = 0;
let heldMessage: Soup.ServerMessage | undefined;
let resolveHeld: (() => void) | undefined;
const held = new Promise<void>((resolve) => {
  resolveHeld = resolve;
});
let requests = 0;
server.add_handler(null, (_server, message, path) => {
  requests += 1;
  if (path === "/quote" && requests === 1) {
    heldMessage = message;
    message.pause();
    heldCount += 1;
    resolveHeld?.();
    return;
  }
  message.set_status(200, null);
  message.set_response(
    "application/json",
    Soup.MemoryUse.COPY,
    '{"data":{"currency":"BTC","rates":{"GEL":"200"}}}',
  );
});
server.listen(
  new Gio.InetSocketAddress({ address: Gio.InetAddress.new_from_string("127.0.0.1"), port: 0 }),
  Soup.ServerListenOptions.HTTPS,
);
const [uri] = server.get_uris();
assert(uri !== undefined, "TLS server did not bind");
const base = `https://127.0.0.1:${uri.get_port()}`;
function getRequests(): number {
  return requests;
}
const realProvider = getProvider("coinbase");
const provider: typeof realProvider = {
  apiDocs: realProvider.apiDocs,
  apiName: realProvider.apiName,
  catalogBaseConditioned: realProvider.catalogBaseConditioned,
  catalogUrl: realProvider.catalogUrl,
  getDefaultTicker: realProvider.getDefaultTicker,
  getLabel: realProvider.getLabel,
  getLast: realProvider.getLast,
  getTicker: realProvider.getTicker,
  getUrl: () => `${base}/quote`,
  interval: realProvider.interval,
  loadCatalog: realProvider.loadCatalog,
  parseData: realProvider.parseData,
  retired: realProvider.retired,
};
let now = 0;
const prices: number[] = [];
const errors: string[] = [];
let noOpCallbacks = 0;
const target: Subscriber = {
  onRefreshQueued: () => {
    noOpCallbacks += 1;
  },
  onUpdateError: (error) => {
    errors.push(error.message);
  },
  onUpdatePriceData: (values) => {
    for (const value of values) {
      prices.push(value.value);
    }
  },
  onUpdateStale: () => {
    noOpCallbacks += 1;
  },
  onUpdateStart: () => {
    noOpCallbacks += 1;
  },
  options: { api: "coinbase", attribute: "last", base: "BTC", format: "{v}", quote: "GEL" },
};
const loop = new PollLoop(provider, HTTP.getJSON, () => now);
let networkHandler: ((available: boolean) => void) | null = null;
let resumeHandler: (() => void) | null = null;
let sessions = 0;
function getSessions(): number {
  return sessions;
}
function getPrices(): readonly number[] {
  return prices;
}
function getErrorCount(): number {
  return errors.length;
}
function getHeldCount(): number {
  return heldCount;
}
function verifyReenabled(): void {
  assert(getErrorCount() === 0, "Cancelled held request reported an error");
  assert(getHeldCount() === 1, "A stale prior request reached the server again");
}
function verifyFirstRecovery(): void {
  assert(
    getRequests() === 2 && getSessions() === 2,
    "Reconnect after budget deadline did not use a fresh Soup.Session",
  );
  assert(
    getPrices().length === 1 && getPrices()[0] === 200,
    "Recovered TLS response was not delivered",
  );
}
function verifyResumePayloads(): void {
  let resumePayloads = 0;
  handlePrepareForSleep(new GLib.Variant("(b)", [true]), () => {
    resumePayloads += 1;
  });
  handlePrepareForSleep(new GLib.Variant("(b)", [false]), () => {
    resumePayloads += 1;
  });
  assert(resumePayloads === 1, "PrepareForSleep true/false payload handling was incorrect");
}
function assertIndependentCleanup(): void {
  let networkCleanup = 0;
  let resumeCleanup = 0;
  const cleanupProbe = new ConnectivityLifecycle({
    connectNetwork: () => () => {
      networkCleanup += 1;
      throw new Error("network signal already disconnected");
    },
    loops: [],
    refreshTransport: () => {
      networkCleanup += 0;
    },
    subscribeResume: (_resumed, acquired) => {
      acquired(() => {
        resumeCleanup += 1;
      });
    },
  });
  cleanupProbe.start(true);
  cleanupProbe.stop();
  assert(
    networkCleanup === 1 && resumeCleanup === 1,
    "Failed network unsubscribe prevented resume cleanup",
  );
}
function assertLateResumeAcquisition(): void {
  let acquiredResume: ((unsubscribe: (() => void) | null) => void) | undefined;
  let lateCleanup = 0;
  let networkCleanup = 0;
  let refreshCount = 0;
  const lateProbe = new ConnectivityLifecycle({
    connectNetwork: () => () => {
      networkCleanup += 1;
    },
    loops: [],
    refreshTransport: () => {
      refreshCount += 1;
    },
    subscribeResume: (_resumed, acquired) => {
      acquiredResume = acquired;
    },
  });
  lateProbe.start(true);
  lateProbe.stop();
  acquiredResume?.(() => {
    lateCleanup += 1;
  });
  assert(
    lateCleanup === 1 && networkCleanup === 1 && refreshCount === 0,
    "Late resume acquisition was not immediately retired",
  );
}
HTTP.setSessionFactoryForTests((userAgent) => {
  sessions += 1;
  return new Soup.Session({ tls_database: database, user_agent: userAgent });
});
const lifecycle = new ConnectivityLifecycle({
  connectNetwork: (changed) => {
    networkHandler = changed;
    return () => {
      networkHandler = null;
    };
  },
  loops: [loop],
  refreshTransport: HTTP.refreshTransport,
  subscribeResume: (resumed, acquired) => {
    resumeHandler = resumed;
    acquired(() => {
      resumeHandler = null;
    });
  },
});

async function main(): Promise<void> {
  try {
    assertIndependentCleanup();
    assertLateResumeAcquisition();
    verifyResumePayloads();
    lifecycle.start(true);
    loop.setSubscribers([target], "signal-wiring-smoke");
    await held;
    assert(
      heldCount === 1 && getSessions() === 1,
      "Initial real PollLoop request did not reach held TLS endpoint",
    );
    const oldNetwork = networkHandler;
    const oldResume = resumeHandler;
    networkHandler?.(false);
    networkHandler?.(false);
    await wait(25);
    assert(
      getRequests() === 1 && getErrorCount() === 0,
      "Offline transition did not cancel the held request cleanly",
    );
    heldMessage?.unpause();
    await wait(20);
    assert(getPrices().length === 0, "Cancelled held response affected the offline loop");
    // Resume while still offline must not schedule a request.
    resumeHandler?.();
    assert(getRequests() === 1, "Resume while offline started a request");
    now += 60_000;
    networkHandler?.(true);
    networkHandler?.(true);
    await waitFor(() => getPrices().length === 1, 1000);
    verifyFirstRecovery();
    // Deliver the retired response late; PollLoop must ignore it.
    await wait(20);
    assert(getPrices().length === 1, "Late prior response replaced the recovered quote");
    lifecycle.stop();
    loop.destroy();
    oldNetwork?.(false);
    oldResume?.();
    assert(
      getRequests() === 2 && getPrices().length === 1,
      "Retired callbacks mutated stopped lifecycle",
    );
    lifecycle.start(true);
    loop.setSubscribers([target], "signal-wiring-smoke-reenabled");
    const restartedNetwork = networkHandler;
    oldNetwork?.(false);
    oldResume?.();
    restartedNetwork?.(false);
    now += 60_000;
    restartedNetwork?.(true);
    await waitFor(() => getPrices().length === 2, 1000);
    assert(
      getPrices().length === 2 && getPrices()[1] === 200,
      "Re-enabled lifecycle failed to recover",
    );
    verifyReenabled();
    print(
      "GJS_SIGNAL_WIRING_SMOKE_OK real-poll-loop=true native-soup=true held-abort=true fresh-session=true stale-callback-guard=true prepare-sleep-payloads=true,false native-dbus-subscription=not-instantiated",
    );
  } finally {
    lifecycle.stop();
    loop.destroy();
    HTTP.destroy();
    HTTP.setSessionFactoryForTests(null);
    server.disconnect();
  }
}
await main();
