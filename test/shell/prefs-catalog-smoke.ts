import Gio from "gi://Gio";
import Adw from "gi://Adw";
import Gtk from "gi://Gtk";
import GLib from "gi://GLib";
import type { getJSON } from "../../src/http.js";
import {
  expireProviderCatalogForTests,
  loadProviderCatalog,
  setCatalogFetcherForTests,
} from "../../src/prefs/provider-catalog.js";
import { assert } from "./assert.js";
import { showMarketChoices, syncMarketChoices } from "../../src/prefs/market-selector.js";
import { parseIndicator } from "../../src/settings.js";

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function findFirstDropdown(widget: Gtk.Widget): Gtk.DropDown | null {
  if (widget instanceof Gtk.DropDown) {
    return widget;
  }
  for (let child = widget.get_first_child(); child !== null; child = child.get_next_sibling()) {
    const found = findFirstDropdown(child);
    if (found !== null) {
      return found;
    }
  }
  return null;
}

async function checkCacheKeyCapabilities(catalogResponse: unknown): Promise<void> {
  const pairAcrossBases = deferred<unknown>();
  let pairFetches = 0;
  const pairFetchCount = (): number => pairFetches;
  setCatalogFetcherForTests(() => {
    pairFetches += 1;
    return pairAcrossBases.promise;
  });
  const pairOne = loadProviderCatalog("kraken", "BTC", new Gio.Cancellable());
  const pairTwo = loadProviderCatalog("kraken", "ETH", new Gio.Cancellable());
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  assert(pairFetchCount() === 1, "Pair catalogs across bases did not share a request");
  pairAcrossBases.resolve(catalogResponse);
  await Promise.all([pairOne, pairTwo]);
  await loadProviderCatalog("kraken", "ETH", new Gio.Cancellable());
  assert(pairFetchCount() === 1, "Pair catalog cache was incorrectly base-qualified");

  let rateFetches = 0;
  const rateBases = new Set<string>();
  setCatalogFetcherForTests((url) => {
    rateFetches += 1;
    const base = url.slice(url.indexOf("currency=") + "currency=".length);
    rateBases.add(base);
    return Promise.resolve({ data: { currency: base, rates: { EUR: "0.9", USD: "1" } } });
  });
  await loadProviderCatalog("coinbase", "btc", new Gio.Cancellable());
  await loadProviderCatalog("coinbase", "BTC", new Gio.Cancellable());
  await loadProviderCatalog("coinbase", "ETH", new Gio.Cancellable());
  assert(rateFetches === 2, "Normalized rate bases did not cache independently");
  assert(rateBases.size === 2, "Rate request URLs mixed normalized bases");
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

async function checkStaleFallback(): Promise<void> {
  let refreshes = 0;
  setCatalogFetcherForTests(() => {
    refreshes += 1;
    return Promise.reject(new Error("offline refresh"));
  }, true);
  expireProviderCatalogForTests("kraken", "BTC");
  const stale = await loadProviderCatalog("kraken", "BTC", new Gio.Cancellable());
  assert(stale.stale, "Failed refresh did not expose the validated stale catalog");
  await loadProviderCatalog("kraken", "BTC", new Gio.Cancellable());
  assert(refreshes === 1, "Repeated failed refresh was not backed off");
}

async function checkCancelledFinalSubscriber(): Promise<void> {
  let fetchCount = 0;
  let sharedCancellable: Gio.Cancellable | undefined;
  const readFetchCount = (): number => fetchCount;
  const deferredResponse = deferred<unknown>();
  setCatalogFetcherForTests((_url, options) => {
    fetchCount += 1;
    sharedCancellable = options.cancellable ?? undefined;
    return deferredResponse.promise;
  });
  const cancelled = new Gio.Cancellable();
  const cancelledResult = loadProviderCatalog("kraken", "BTC", cancelled);
  const cancelledOutcome = cancelledResult.then(
    () => ({ rejected: false }),
    () => ({ rejected: true }),
  );
  await Promise.resolve();
  await Promise.resolve();
  cancelled.cancel();
  const finalCancellation = await cancelledOutcome;
  assert(finalCancellation.rejected, "Cancelled final subscriber received a result");
  assert(sharedCancellable?.is_cancelled() === true, "Last subscriber did not cancel shared work");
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
  const retry = loadProviderCatalog("kraken", "BTC", new Gio.Cancellable());
  await Promise.resolve();
  await Promise.resolve();
  assert(readFetchCount() === beforeRetry + 1, "Cancelled late response populated the cache");
  retryResponse.resolve(catalogResponse);
  await retry;
}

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
  const firstResult = loadProviderCatalog("kraken", "BTC", first);
  const firstOutcome = firstResult.then(
    () => ({ rejected: false }),
    () => ({ rejected: true }),
  );
  const secondResult = loadProviderCatalog("kraken", "BTC", second);
  await Promise.resolve();
  await Promise.resolve();
  assert(readFetchCount() === 1, "Concurrent catalog loads were not shared");
  first.cancel();
  const firstCancellation = await firstOutcome;
  assert(firstCancellation.rejected, "Cancelled subscriber received a result");
  assert(sharedCancellable?.is_cancelled() === false, "One subscriber cancelled shared work");
  complete(catalogResponse);
  await secondResult;
  assert(readFetchCount() === 1, "Shared request unexpectedly refetched");
  const cached = await loadProviderCatalog("kraken", "BTC", new Gio.Cancellable());
  assert(!cached.stale && readFetchCount() === 1, "Successful result was not cached");
  await checkStaleFallback();
  await checkCacheKeyCapabilities(catalogResponse);

  await checkCancelledFinalSubscriber();
  setCatalogFetcherForTests(undefined);
}

export function checkBaseConditionedGtkChoices(): void {
  const editor = new Adw.ExpanderRow();
  const baseEntry = new Adw.EntryRow({ text: "BTC" });
  const quoteEntry = new Adw.EntryRow({ text: "JPY" });
  const status = new Adw.ActionRow();
  const options = parseIndicator(JSON.stringify({ api: "coinbase", base: "BTC", quote: "JPY" }));
  let changed = 0;
  quoteEntry.connect("notify::text", () => {
    syncMarketChoices(options);
  });
  showMarketChoices(
    editor,
    { base: "BTC", kind: "base-quotes", quotes: ["EUR", "USD"] },
    true,
    options,
    baseEntry,
    quoteEntry,
    () => {
      changed += 1;
    },
    status,
    (value) => value,
  );
  let row: Adw.ActionRow | undefined;
  let dropdown: Gtk.DropDown | undefined;
  function findDropdown(widget: Gtk.Widget): void {
    if (widget instanceof Adw.ActionRow && widget.title === "Suggested quote") {
      row = widget;
    }
    if (widget instanceof Gtk.DropDown) {
      dropdown = widget;
    }
    for (let child = widget.get_first_child(); child !== null; child = child.get_next_sibling()) {
      findDropdown(child);
    }
  }
  findDropdown(editor);
  assert(row !== undefined, "Base-conditioned quote row missing");
  assert(dropdown !== undefined, "Base-conditioned quote selector missing");
  assert(
    typeof status.subtitle === "string" && status.subtitle.includes("stale"),
    "Stale rates were not identified in GTK status",
  );
  dropdown.selected = 1;
  assert(options.quote === "EUR" && quoteEntry.text === "EUR", "Quote suggestion was not applied");
  assert(changed === 1, "Quote suggestion did not mark the editor changed");
  options.quote = "JPY";
  quoteEntry.text = "JPY";
  syncMarketChoices(options);
  const preservedQuote = (): string => quoteEntry.text;
  const beforeBaseChange = preservedQuote();
  options.base = "ETH";
  baseEntry.text = "ETH";
  syncMarketChoices(options);
  const { model } = dropdown;
  assert(
    model instanceof Gtk.StringList && model.get_n_items() === 1,
    "Base change retained incompatible rates",
  );
  assert(preservedQuote() === beforeBaseChange, "Base change overwrote the user's quote value");
  options.base = "BTC";
  baseEntry.text = "BTC";
  syncMarketChoices(options);
  const stableModel = dropdown.model;
  options.quote = "USD";
  quoteEntry.text = "USD";
  syncMarketChoices(options);
  assert(dropdown.model === stableModel, "Unchanged rate suggestions recreated the GTK model");
}

export function checkCoinGeckoTargetGtkChoices(): void {
  const editor = new Adw.ExpanderRow();
  const baseEntry = new Adw.EntryRow({ text: "bitcoin" });
  const quoteEntry = new Adw.EntryRow({ text: "EUR" });
  const status = new Adw.ActionRow();
  let changed = false;
  const options = parseIndicator(
    JSON.stringify({ api: "coingecko", base: "bitcoin", quote: "EUR" }),
  );
  showMarketChoices(
    editor,
    { base: "BITCOIN", kind: "base-targets", quotes: ["USD", "USDT"] },
    true,
    options,
    baseEntry,
    quoteEntry,
    () => {
      changed = true;
    },
    status,
    (value) => value,
  );
  const dropdown = findFirstDropdown(editor);
  assert(dropdown !== null, "CoinGecko target selector missing");
  assert(
    typeof status.subtitle === "string" && status.subtitle.includes("stale exchange ticker target"),
    "CoinGecko target suggestions were not identified as stale exchange tickers",
  );
  assert(quoteEntry.text === "EUR", "Incompatible manual target was overwritten");
  dropdown.selected = 2;
  const quoteText = (): string => quoteEntry.text;
  assert(options.quote === "USDT" && quoteText() === "USDT", "CoinGecko target was not applied");
  assert(changed, "CoinGecko target selection did not mark the editor changed");
  options.base = "ethereum";
  baseEntry.text = "ethereum";
  syncMarketChoices(options);
  assert(dropdown.selected === 0, "CoinGecko suggestions remained selected after coin ID changed");
  assert(quoteText() === "USDT", "Coin ID change overwrote the manual target");
}
