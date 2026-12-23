import { it } from "node:test";
import * as assert from "node:assert/strict";
import { catalogCandidates } from "../src/prefs/catalog-candidates.js";

await it("filters explicit pair suggestions with prefix priority and a hard limit", () => {
  const catalog = {
    exhaustive: false,
    kind: "pairs" as const,
    pairs: [
      { base: "BTC", quote: "USD" },
      { base: "XBTC", quote: "EUR" },
      { base: "BTCA", quote: "JPY" },
      { base: "bad/invalid", quote: "USD" },
      ...Array.from({ length: 40 }, (_, index) => ({ base: `B${index}`, quote: "USD" })),
    ],
  };
  assert.deepEqual(catalogCandidates(catalog, "base", "btc", ""), ["BTC", "BTCA", "XBTC"]);
  assert.deepEqual(catalogCandidates(catalog, "quote", "", "BTC"), ["USD"]);
  assert.equal(catalogCandidates(catalog, "base", "", "").length, 30);
});

await it("keeps base-conditioned quote suggestions bound to their response base", () => {
  const catalog = {
    base: "BTC",
    kind: "base-quotes" as const,
    quotes: ["USD", "EUR", "USD", "BAD/"],
  };
  assert.deepEqual(catalogCandidates(catalog, "quote", "u", "btc"), ["USD", "EUR"]);
  assert.deepEqual(catalogCandidates(catalog, "quote", "", "ETH"), []);
  assert.deepEqual(catalogCandidates(catalog, "base", "", "BTC"), []);
});
