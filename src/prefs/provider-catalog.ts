import Gio from "gi://Gio";
import { getJSON } from "../http.js";
import { getProvider } from "../providers/index.js";
import type { MarketCatalog } from "../providers/base-provider.js";

const MILLISECONDS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const FRESH_HOURS = 6;
const MAX_CACHE_PROVIDERS = 8;
const FRESH_MS = FRESH_HOURS * MINUTES_PER_HOUR * SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND;
const MAX_CATALOG_PAIRS = 20_000;
const cache = new Map<string, { catalog: MarketCatalog; fetchedAt: number }>();
interface SharedRequest {
  readonly cancellable: Gio.Cancellable;
  readonly promise: Promise<MarketCatalog>;
  subscribers: number;
}
const pending = new Map<string, SharedRequest>();
let fetchCatalog = getJSON;

// Allows deterministic offline coverage of the shared-request lifecycle.
export function setCatalogFetcherForTests(fetcher: typeof getJSON | undefined): void {
  fetchCatalog = fetcher ?? getJSON;
  cache.clear();
  for (const request of pending.values()) {
    request.cancellable.cancel();
  }
  pending.clear();
}

export interface CatalogResult {
  readonly catalog: MarketCatalog;
  readonly stale: boolean;
}

function createSharedRequest(key: string, provider: ReturnType<typeof getProvider>): SharedRequest {
  const cancellable = new Gio.Cancellable();
  const promise = (async (): Promise<MarketCatalog> => {
    const raw = await fetchCatalog(provider.catalogUrl?.() ?? "", {
      cancellable,
      userAgent: "gnome-shell-market-quotes/preferences",
    });
    if (cancellable.is_cancelled()) {
      throw new Error("Catalog request cancelled");
    }
    const validated = provider.loadCatalog?.(raw);
    if (validated === undefined || validated.pairs.length > MAX_CATALOG_PAIRS) {
      throw new Error("Invalid market catalog");
    }
    if (cancellable.is_cancelled()) {
      throw new Error("Catalog request cancelled");
    }
    cache.delete(key);
    cache.set(key, { catalog: validated, fetchedAt: Date.now() });
    while (cache.size > MAX_CACHE_PROVIDERS) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      cache.delete(oldest);
    }
    return validated;
  })();
  const shared = { cancellable, promise, subscribers: 0 };
  pending.set(key, shared);
  promise.then(
    () => {
      if (pending.get(key) === shared) {
        pending.delete(key);
      }
    },
    () => {
      if (pending.get(key) === shared) {
        pending.delete(key);
      }
    },
  );
  return shared;
}

export async function loadProviderCatalog(
  key: string,
  cancellable: Gio.Cancellable,
): Promise<CatalogResult> {
  if (cancellable.is_cancelled()) {
    throw new Error("Catalog request cancelled");
  }
  const provider = getProvider(key);
  if (provider.catalogUrl === undefined || provider.loadCatalog === undefined) {
    throw new Error("Market discovery is unavailable for this provider");
  }
  const cached = cache.get(key);
  if (cached !== undefined && Date.now() - cached.fetchedAt < FRESH_MS) {
    return { catalog: cached.catalog, stale: false };
  }
  let request = pending.get(key);
  if (request !== undefined && request.cancellable.is_cancelled()) {
    if (pending.get(key) === request) {
      pending.delete(key);
    }
    request = undefined;
  }
  request ??= createSharedRequest(key, provider);
  request.subscribers += 1;
  let cancelId = 0;
  const cancelled = new Promise<never>((_resolve, reject) => {
    cancelId = cancellable.connect("cancelled", () => {
      reject(new Error("Catalog request cancelled"));
    });
  });
  try {
    return { catalog: await Promise.race([request.promise, cancelled]), stale: false };
  } catch (error: unknown) {
    if (cached !== undefined && !cancellable.is_cancelled()) {
      return { catalog: cached.catalog, stale: true };
    }
    throw error;
  } finally {
    if (cancelId !== 0) {
      cancellable.disconnect(cancelId);
    }
    request.subscribers -= 1;
    if (request.subscribers === 0 && pending.get(key) === request) {
      request.cancellable.cancel();
      pending.delete(key);
    }
  }
}

export function cancelProviderCatalogRequests(): void {
  for (const request of pending.values()) {
    request.cancellable.cancel();
  }
  pending.clear();
}

// Retained for callers that need to invalidate a provider's shared pending work.
export function cancelProviderCatalogRequest(key: string): void {
  const request = pending.get(key);
  request?.cancellable.cancel();
  if (request !== undefined) {
    pending.delete(key);
  }
}
