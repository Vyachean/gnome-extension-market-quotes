import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { getJSON } from "../http.js";
import { getProvider } from "../providers/index.js";
import type { ProviderSuggestions } from "../providers/base-provider.js";
import { validateSymbol } from "../validation.js";

const MILLISECONDS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const FRESH_HOURS = 6;
const STALE_DAYS = 30;
const MAX_CACHE_PROVIDERS = 8;
const FRESH_MS = FRESH_HOURS * MINUTES_PER_HOUR * SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND;
const STALE_MS = STALE_DAYS * 24 * FRESH_MS;
const CACHE_VERSION = 1;
const MAX_CACHE_BYTES = 4 * 1024 * 1024;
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
let persistentRead = false;

function cacheFile(): Gio.File | undefined {
  const root = GLib.getenv("XDG_CACHE_HOME") ?? GLib.get_user_cache_dir();
  if (!GLib.path_is_absolute(root) || root.includes("\0")) return undefined;
  const dir = Gio.File.new_for_path(GLib.build_filenamev([root, "market-quotes"]));
  const path = dir.get_path();
  if (path === null || !path.startsWith(`${root}/`)) return undefined;
  return dir.get_child("provider-catalog-v1.json");
}

function readPersistentCache(): void {
  if (persistentRead) return;
  persistentRead = true;
  try {
    const file = cacheFile();
    if (file === undefined) return;
    const info = file.query_info(
      "standard::type,standard::size,unix::mode",
      Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
      null,
    );
    if (
      info.get_file_type() !== Gio.FileType.REGULAR ||
      (info.get_attribute_uint32("unix::mode") & 0o077) !== 0 ||
      info.get_size() > MAX_CACHE_BYTES
    )
      return;
    const [ok, bytes] = file.load_contents(null);
    if (!ok || bytes.length > MAX_CACHE_BYTES) return;
    const parsed: unknown = JSON.parse(new TextDecoder().decode(bytes));
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return;
    const doc = parsed as Record<string, unknown>;
    if (
      doc["version"] !== CACHE_VERSION ||
      !Array.isArray(doc["entries"]) ||
      doc["entries"].length > MAX_CACHE_PROVIDERS
    )
      return;
    const now = Date.now();
    for (const raw of doc["entries"]) {
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
      const entry = raw as Record<string, unknown>;
      if (
        typeof entry["key"] !== "string" ||
        typeof entry["base"] !== "string" ||
        typeof entry["conditioned"] !== "boolean" ||
        typeof entry["fetchedAt"] !== "number" ||
        !Number.isSafeInteger(entry["fetchedAt"]) ||
        entry["fetchedAt"] > now ||
        now - entry["fetchedAt"] > STALE_MS
      )
        continue;
      try {
        const provider = getProvider(entry["key"]);
        const normalizedBase = provider.catalogBaseConditioned
          ? validateSymbol(entry["base"]).toUpperCase()
          : "";
        const expectedKey = provider.catalogBaseConditioned
          ? `${entry["key"]}:${normalizedBase}`
          : entry["key"];
        if (
          entry["conditioned"] !== provider.catalogBaseConditioned ||
          entry["base"] !== normalizedBase ||
          entry["key"] !== entry["key"].trim() ||
          catalogCacheKey(entry["key"], provider.catalogBaseConditioned, normalizedBase) !==
            expectedKey
        )
          continue;
        const value = entry["catalog"];
        if (typeof value !== "object" || value === null || Array.isArray(value)) continue;
        const catalog = value as Record<string, unknown>;
        if (catalog["kind"] === "base-quotes" || catalog["kind"] === "base-targets") {
          if (
            !provider.catalogBaseConditioned ||
            catalog["base"] !== normalizedBase ||
            !Array.isArray(catalog["quotes"]) ||
            catalog["quotes"].length === 0 ||
            catalog["quotes"].length > MAX_QUOTE_SUGGESTIONS ||
            !catalog["quotes"].every(
              (symbol) => typeof symbol === "string" && validateSymbol(symbol) === symbol,
            )
          )
            continue;
        } else {
          if (
            provider.catalogBaseConditioned ||
            (catalog["kind"] !== undefined && catalog["kind"] !== "pairs") ||
            !Array.isArray(catalog["pairs"]) ||
            catalog["pairs"].length === 0 ||
            catalog["pairs"].length > MAX_CATALOG_PAIRS ||
            typeof catalog["exhaustive"] !== "boolean"
          )
            continue;
          if (
            !catalog["pairs"].every((pair) => {
              if (typeof pair !== "object" || pair === null || Array.isArray(pair)) return false;
              const row = pair as Record<string, unknown>;
              try {
                return (
                  typeof row["base"] === "string" &&
                  typeof row["quote"] === "string" &&
                  validateSymbol(row["base"]) === row["base"] &&
                  validateSymbol(row["quote"]) === row["quote"] &&
                  (row["baseName"] === undefined ||
                    (typeof row["baseName"] === "string" && row["baseName"].length <= 128)) &&
                  (row["quoteName"] === undefined ||
                    (typeof row["quoteName"] === "string" && row["quoteName"].length <= 128))
                );
              } catch {
                return false;
              }
            })
          )
            continue;
        }
        cache.set(expectedKey, {
          catalog: value as ProviderSuggestions,
          fetchedAt: entry["fetchedAt"],
        });
      } catch {
        /* Ignore malformed individual entries. */
      }
    }
  } catch {
    /* Missing or invalid files are cold cache misses. */
  }
}

function writePersistentCache(): void {
  try {
    const file = cacheFile();
    if (file === undefined) return;
    const dir = file.get_parent();
    if (dir === null) return;
    try {
      dir.make_directory_with_parents(null);
    } catch {
      /* Existing directory is expected. */
    }
    const dirPath = dir.get_path();
    if (dirPath === null) return;
    GLib.chmod(dirPath, 0o700);
    const entries = [...cache.entries()].slice(-MAX_CACHE_PROVIDERS).map(([key, value]) => {
      const split = key.indexOf(":");
      return {
        key: split < 0 ? key : key.slice(0, split),
        base: split < 0 ? "" : key.slice(split + 1),
        conditioned: split >= 0,
        fetchedAt: value.fetchedAt,
        catalog: value.catalog,
      };
    });
    const bytes = new TextEncoder().encode(JSON.stringify({ version: CACHE_VERSION, entries }));
    if (bytes.length > MAX_CACHE_BYTES) return;
    const tmp = dir.get_child(`.provider-catalog-${GLib.uuid_string_random()}.tmp`);
    const stream = tmp.create(Gio.FileCreateFlags.PRIVATE, null);
    stream.write_all(bytes, null);
    stream.close(null);
    const tmpPath = tmp.get_path();
    if (tmpPath !== null) GLib.chmod(tmpPath, 0o600);
    if (file.query_exists(null)) {
      const info = file.query_info(
        "standard::type",
        Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
        null,
      );
      if (info.get_file_type() !== Gio.FileType.REGULAR) {
        tmp.delete(null);
        return;
      }
    }
    tmp.move(file, Gio.FileCopyFlags.OVERWRITE, null, null);
  } catch {
    /* Disk cache failure must not invalidate a successful network result. */
  }
}

export interface CatalogResult {
  readonly catalog: ProviderSuggestions;
  readonly stale: boolean;
}

export function readCachedProviderCatalog(key: string, base: string): CatalogResult | undefined {
  readPersistentCache();
  const provider = getProvider(key);
  const entry = cache.get(catalogCacheKey(key, provider.catalogBaseConditioned, base));
  if (entry === undefined || Date.now() - entry["fetchedAt"] > STALE_MS) return undefined;
  return { catalog: entry["catalog"], stale: Date.now() - entry["fetchedAt"] >= FRESH_MS };
}

// Allows deterministic offline coverage of the shared-request lifecycle.
export function setCatalogFetcherForTests(
  fetcher: typeof getJSON | undefined,
  preserveCache = false,
): void {
  fetchCatalog = fetcher ?? getJSON;
  persistentRead = false;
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
    cached.fetchedAt = 0;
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
    writePersistentCache();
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
      failedUntil.set(cacheKey, Date.now() + 30_000);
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
  readPersistentCache();
  const provider = getProvider(key);
  if (provider.catalogUrl === undefined || provider.loadCatalog === undefined) {
    throw new Error("Market discovery is unavailable for this provider");
  }
  const cacheKey = catalogCacheKey(key, provider.catalogBaseConditioned, base);
  const cached = cache.get(cacheKey);
  if (cached !== undefined && Date.now() - cached.fetchedAt < FRESH_MS) {
    return { catalog: cached.catalog, stale: false };
  }
  if (
    cached !== undefined &&
    Date.now() - cached.fetchedAt <= STALE_MS &&
    (failedUntil.get(cacheKey) ?? 0) > Date.now()
  ) {
    return { catalog: cached.catalog, stale: true };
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
