import { getProvider } from "../providers/index.js";
import type { MarketCatalog, ProviderSuggestions } from "../providers/base-provider.js";
import { record, validateSymbol } from "../validation.js";

const MAX_CACHE_PROVIDERS = 8;
const MAX_CATALOG_PAIRS = 20_000;
const MAX_QUOTE_SUGGESTIONS = 2000;
const MAX_NAME_LENGTH = 100;
const CEXIO_KEY = "cexio";

export interface PersistedCatalogEntry {
  readonly key: string;
  readonly base: string;
  readonly conditioned: boolean;
  readonly fetchedAt: number;
  readonly catalog: ProviderSuggestions;
}

function parseSymbols(value: unknown, maximum: number): string[] | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > maximum) return undefined;
  const result: string[] = [];
  try {
    for (const item of value) {
      const symbol = validateSymbol(item);
      if (result.includes(symbol)) return undefined;
      result.push(symbol);
    }
  } catch {
    return undefined;
  }
  return result;
}

function parsePairs(value: unknown, key: string): MarketCatalog | undefined {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_CATALOG_PAIRS) return;
  const pairs: MarketCatalog["pairs"][number][] = [];
  const seen = new Set<string>();
  try {
    for (const item of value) {
      const row = record(item);
      const base = validateSymbol(row["base"]);
      const quote = validateSymbol(row["quote"]);
      const pairKey = `${base}/${quote}`;
      const baseName = row["baseName"];
      const quoteName = row["quoteName"];
      if (
        seen.has(pairKey) ||
        (baseName !== undefined &&
          (typeof baseName !== "string" || baseName.length > MAX_NAME_LENGTH)) ||
        (quoteName !== undefined &&
          (typeof quoteName !== "string" || quoteName.length > MAX_NAME_LENGTH))
      )
        return;
      seen.add(pairKey);
      pairs.push({
        base,
        quote,
        ...(baseName === undefined ? {} : { baseName }),
        ...(quoteName === undefined ? {} : { quoteName }),
      });
    }
  } catch {
    return;
  }
  if (key === CEXIO_KEY) return { pairs, exhaustive: false, currentTradingStatus: "unverified" };
  return { pairs, exhaustive: false };
}

function parseCatalog(value: unknown, key: string, base: string): ProviderSuggestions | undefined {
  try {
    const provider = getProvider(key);
    if (provider.retired || provider.catalogUrl === undefined || provider.loadCatalog === undefined)
      return;
    const raw = record(value);
    if (provider.catalogBaseConditioned) {
      const kind = key === "coingecko" ? "base-targets" : "base-quotes";
      if (raw["kind"] !== kind || raw["base"] !== base) return;
      const quotes = parseSymbols(raw["quotes"], MAX_QUOTE_SUGGESTIONS);
      return quotes === undefined ? undefined : { kind, base, quotes };
    }
    if (
      (raw["kind"] !== undefined && raw["kind"] !== "pairs") ||
      typeof raw["exhaustive"] !== "boolean"
    )
      return;
    const parsed = parsePairs(raw["pairs"], key);
    return parsed === undefined ? undefined : { ...parsed, exhaustive: raw["exhaustive"] };
  } catch {
    return;
  }
}

export function parsePersistedCatalogEnvelope(value: unknown): PersistedCatalogEntry[] | undefined {
  try {
    const envelope = record(value);
    if (
      envelope["version"] !== 1 ||
      !Array.isArray(envelope["entries"]) ||
      envelope["entries"].length > MAX_CACHE_PROVIDERS
    )
      return;
    const keys = new Set<string>();
    const entries: PersistedCatalogEntry[] = [];
    for (const candidate of envelope["entries"]) {
      const entry = record(candidate);
      const key = entry["key"];
      const baseValue = entry["base"];
      const fetchedAt = entry["fetchedAt"];
      if (
        typeof key !== "string" ||
        key !== key.trim() ||
        typeof baseValue !== "string" ||
        typeof entry["conditioned"] !== "boolean" ||
        typeof fetchedAt !== "number" ||
        !Number.isSafeInteger(fetchedAt) ||
        fetchedAt < 0 ||
        fetchedAt > Date.now() ||
        Date.now() - fetchedAt > 30 * 24 * 60 * 60 * 1000
      )
        return;
      const provider = getProvider(key);
      if (
        provider.retired ||
        provider.catalogUrl === undefined ||
        provider.loadCatalog === undefined
      )
        return;
      const conditioned = provider.catalogBaseConditioned;
      const base = conditioned ? validateSymbol(baseValue).toUpperCase() : "";
      const normalizedKey = conditioned ? `${key}:${base}` : key;
      if (entry["conditioned"] !== conditioned || baseValue !== base || keys.has(normalizedKey))
        return;
      const catalog = parseCatalog(entry["catalog"], key, base);
      if (catalog === undefined) return;
      keys.add(normalizedKey);
      entries.push({ key, base, conditioned, fetchedAt, catalog });
    }
    return entries;
  } catch {
    return;
  }
}
