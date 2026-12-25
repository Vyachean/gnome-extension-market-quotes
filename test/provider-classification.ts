import assert from "node:assert/strict";
import test from "node:test";
import { Providers, getProvider } from "../src/providers/index.js";
import { providerDataClass } from "../src/prefs/provider-classification.js";
import {
  translateProviderClass,
  translateProviderClassDescription,
} from "../src/prefs/provider-class-labels.js";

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
    assert.notEqual(translateProviderClassDescription(dataClass, identity).trim(), "");
  }
});

await test("short labels name the asset type and keep the not-live or individual semantics", () => {
  assert.equal(translateProviderClass("exchange-last-trade", identity), "Crypto spot ticker");
  assert.equal(translateProviderClass("exchange-24h-close", identity), "Crypto spot 24h close");
  assert.equal(translateProviderClass("conversion-rate", identity), "Crypto/fiat conversion");
  assert.equal(
    translateProviderClass("individual-market-ticker", identity),
    "Crypto market ticker (one venue)",
  );
  assert.equal(
    translateProviderClass("daily-reference-rate", identity),
    "Daily FX reference rates",
  );
  assert.equal(
    translateProviderClassDescription("daily-reference-rate", identity),
    "Daily official-source currency reference rates; not live and not an exchange trade.",
  );
  assert.match(translateProviderClassDescription("daily-reference-rate", identity), /not live/u);
  assert.match(
    translateProviderClassDescription("individual-market-ticker", identity),
    /not an aggregate/u,
  );
});

await test("every active data-type class has a short label and a not-live or individual description", () => {
  for (const dataClass of new Set(
    Object.keys(Providers).map((key) => providerDataClass(key) ?? "retired"),
  )) {
    if (dataClass === "retired") {
      continue;
    }
    const label = translateProviderClass(dataClass, identity);
    const description = translateProviderClassDescription(dataClass, identity);
    assert.ok(label.length <= 40, `label too long for ${dataClass}: ${label}`);
    assert.match(description, /\bnot\b/u, `description omits its limit for ${dataClass}`);
    assert.match(description, /\.$/u, `description is not a full sentence for ${dataClass}`);
  }
});

await test("no data-type label claims stock or derivative data", () => {
  for (const dataClass of new Set(
    Object.keys(Providers).map((key) => providerDataClass(key) ?? "retired"),
  )) {
    const text = `${translateProviderClass(dataClass, identity)} ${translateProviderClassDescription(dataClass, identity)}`;
    assert.doesNotMatch(text, /stock|equit|futures|perpetual|derivative|option/iu);
  }
});
