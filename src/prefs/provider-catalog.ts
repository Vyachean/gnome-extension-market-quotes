import type Gio from "gi://Gio";
import { getJSON } from "../http.js";
import { getProvider } from "../providers/index.js";
import type { MarketCatalog } from "../providers/base-provider.js";

const MILLISECONDS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const FRESH_HOURS = 6;
const MAX_CATALOG_PAIRS = 20_000;
const FRESH_MS = FRESH_HOURS * MINUTES_PER_HOUR * SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND;
const MAX_CACHE_PROVIDERS = 8;
// Valid catalogs are kept in memory for six hours and may be shown stale after a failed refresh.
const cache = new Map<string, { catalog: MarketCatalog; fetchedAt: number }>();
const pending = new Map<string, Promise<MarketCatalog>>();
const active = new Map<string, Gio.Cancellable>();

export interface CatalogResult {
  readonly catalog: MarketCatalog;
  readonly stale: boolean;
}

export async function loadProviderCatalog(
  key: string,
  cancellable: Gio.Cancellable,
): Promise<CatalogResult> {
  const provider = getProvider(key);
  if (provider.catalogUrl === undefined || provider.loadCatalog === undefined) {
    throw new Error("Market discovery is unavailable for this provider");
  }
  const cached = cache.get(key);
  if (cached !== undefined && Date.now() - cached.fetchedAt < FRESH_MS) {
    return { catalog: cached.catalog, stale: false };
  }
  let request = pending.get(key);
  if (request === undefined) {
    request = (async () => {
      active.set(key, cancellable);
      let raw: unknown;
      try {
        raw = await getJSON(provider.catalogUrl?.() ?? "", {
          cancellable,
          userAgent: "gnome-extension-market-quotes/preferences",
        });
      } finally {
        if (active.get(key) === cancellable) {
          active.delete(key);
        }
      }
      const validated = provider.loadCatalog?.(raw);
      if (validated === undefined || validated.pairs.length > MAX_CATALOG_PAIRS) {
        throw new Error("Invalid market catalog");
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
    pending.set(key, request);
    request.then(
      () => {
        if (pending.get(key) === request) {
          pending.delete(key);
        }
      },
      () => {
        if (pending.get(key) === request) {
          pending.delete(key);
        }
      },
    );
  }
  try {
    return { catalog: await request, stale: false };
  } catch (error: unknown) {
    if (cached !== undefined && !cancellable.is_cancelled()) {
      return { catalog: cached.catalog, stale: true };
    }
    throw error;
  }
}

export function cancelProviderCatalogRequests(): void {
  for (const cancellable of active.values()) {
    cancellable.cancel();
  }
  active.clear();
  pending.clear();
}

export function cancelProviderCatalogRequest(key: string): void {
  const cancellable = active.get(key);
  cancellable?.cancel();
  active.delete(key);
  pending.delete(key);
}
