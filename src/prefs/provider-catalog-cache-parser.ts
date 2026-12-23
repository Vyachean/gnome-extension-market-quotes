import { getProvider } from "../providers/index.js";
import type { MarketCatalog, ProviderSuggestions } from "../providers/base-provider.js";
import { record, validateSymbol } from "../validation.js";

const MAX_CACHE_PROVIDERS = 8;
const MAX_CATALOG_PAIRS = 20_000;
const MAX_QUOTE_SUGGESTIONS = 2000;
const MAX_NAME_LENGTH = 100;
const MINUTES_PER_HOUR = 60;
const SECONDS_PER_MINUTE = 60;
const MILLISECONDS_PER_SECOND = 1000;
const HOURS_PER_DAY = 24;
const STALE_DAYS = 30;
const HOUR_MS = MINUTES_PER_HOUR * SECONDS_PER_MINUTE * MILLISECONDS_PER_SECOND;
const STALE_MS = STALE_DAYS * HOURS_PER_DAY * HOUR_MS;
const CEXIO_KEY = "cexio";

export function cacheEntryAge(fetchedAt: number, now = Date.now()): number | undefined {
  const age = now - fetchedAt;
  return Number.isSafeInteger(fetchedAt) && fetchedAt >= 0 && age >= 0 ? age : undefined;
}

export interface PersistedCatalogEntry {
  readonly key: string;
  readonly base: string;
  readonly conditioned: boolean;
  readonly fetchedAt: number;
  readonly catalog: ProviderSuggestions;
}

function parseSymbols(value: unknown, maximum: number): string[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > maximum) {
    return undefined;
  }
  const result: string[] = [];
  try {
    for (const item of value) {
      const symbol = validateSymbol(item);
      if (symbol !== item) {
        return undefined;
      }
      if (result.includes(symbol)) {
        return undefined;
      }
      result.push(symbol);
    }
  } catch {
    return undefined;
  }
  return result;
}

function parsePairRow(item: unknown): MarketCatalog["pairs"][number] | undefined {
  try {
    const { base: baseValue, quote: quoteValue, baseName, quoteName } = record(item);
    const base = validateSymbol(baseValue);
    const quote = validateSymbol(quoteValue);
    if (base !== baseValue || quote !== quoteValue) {
      return undefined;
    }
    if (
      (baseName !== undefined &&
        (typeof baseName !== "string" || baseName.length > MAX_NAME_LENGTH)) ||
      (quoteName !== undefined &&
        (typeof quoteName !== "string" || quoteName.length > MAX_NAME_LENGTH))
    ) {
      return undefined;
    }
    const pair: MarketCatalog["pairs"][number] = { base, quote };
    if (baseName !== undefined) {
      Object.assign(pair, { baseName });
    }
    if (quoteName !== undefined) {
      Object.assign(pair, { quoteName });
    }
    return pair;
  } catch {
    return undefined;
  }
}

function parsePairs(value: unknown, key: string): MarketCatalog | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_CATALOG_PAIRS) {
    return undefined;
  }
  const candidates = new Map<string, MarketCatalog["pairs"][number]>();
  const duplicates = new Set<string>();
  for (const item of value) {
    const pair = parsePairRow(item);
    if (pair === undefined) {
      return undefined;
    }
    const pairKey = `${pair.base}/${pair.quote}`;
    if (candidates.has(pairKey)) {
      duplicates.add(pairKey);
    } else {
      candidates.set(pairKey, pair);
    }
  }
  const pairs = [...candidates]
    .filter(([pairKey]) => !duplicates.has(pairKey))
    .map(([, pair]) => pair);
  if (pairs.length === 0) {
    return undefined;
  }
  return key === CEXIO_KEY
    ? { currentTradingStatus: "unverified", exhaustive: false, pairs }
    : { exhaustive: false, pairs };
}

function parseCatalog(value: unknown, key: string, base: string): ProviderSuggestions | undefined {
  try {
    const provider = getProvider(key);
    if (
      provider.retired ||
      provider.catalogUrl === undefined ||
      provider.loadCatalog === undefined
    ) {
      return undefined;
    }
    const raw = record(value);
    if (provider.catalogBaseConditioned) {
      const kind = key === "coingecko" ? "base-targets" : "base-quotes";
      if (raw["kind"] !== kind || raw["base"] !== validateSymbol(base).toUpperCase()) {
        return undefined;
      }
      const quotes = parseSymbols(raw["quotes"], MAX_QUOTE_SUGGESTIONS);
      return quotes === undefined ? undefined : { base, kind, quotes };
    }
    if (
      (raw["kind"] !== undefined && raw["kind"] !== "pairs") ||
      typeof raw["exhaustive"] !== "boolean"
    ) {
      return undefined;
    }
    const parsed = parsePairs(raw["pairs"], key);
    return parsed === undefined
      ? undefined
      : Object.assign(parsed, { exhaustive: raw["exhaustive"] });
  } catch {
    return undefined;
  }
}

function validEnvelope(value: unknown): Record<string, unknown> | undefined {
  try {
    const envelope = record(value);
    return envelope["version"] === 1 &&
      Array.isArray(envelope["entries"]) &&
      envelope["entries"].length <= MAX_CACHE_PROVIDERS
      ? envelope
      : undefined;
  } catch {
    return undefined;
  }
}

function parseEntry(candidate: unknown): PersistedCatalogEntry | undefined {
  try {
    const { key, base: baseValue, conditioned, fetchedAt, catalog: rawCatalog } = record(candidate);
    if (
      typeof key !== "string" ||
      key !== key.trim() ||
      typeof baseValue !== "string" ||
      typeof conditioned !== "boolean" ||
      typeof fetchedAt !== "number" ||
      !Number.isSafeInteger(fetchedAt) ||
      fetchedAt < 0 ||
      fetchedAt > Date.now() ||
      Date.now() - fetchedAt > STALE_MS
    ) {
      return undefined;
    }
    const provider = getProvider(key);
    if (
      provider.retired ||
      provider.catalogUrl === undefined ||
      provider.loadCatalog === undefined
    ) {
      return undefined;
    }
    const isConditioned = provider.catalogBaseConditioned;
    const base = isConditioned ? validateSymbol(baseValue).toUpperCase() : "";
    if (conditioned !== isConditioned || baseValue !== base) {
      return undefined;
    }
    const catalog = parseCatalog(rawCatalog, key, base);
    return catalog === undefined ? undefined : { base, catalog, conditioned, fetchedAt, key };
  } catch {
    return undefined;
  }
}

export function parsePersistedCatalogEnvelope(value: unknown): PersistedCatalogEntry[] | undefined {
  const envelope = validEnvelope(value);
  if (envelope === undefined || !Array.isArray(envelope["entries"])) {
    return undefined;
  }
  const entries = new Map<string, PersistedCatalogEntry>();
  const duplicateKeys = new Set<string>();
  for (const candidate of envelope["entries"]) {
    const entry = parseEntry(candidate);
    if (entry === undefined) {
      continue;
    }
    const cacheKey = entry.conditioned ? `${entry.key}:${entry.base}` : entry.key;
    if (entries.has(cacheKey)) {
      duplicateKeys.add(cacheKey);
    } else {
      entries.set(cacheKey, entry);
    }
  }
  return [...entries].filter(([key]) => !duplicateKeys.has(key)).map(([, entry]) => entry);
}
