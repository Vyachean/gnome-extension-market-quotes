import assert from "node:assert/strict";
import test from "node:test";
import { Providers, getProvider } from "../src/providers/index.js";
import { providerDataClass } from "../src/prefs/provider-classification.js";
import { translateProviderClass } from "../src/prefs/provider-class-labels.js";

const identity = (message: string): string => message;

await test("every registered provider key has a factual data-type class", () => {
  for (const key of Object.keys(Providers)) {
    const dataClass = providerDataClass(key);
    assert.notEqual(dataClass, undefined, `missing data class for ${key}`);
  }
});

await test("retired keys are classified as retired and active keys never are", () => {
  for (const key of Object.keys(Providers)) {
    const dataClass = providerDataClass(key);
    assert.equal(
      dataClass === "retired",
      getProvider(key).retired,
      `retired classification mismatch for ${key}`,
    );
  }
});

await test("the legacy huobi key describes exactly like the HTX adapter", () => {
  assert.equal(providerDataClass("huobi"), providerDataClass("htx"));
  assert.equal(
    translateProviderClass(providerDataClass("huobi") ?? "retired", identity),
    translateProviderClass(providerDataClass("htx") ?? "retired", identity),
  );
});

await test("data-type classes match the documented adapter contracts", () => {
  assert.equal(providerDataClass("coinbase"), "conversion-rate");
  assert.equal(providerDataClass("bitpay"), "conversion-rate");
  assert.equal(providerDataClass("coingecko"), "individual-market-ticker");
  assert.equal(providerDataClass("frankfurter"), "daily-reference-rate");
  assert.equal(providerDataClass("poloniex"), "exchange-24h-close");
  assert.equal(providerDataClass("paymium"), "exchange-btc-only");
  assert.equal(providerDataClass("binance"), "exchange-last-trade");
  assert.equal(providerDataClass("binanceFutures"), "retired");
  assert.equal(providerDataClass("cryptocompare"), "retired");
  assert.equal(providerDataClass("not-a-provider"), undefined);
});

await test("every classification has a non-empty translated description", () => {
  const classes = new Set(Object.keys(Providers).map((key) => providerDataClass(key) ?? "retired"));
  for (const dataClass of classes) {
    assert.notEqual(translateProviderClass(dataClass, identity).trim(), "");
  }
});
