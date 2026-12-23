import Gio from "gi://Gio";
import GLib from "gi://GLib";
import { getJSON } from "../http.js";
import { getProvider } from "../providers/index.js";
import type { ProviderSuggestions } from "../providers/base-provider.js";
import { validateSymbol } from "../validation.js";
import { parsePersistedCatalogEnvelope } from "./provider-catalog-cache-parser.js";

const MILLISECONDS_PER_SECOND = 1000;
const SECONDS_PER_MINUTE = 60;
const MINUTES_PER_HOUR = 60;
const FRESH_HOURS = 6;
const STALE_DAYS = 30;
const MAX_CACHE_PROVIDERS = 8;
const FRESH_MS = FRESH_HOURS * MINUTES_PER_HOUR * SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND;
const HOURS_PER_DAY = 24;
const STALE_MS = STALE_DAYS * HOURS_PER_DAY * FRESH_MS;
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
let persistentRead: Promise<void> | undefined;
let pendingSave: Promise<void> | undefined;
let saveDirty = false;
let persistenceEnabled = true;

function queryInfo(file: Gio.File): Gio.FileInfo {
  return file.query_info(
    "standard::type,standard::size,unix::uid,unix::mode",
    Gio.FileQueryInfoFlags.NOFOLLOW_SYMLINKS,
    null,
  );
}

function currentUid(): number {
  return new Gio.Credentials().get_unix_user();
}

function cacheFile(): Gio.File | undefined {
  const root = GLib.getenv("XDG_CACHE_HOME") ?? GLib.get_user_cache_dir();
  if (!GLib.path_is_absolute(root) || root.includes("\0")) {
    return undefined;
  }
  const dir = Gio.File.new_for_path(GLib.build_filenamev([root, "market-quotes"]));
  const path = dir.get_path();
  if (path === null || !path.startsWith(`${root}/`)) {
    return undefined;
  }
  return dir.get_child("provider-catalog-v1.json");
}

function safeCacheFile(): Gio.File | undefined {
  const file = cacheFile();
  if (file === undefined) {
    return undefined;
  }
  const dir = file.get_parent();
  const root = dir?.get_parent();
  if (dir === null || dir === undefined || root === null || root === undefined) {
    return undefined;
  }
  try {
    const owner = currentUid();
    const rootInfo = queryInfo(root);
    if (
      rootInfo.get_file_type() !== Gio.FileType.DIRECTORY ||
      rootInfo.get_attribute_uint32("unix::uid") !== owner ||
      (rootInfo.get_attribute_uint32("unix::mode") & 0o022) !== 0
    ) {
      return undefined;
    }
    const rootPath = root.get_path();
    const dirPath = dir.get_path();
    if (rootPath === null || dirPath !== `${rootPath}/market-quotes`) {
      return undefined;
    }
    let ancestor = Gio.File.new_for_path("/");
    for (const part of rootPath.split("/").filter(Boolean)) {
      ancestor = ancestor.get_child(part);
      const info = queryInfo(ancestor);
      if (
        info.get_file_type() !== Gio.FileType.DIRECTORY ||
        ![0, owner].includes(info.get_attribute_uint32("unix::uid")) ||
        (info.get_attribute_uint32("unix::mode") & 0o022) !== 0
      ) {
        return undefined;
      }
    }
    try {
      const info = queryInfo(dir);
      if (
        info.get_file_type() !== Gio.FileType.DIRECTORY ||
        info.get_attribute_uint32("unix::uid") !== owner ||
        (info.get_attribute_uint32("unix::mode") & 0o077) !== 0
      ) {
        return undefined;
      }
    } catch {
      if (GLib.mkdir_with_parents(dirPath, 0o700) !== 0) {
        return undefined;
      }
      const info = queryInfo(dir);
      if (
        info.get_file_type() !== Gio.FileType.DIRECTORY ||
        info.get_attribute_uint32("unix::uid") !== owner ||
        (info.get_attribute_uint32("unix::mode") & 0o077) !== 0
      ) {
        return undefined;
      }
    }
    try {
      const info = queryInfo(file);
      if (
        info.get_file_type() !== Gio.FileType.REGULAR ||
        info.get_attribute_uint32("unix::uid") !== owner ||
        (info.get_attribute_uint32("unix::mode") & 0o077) !== 0
      ) {
        return undefined;
      }
    } catch {
      // A missing leaf is safe; dangling symlinks are returned by NOFOLLOW query_info.
    }
    return file;
  } catch {
    return undefined;
  }
}

function readPersistentCache(): Promise<void> {
  if (!persistenceEnabled) return Promise.resolve();
  persistentRead ??= readPersistentCacheOnce();
  return persistentRead;
}

async function readPersistentCacheOnce(): Promise<void> {
  try {
    const file = safeCacheFile();
    if (file === undefined) return;
    const info = queryInfo(file);
    if (info.get_file_type() !== Gio.FileType.REGULAR || info.get_size() > MAX_CACHE_BYTES) return;
    const stream = await new Promise<Gio.FileInputStream>((resolve, reject) => {
      file.read_async(GLib.PRIORITY_DEFAULT, null, (_source, result) => {
        try {
          resolve(file.read_finish(result));
        } catch (error: unknown) {
          reject(error instanceof Error ? error : new Error(String(error)));
        }
      });
    });
    const chunks: Uint8Array[] = [];
    let length = 0;
    try {
      for (;;) {
        const chunk = await new Promise<GLib.Bytes>((resolve, reject) => {
          stream.read_bytes_async(16_384, GLib.PRIORITY_DEFAULT, null, (_source, result) => {
            try {
              resolve(stream.read_bytes_finish(result));
            } catch (error: unknown) {
              reject(error instanceof Error ? error : new Error(String(error)));
            }
          });
        });
        const data = chunk.get_data();
        if (data === null || data.length === 0) break;
        length += data.length;
        if (length > MAX_CACHE_BYTES) return;
        chunks.push(data);
      }
    } finally {
      await closeStream(stream);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.length;
    }
    const parsed: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
    const entries = parsePersistedCatalogEnvelope(parsed);
    if (entries === undefined) return;
    for (const entry of entries) {
      const cacheKey = catalogCacheKey(entry.key, entry.conditioned, entry.base);
      cache.set(cacheKey, { catalog: entry.catalog, fetchedAt: entry.fetchedAt });
    }
  } catch {
    // Invalid or inaccessible cache files are cold misses.
  }
}

function closeStream(stream: Gio.FileInputStream): Promise<void> {
  return new Promise((resolve) => {
    stream.close_async(GLib.PRIORITY_DEFAULT, null, (_source, result) => {
      try {
        stream.close_finish(result);
      } finally {
        resolve();
      }
    });
  });
}

function writePersistentCache(): Promise<void> {
  saveDirty = true;
  if (pendingSave !== undefined) return pendingSave;
  pendingSave = (async () => {
    do {
      saveDirty = false;
      await writePersistentCacheOnce();
    } while (saveDirty);
  })().finally(() => {
    pendingSave = undefined;
  });
  return pendingSave;
}

async function writePersistentCacheOnce(): Promise<void> {
  try {
    const file = safeCacheFile();
    if (file === undefined) {
      return;
    }
    const entries = [...cache.entries()].slice(-MAX_CACHE_PROVIDERS).map(([key, value]) => {
      const split = key.indexOf(":");
      return {
        base: split < 0 ? "" : key.slice(split + 1),
        catalog: value.catalog,
        conditioned: split >= 0,
        fetchedAt: value.fetchedAt,
        key: split < 0 ? key : key.slice(0, split),
      };
    });
    let bytes = new TextEncoder().encode(JSON.stringify({ entries, version: CACHE_VERSION }));
    while (bytes.length > MAX_CACHE_BYTES && entries.length > 0) {
      entries.shift();
      const trimmed = new TextEncoder().encode(JSON.stringify({ entries, version: CACHE_VERSION }));
      bytes = trimmed;
    }
    if (bytes.length > MAX_CACHE_BYTES) return;
    if (safeCacheFile() === undefined) {
      return;
    }
    await new Promise<void>((resolve, reject) => {
      file.replace_contents_async(
        bytes,
        null,
        false,
        Gio.FileCreateFlags.PRIVATE | Gio.FileCreateFlags.REPLACE_DESTINATION,
        null,
        (_source, result) => {
          try {
            file.replace_contents_finish(result);
            resolve();
          } catch (error: unknown) {
            reject(error);
          }
        },
      );
    });
  } catch {
    /* Disk cache failure must not invalidate a successful network result. */
  }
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
  persistentRead = undefined;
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
        failedUntil.set(cacheKey, Date.now() + 30_000);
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
