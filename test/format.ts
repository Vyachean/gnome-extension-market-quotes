import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { formatTemplate } from "../src/format/template.js";
import { toSegmentStr } from "../src/format/moscow-time.js";
import { format } from "../src/format/format.js";
import { getCurrencySymbol } from "../src/format/currency-data.js";

await describe("indicator templates", async () => {
  const fields = { b: "BTC", moscow: "10:00", q: "USD", raw: 10, v: "10.00" };
  await it("retains named, escaped and indexed placeholders", () => {
    assert.equal(
      formatTemplate("{{{b}}} {0.q} {v} {raw} {missing}", fields, toSegmentStr),
      "{BTC} USD 10.00 10 ",
    );
  });
  await it("retains the segment transformer", () => {
    assert.equal(formatTemplate("{moscow!segment}", fields, toSegmentStr), toSegmentStr("10:00"));
  });
  await it("does not expose object prototype methods", () => {
    assert.equal(formatTemplate("{constructor} {toString}", fields, toSegmentStr), " ");
  });
  await it("supports the documented quote currency field", () => {
    assert.equal(format(10, { base: "BTC", format: "{b}/{q}", quote: "USD" }), "BTC/USD");
  });
  await it("formats repeated placeholders, currency symbols and scaled values", () => {
    const result = format(1000, { base: "BTC", format: "{mv0}/{kv0}/{v0}/{v0}", quote: "USD" });
    assert.equal(
      result,
      [1, 1_000_000, 1000, 1000]
        .map((value) => value.toLocaleString(undefined, { maximumFractionDigits: 0 }))
        .join("/"),
    );
    assert.equal(format(10, { base: "BTC", format: "{q}", quote: "GEL" }), "GEL");
  });
  await it("displays the lari symbol and resolves lowercase fiat codes", () => {
    assert.equal(format(10, { base: "BTC", format: "{qs}", quote: "GEL" }), "₾");
    assert.equal(format(10, { base: "BTC", format: "{q} {qs}", quote: "gel" }), "gel ₾");
    assert.equal(
      format(123.45, { base: "BTC", format: "{v}", quote: "jpy" }),
      format(123.45, { base: "BTC", format: "{v0}", quote: "JPY" }),
    );
  });
  await it("uses locale currency symbols with a local Bitcoin override", () => {
    assert.equal(getCurrencySymbol("USD", "en-US"), "$");
    assert.equal(getCurrencySymbol("EUR", "en-US"), "€");
    assert.equal(getCurrencySymbol("RUB", "en-US"), "₽");
    assert.equal(getCurrencySymbol("GEL", "en-US"), "₾");
    assert.equal(getCurrencySymbol("TRY", "en-US"), "₺");
    assert.equal(getCurrencySymbol("AZN", "en-US"), "₼");
    assert.equal(getCurrencySymbol("BYN", "en-US"), "BYN");
    assert.equal(getCurrencySymbol("BYN", "tr-TR"), "р.");
    assert.equal(getCurrencySymbol("BTC", "en-US"), "₿");
    assert.equal(format(10, { base: "BTC", format: "{bs}/{qs}", quote: "BTC" }), "₿/₿");
    assert.equal(format(10, { base: "ETH", format: "{bs}/{qs}", quote: "UNKNOWN" }), "ETH/UNKNOWN");
    assert.equal(format(10, { base: "UNKNOWN", format: "{bs}/{qs}", quote: "USD" }), "UNKNOWN/$");
    assert.equal(getCurrencySymbol("XXX", "en-US"), "XXX");
    assert.equal(getCurrencySymbol("not-a-code"), "not-a-code");
  });
  await it("preserves legacy default precision independently of currency symbols", () => {
    assert.equal(format(12.345, { base: "BTC", format: "{v}", quote: "BTC" }), "12.35");
    assert.equal(format(12.345, { base: "BTC", format: "{v}", quote: "BYR" }), "12");
    assert.equal(format(12.345, { base: "BTC", format: "{v}", quote: "BYN" }), "12.35");
    assert.equal(format(12.3456789, { base: "BTC", format: "{v8}", quote: "JPY" }), "12.34567890");
  });
  await it("does not display infinite scaled values", () => {
    assert.equal(format(Number.MAX_VALUE, { base: "BTC", format: "{satv0}", quote: "USD" }), "–");
  });
});
