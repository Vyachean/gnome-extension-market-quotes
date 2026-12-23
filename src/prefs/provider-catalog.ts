import Gio from "gi://Gio";
import { getJSON } from "../http.js";
import { getProvider } from "../providers/index.js";
import type { ProviderSuggestions } from "../providers/base-provider.js";
import { validateSymbol } from "../validation.js";
import {
  readProviderCatalogCache,
  writeProviderCatalogCache,
} from "./provider-catalog-cache-io.js";
import { parsePersistedCatalogEnvelope } from "./provider-catalog-cache-parser.js";

const KIBIBYTE = 1024;
const MAX_CACHE_KIBIBYTES = 4;
const NO_SEPARATOR = -1;
const MINUTES_PER_HOUR = 60;
const SECONDS_PER_MINUTE = 60;
const MILLISECONDS_PER_SECOND = 1000;
const HOURS_PER_DAY = 24;
const FAILURE_BACKOFF_MS = 30_000;
const FRESH_HOURS = 6;
const HOUR_MS = MINUTES_PER_HOUR * SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND;
const STALE_DAYS = 30;
const MAX_CACHE_PROVIDERS = 8;
const FRESH_MS = FRESH_HOURS * HOUR_MS;
const STALE_MS = STALE_DAYS * HOURS_PER_DAY * HOUR_MS;
const CACHE_VERSION = 1;
const MAX_CACHE_BYTES = MAX_CACHE_KIBIBYTES * KIBIBYTE * KIBIBYTE;
const MAX_CATALOG_PAIRS = 20_000;
const MAX_QUOTE_SUGGESTIONS = 2000;
const cache = new Map<string, { catalog: ProviderSuggestions; fetchedAt: number }>();
const failedUntil = new Map<string, number>();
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
let persistentRead: Promise<void> | undefined;
let pendingSave: Promise<void> | undefined;
const saveState = { dirty: false };
let persistenceEnabled = true;

async function readPersistentCacheOnce(): Promise<void> {
  try {
    const bytes = await readProviderCatalogCache();
    if (bytes === undefined) {
      return;
    }
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    const entries = parsePersistedCatalogEnvelope(parsed);
    if (entries === undefined) {
      return;
    }
    for (const entry of entries) {
      const cacheKey = catalogCacheKey(entry.key, entry.conditioned, entry.base);
      cache.set(cacheKey, { catalog: entry.catalog, fetchedAt: entry.fetchedAt });
    }
  } catch {
    // Invalid or inaccessible cache files are cold misses.
  }
}

function readPersistentCache(): Promise<void> {
  if (!persistenceEnabled) {
    return Promise.resolve();
  }
  persistentRead ??= readPersistentCacheOnce();
  return persistentRead;
}

async function writePersistentCacheOnce(): Promise<void> {
  try {
    const entries = [...cache.entries()].slice(-MAX_CACHE_PROVIDERS).map(([key, value]) => {
      const split = key.indexOf(":");
      return {
        base: split === NO_SEPARATOR ? "" : key.slice(split + 1),
        catalog: value.catalog,
        conditioned: split !== NO_SEPARATOR,
        fetchedAt: value.fetchedAt,
        key: split === NO_SEPARATOR ? key : key.slice(0, split),
      };
    });
    let bytes = new TextEncoder().encode(JSON.stringify({ entries, version: CACHE_VERSION }));
    while (bytes.length > MAX_CACHE_BYTES && entries.length > 0) {
      entries.shift();
      bytes = new TextEncoder().encode(JSON.stringify({ entries, version: CACHE_VERSION }));
    }
    if (bytes.length > MAX_CACHE_BYTES) {
      return;
    }
    await writeProviderCatalogCache(bytes);
  } catch {
    // Disk cache failure must not invalidate a successful network result.
  }
}

function writePersistentCache(): Promise<void> {
  if (!persistenceEnabled) {
    return Promise.resolve();
  }
  if (pendingSave !== undefined) {
    saveState.dirty = true;
    return pendingSave;
  }
  pendingSave = (async () => {
    for (;;) {
      saveState.dirty = false;
      // A second bounded snapshot is required if data changed during the write.
      // oxlint-disable-next-line eslint/no-await-in-loop -- preserve the latest concurrent snapshot
      await writePersistentCacheOnce();
      if (!saveState.dirty) {
        break;
      }
    }
  })().finally(() => {
    pendingSave = undefined;
  });
  return pendingSave;
}

export interface CatalogResult {
  readonly catalog: ProviderSuggestions;
  readonly stale: boolean;
}

export async function readCachedProviderCatalog(
  key: string,
  base: string,
): Promise<CatalogResult | undefined> {
  await readPersistentCache();
  const provider = getProvider(key);
  const entry = cache.get(catalogCacheKey(key, provider.catalogBaseConditioned, base));
  if (entry === undefined || Date.now() - entry.fetchedAt > STALE_MS) {
    return undefined;
  }
  return { catalog: entry.catalog, stale: Date.now() - entry.fetchedAt >= FRESH_MS };
}

// Allows deterministic offline coverage of the shared-request lifecycle.
export function setCatalogFetcherForTests(
  fetcher: typeof getJSON | undefined,
  preserveCache = false,
  allowPersistence = false,
): void {
  fetchCatalog = fetcher ?? getJSON;
  persistenceEnabled = fetcher === undefined || allowPersistence;
  if (!preserveCache) {
    persistentRead = undefined;
  }
  if (!preserveCache) {
    cache.clear();
  }
  for (const request of pending.values()) {
    request.cancellable.cancel();
  }
  pending.clear();
  failedUntil.clear();
}

export function expireProviderCatalogForTests(key: string, base: string): void {
  const provider = getProvider(key);
  const cacheKey = catalogCacheKey(key, provider.catalogBaseConditioned, base);
  const cached = cache.get(cacheKey);
  if (cached !== undefined) {
    cached.fetchedAt = Date.now() - FRESH_MS - 1;
  }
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
    failedUntil.delete(cacheKey);
    while (cache.size > MAX_CACHE_PROVIDERS) {
      const oldest = cache.keys().next().value;
      if (oldest === undefined) {
        break;
      }
      cache.delete(oldest);
    }
    await writePersistentCache();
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
      if (!shared.cancellable.is_cancelled()) {
        failedUntil.delete(cacheKey);
        failedUntil.set(cacheKey, Date.now() + FAILURE_BACKOFF_MS);
        while (failedUntil.size > MAX_CACHE_PROVIDERS) {
          const oldest = failedUntil.keys().next().value;
          if (oldest === undefined) {
            break;
          }
          failedUntil.delete(oldest);
        }
      }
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
  await readPersistentCache();
  const provider = getProvider(key);
  if (provider.catalogUrl === undefined || provider.loadCatalog === undefined) {
    throw new Error("Market discovery is unavailable for this provider");
  }
  const cacheKey = catalogCacheKey(key, provider.catalogBaseConditioned, base);
  const cached = cache.get(cacheKey);
  if (cached !== undefined && Date.now() - cached.fetchedAt < FRESH_MS) {
    return { catalog: cached.catalog, stale: false };
  }
  if ((failedUntil.get(cacheKey) ?? 0) > Date.now()) {
    if (cached !== undefined && Date.now() - cached.fetchedAt <= STALE_MS) {
      return { catalog: cached.catalog, stale: true };
    }
    throw new Error("Market catalog request is temporarily backed off");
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
    if (
      cached !== undefined &&
      !cancellable.is_cancelled() &&
      Date.now() - cached.fetchedAt <= STALE_MS &&
      cached.fetchedAt <= Date.now()
    ) {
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
