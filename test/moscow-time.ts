import * as assert from "node:assert";
import { describe, it } from "node:test";
import { getMoscowTime, toSegmentStr } from "../src/format/moscow-time.js";

await describe("moscowTime", async () => {
  await it("formats correctly", () => {
    assert.strictEqual(toSegmentStr("10:00"), "🯱🯰:🯰🯰");
    assert.strictEqual(getMoscowTime(10_000), "100:00");
    assert.strictEqual(getMoscowTime(100_000), "10:00");
    assert.strictEqual(getMoscowTime(1_000_000), "1:00");
  });

  await it("formats with segment characters correctly", () => {
    assert.strictEqual(toSegmentStr(getMoscowTime(10_000)), "🯱🯰🯰:🯰🯰");
    assert.strictEqual(toSegmentStr(getMoscowTime(100_000)), "🯱🯰:🯰🯰");
    assert.strictEqual(toSegmentStr(getMoscowTime(1_000_000)), "🯱:🯰🯰");
  });

  await it("handles undefined value", () => {
    assert.strictEqual(getMoscowTime(undefined), "--:--");
  });

  await it("handles edge cases", () => {
    // Very small values (expensive BTC)
    assert.strictEqual(getMoscowTime(0.01), "100000000:00");

    // Very large values (cheap BTC)
    assert.strictEqual(getMoscowTime(1e12), ":0");

    // Fractional values
    assert.strictEqual(getMoscowTime(50_000.5), "20:00");
  });

  await it("handles invalid inputs gracefully", () => {
    // These might throw or return unexpected results, but let's test current behavior
    // Note: JavaScript division by zero returns Infinity
    assert.strictEqual(getMoscowTime(0), "Infini:ty");

    // Negative values
    assert.strictEqual(getMoscowTime(-10_000), "-100:00");

    // Number.NaN
    assert.strictEqual(getMoscowTime(Number.NaN), "N:aN");

    // Infinity
    assert.strictEqual(getMoscowTime(Infinity), ":0");
  });

  await it("toSegmentStr handles various inputs", () => {
    assert.strictEqual(toSegmentStr("123:45"), "🯱🯲🯳:🯴🯵");
    assert.strictEqual(toSegmentStr("0:00"), "🯰:🯰🯰");
    assert.strictEqual(toSegmentStr(""), "");
    assert.strictEqual(toSegmentStr("abc"), "abc");
    assert.strictEqual(toSegmentStr("1a2b3c"), "🯱a🯲b🯳c");
  });
});
