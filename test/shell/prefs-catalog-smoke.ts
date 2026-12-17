import Gio from "gi://Gio";
import GLib from "gi://GLib";
import type { getJSON } from "../../src/http.js";
import {
  loadProviderCatalog,
  setCatalogFetcherForTests,
} from "../../src/prefs/provider-catalog.js";
import { assert } from "./assert.js";

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const catalogResponse = {
  error: [],
  result: {
    XXBTZUSD: {
      altname: "XBTUSD",
      base: "XXBT",
      quote: "ZUSD",
      status: "online",
      wsname: "XBT/USD",
    },
  },
};

export async function checkCatalogRequestLifecycle(): Promise<void> {
  let fetchCount = 0;
  let sharedCancellable: Gio.Cancellable | undefined;
  const readFetchCount = (): number => fetchCount;
  let complete!: (value: unknown) => void;
  const fetcher: typeof getJSON = (_url, options) => {
    fetchCount += 1;
    sharedCancellable = options.cancellable ?? undefined;
    return new Promise((resolve) => {
      complete = resolve;
    });
  };
  setCatalogFetcherForTests(fetcher);
  const first = new Gio.Cancellable();
  const second = new Gio.Cancellable();
  const firstResult = loadProviderCatalog("kraken", first);
  const firstOutcome = firstResult.then(
    () => ({ rejected: false }),
    () => ({ rejected: true }),
  );
  const secondResult = loadProviderCatalog("kraken", second);
  assert(readFetchCount() === 1, "Concurrent catalog loads were not shared");
  first.cancel();
  const firstCancellation = await firstOutcome;
  assert(firstCancellation.rejected, "Cancelled subscriber received a result");
  assert(sharedCancellable?.is_cancelled() === false, "One subscriber cancelled shared work");
  complete(catalogResponse);
  await secondResult;
  assert(readFetchCount() === 1, "Shared request unexpectedly refetched");
  const cached = await loadProviderCatalog("kraken", new Gio.Cancellable());
  assert(!cached.stale && readFetchCount() === 1, "Successful result was not cached");

  const deferredResponse = deferred<unknown>();
  setCatalogFetcherForTests((_url, options) => {
    fetchCount += 1;
    sharedCancellable = options.cancellable ?? undefined;
    return deferredResponse.promise;
  });
  const cancelled = new Gio.Cancellable();
  const cancelledResult = loadProviderCatalog("kraken", cancelled);
  const cancelledOutcome = cancelledResult.then(
    () => ({ rejected: false }),
    () => ({ rejected: true }),
  );
  cancelled.cancel();
  const finalCancellation = await cancelledOutcome;
  assert(finalCancellation.rejected, "Cancelled final subscriber received a result");
  assert(sharedCancellable.is_cancelled(), "Last subscriber did not cancel shared work");
  deferredResponse.resolve(catalogResponse);
  await new Promise<void>((resolve) => {
    GLib.timeout_add(GLib.PRIORITY_DEFAULT, 0, () => {
      resolve();
      return GLib.SOURCE_REMOVE;
    });
  });
  const beforeRetry = readFetchCount();
  const retryResponse = deferred<unknown>();
  setCatalogFetcherForTests((_url, options) => {
    fetchCount += 1;
    sharedCancellable = options.cancellable ?? undefined;
    return retryResponse.promise;
  });
  const retry = loadProviderCatalog("kraken", new Gio.Cancellable());
  assert(readFetchCount() === beforeRetry + 1, "Cancelled late response populated the cache");
  retryResponse.resolve(catalogResponse);
  await retry;
  setCatalogFetcherForTests(undefined);
}
