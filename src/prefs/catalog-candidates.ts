import type { ProviderSuggestions } from "../providers/base-provider.js";
import { validateSymbol } from "../validation.js";

export const MAX_VISIBLE_CATALOG_CANDIDATES = 30;

/** Prefix matches are shown first, followed by substring matches in source order. */
export function catalogCandidates(
  catalog: ProviderSuggestions,
  field: "base" | "quote",
  query: string,
  base: string,
): string[] {
  const normalizedQuery = query.trim().toUpperCase();
  let values: string[];
  if (catalog.kind === "base-quotes" || catalog.kind === "base-targets") {
    if (base.trim().toUpperCase() !== catalog.base) {
      return [];
    }
    values = field === "quote" ? [...catalog.quotes] : [];
  } else {
    values = [
      ...new Set(
        catalog.pairs
          .filter((pair) => field === "base" || pair.base === base.trim())
          .map((pair) => pair[field]),
      ),
    ];
  }
  const safe = [
    ...new Set(
      values.flatMap((value) => {
        try {
          return [validateSymbol(value)];
        } catch {
          return [];
        }
      }),
    ),
  ];
  const starts: string[] = [];
  const contains: string[] = [];
  for (const value of safe) {
    const upper = value.toUpperCase();
    if (normalizedQuery.length === 0 || upper.startsWith(normalizedQuery)) {
      starts.push(value);
    } else if (upper.includes(normalizedQuery)) {
      contains.push(value);
    }
  }
  return [...starts, ...contains].slice(0, MAX_VISIBLE_CATALOG_CANDIDATES);
}
