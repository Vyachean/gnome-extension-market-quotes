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
  for (const value of ["", ".", "-1", "1,000", "Infinity", "1e3", "x".repeat(65)]) {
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

await test("calculator keeps zero and small representable values visible", () => {
  assert.equal(formatAmount(0, ","), "0");
  assert.match(formatAmount(1e-200, "."), /e-200$/u);
  assert.equal(formatAmount(1.23456789012345, "."), "1.23456789012");
});
