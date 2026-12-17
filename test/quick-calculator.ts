import test from "node:test";
import assert from "node:assert/strict";
import { calculate, formatAmount, parseAmount } from "../src/quick-calculator.js";

await test("calculator converts in both directions using raw rates", () => {
  assert.equal(calculate(2, "base", 3.5), 7);
  assert.equal(calculate(7, "quote", 3.5), 2);
  assert.equal(calculate(0, "base", 3.5), 0);
});

await test("calculator validates locale amounts without grouping or coercion", () => {
  assert.equal(parseAmount("1,25", ","), 1.25);
  assert.equal(parseAmount("1.25", ","), undefined);
  assert.equal(parseAmount("1.000", ","), undefined);
  assert.equal(parseAmount("1.000,25", ","), undefined);
  for (const value of ["", ".", "-1", "1,000", "Infinity", "1e325", "x".repeat(65)]) {
    assert.equal(parseAmount(value, "."), undefined, value);
  }
  assert.equal(parseAmount(".", ","), undefined);
});

await test("calculator clears invalid, overflowing and unavailable results", () => {
  const missingAmount = parseAmount("", ".");
  const missingRate = Number.NaN;
  assert.equal(calculate(missingAmount, "base", 2), undefined);
  assert.equal(calculate(2, "base", missingRate), undefined);
  assert.equal(calculate(Number.MAX_VALUE, "base", 2), undefined);
  assert.equal(calculate(2, "base", 0), undefined);
});

await test("calculator formats tiny and large values as parseable decimal text", () => {
  assert.equal(formatAmount(0, ","), "0");
  for (const value of [1e-200, 1e200, Number.MIN_VALUE, Number.MAX_VALUE, 0.0000000000012345]) {
    const formatted = formatAmount(value, ".");
    assert.equal(parseAmount(formatted, "."), Number(formatted));
  }
  const commaFormatted = formatAmount(1e-200, ",");
  assert.equal(parseAmount(commaFormatted, ","), Number(commaFormatted.replace(",", ".")));
  assert.equal(formatAmount(1.23456789012345, "."), "1.23456789012");
});

await test("calculator preserves integer zeros and round-trips in both locales", () => {
  for (const value of [100_000_000_000, 123_456_789_010]) {
    for (const separator of [".", ","]) {
      const formatted = formatAmount(value, separator);
      assert.equal(parseAmount(formatted, separator), value);
      assert.equal(formatAmount(parseAmount(formatted, separator), separator), formatted);
    }
  }
});

await test("calculator formatting near MAX_VALUE never reparses as Infinity", () => {
  for (const separator of [".", ","]) {
    const formatted = formatAmount(Number.MAX_VALUE, separator);
    const reparsed = parseAmount(formatted, separator);
    assert.notEqual(reparsed, undefined);
    assert.equal(Number.isFinite(reparsed), true);
    assert.equal(formatAmount(reparsed, separator), formatted);
  }
});
