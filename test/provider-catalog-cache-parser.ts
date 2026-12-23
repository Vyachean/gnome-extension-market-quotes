import { it } from "node:test";
import * as assert from "node:assert/strict";
import { parsePersistedCatalogEnvelope } from "../src/prefs/provider-catalog-cache-parser.js";

await it("drops duplicate persisted keys and rejects noncanonical symbols and timestamps", () => {
  const timestamp = Date.now();
  const kraken = {
    base: "",
    catalog: { exhaustive: false, pairs: [{ base: "BTC", quote: "USD" }] },
    conditioned: false,
    fetchedAt: timestamp,
    key: "kraken",
  };
  const coinbase = {
    base: "",
    catalog: { exhaustive: false, pairs: [{ base: "BTC", quote: "USD" }] },
    conditioned: false,
    fetchedAt: timestamp,
    key: "gate",
  };
  const parsed = parsePersistedCatalogEnvelope({ entries: [kraken, kraken, coinbase], version: 1 });
  assert.deepEqual(
    parsed?.map(({ key }) => key),
    ["gate"],
  );
  const noncanonical = {
    base: "",
    catalog: { exhaustive: false, pairs: [{ base: " BTC", quote: "USD" }] },
    conditioned: false,
    fetchedAt: timestamp,
    key: "kraken",
  };
  assert.equal(parsePersistedCatalogEnvelope({ entries: [noncanonical], version: 1 })?.length, 0);
  const future = {
    base: "",
    catalog: kraken.catalog,
    conditioned: false,
    fetchedAt: timestamp + 60_000,
    key: "kraken",
  };
  assert.equal(parsePersistedCatalogEnvelope({ entries: [future], version: 1 })?.length, 0);
});
