import Gio from "gi://Gio";
import { getJSON } from "../http.js";
import { getProvider } from "../providers/index.js";
import type { ProviderSuggestions } from "../providers/base-provider.js";
import { validateSymbol } from "../validation.js";

const MILLISECONDS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const FRESH_HOURS = 6;
const MAX_CACHE_PROVIDERS = 8;
const FRESH_MS = FRESH_HOURS * MINUTES_PER_HOUR * SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND;
const MAX_CATALOG_PAIRS = 20_000;
const MAX_QUOTE_SUGGESTIONS = 2000;
const cache = new Map<string, { catalog: ProviderSuggestions; fetchedAt: number }>();
function catalogCacheKey(key: string, baseConditioned: boolean, base: string): string {
  return baseConditioned ? `${key}:${validateSymbol(base).toUpperCase()}` : key;
}

interface SharedRequest {
  readonly cancellable: Gio.Cancellable;
  readonly promise: Promise<ProviderSuggestions>;
  subscribers: number;
}
const pending = new Map<string, SharedRequest>();
let fetchCatalog = getJSON;

// Allows deterministic offline coverage of the shared-request lifecycle.
export function setCatalogFetcherForTests(
  fetcher: typeof getJSON | undefined,
  preserveCache = false,
): void {
  fetchCatalog = fetcher ?? getJSON;
  if (!preserveCache) {
    cache.clear();
  }
  for (const request of pending.values()) {
    request.cancellable.cancel();
  }
  pending.clear();
}

export function expireProviderCatalogForTests(key: string, base: string): void {
  const provider = getProvider(key);
  const cacheKey = catalogCacheKey(key, provider.catalogBaseConditioned, base);
  const cached = cache.get(cacheKey);
  if (cached !== undefined) {
    cached.fetchedAt = 0;
  }
}

export interface CatalogResult {
  readonly catalog: ProviderSuggestions;
  readonly stale: boolean;
}

function createSharedRequest(
  cacheKey: string,
  provider: ReturnType<typeof getProvider>,
  base: string,
): SharedRequest {
  const cancellable = new Gio.Cancellable();
  const promise = (async (): Promise<ProviderSuggestions> => {
    const raw = await fetchCatalog(provider.catalogUrl?.(base) ?? "", {
      cancellable,
      userAgent: "gnome-shell-market-quotes/preferences",
    });
    if (cancellable.is_cancelled()) {
      throw new Error("Catalog request cancelled");
    }
    const validated = provider.loadCatalog?.(raw, base);
    if (
      validated === undefined ||
      (validated.kind === "base-quotes" || validated.kind === "base-targets"
        ? validated.quotes.length > MAX_QUOTE_SUGGESTIONS
        : validated.pairs.length > MAX_CATALOG_PAIRS)
    ) {
      throw new Error("Invalid market catalog");
    }
    if (cancellable.is_cancelled()) {
      throw new Error("Catalog request cancelled");
    }
    cache.delete(cacheKey);
    cache.set(cacheKey, { catalog: validated, fetchedAt: Date.now() });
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
  pending.set(cacheKey, shared);
  promise.then(
    () => {
      if (pending.get(cacheKey) === shared) {
        pending.delete(cacheKey);
      }
    },
    () => {
      if (pending.get(cacheKey) === shared) {
        pending.delete(cacheKey);
      }
    },
  );
  return shared;
}

export async function loadProviderCatalog(
  key: string,
  base: string,
  cancellable: Gio.Cancellable,
): Promise<CatalogResult> {
  if (cancellable.is_cancelled()) {
    throw new Error("Catalog request cancelled");
  }
  const provider = getProvider(key);
  if (provider.catalogUrl === undefined || provider.loadCatalog === undefined) {
    throw new Error("Market discovery is unavailable for this provider");
  }
  const cacheKey = catalogCacheKey(key, provider.catalogBaseConditioned, base);
  const cached = cache.get(cacheKey);
  if (cached !== undefined && Date.now() - cached.fetchedAt < FRESH_MS) {
    return { catalog: cached.catalog, stale: false };
  }
  let request = pending.get(cacheKey);
  if (request !== undefined && request.cancellable.is_cancelled()) {
    if (pending.get(cacheKey) === request) {
      pending.delete(cacheKey);
    }
    request = undefined;
  }
  request ??= createSharedRequest(cacheKey, provider, base);
  request.subscribers += 1;
  let cancelId = 0;
  const cancelled = new Promise<never>((_resolve, reject) => {
    cancelId = cancellable.connect(() => {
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
    if (request.subscribers === 0 && pending.get(cacheKey) === request) {
      request.cancellable.cancel();
      pending.delete(cacheKey);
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
