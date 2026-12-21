import test from "node:test";
import assert from "node:assert/strict";
import { isValidAmountDraft } from "../src/calculator-input.js";
import { isSelectAllChord } from "../src/calculator-keys.js";
import { parseAmount } from "../src/quick-calculator.js";

await test("amount drafts include every prefix of accepted amounts", () => {
  for (const [separator, amounts] of [
    [".", ["0", "123", ".5", "1.", "1e5", "1.5E-3", ".5e+1", "0".repeat(64)]],
    [",", ["1,25", ",5", "1,", "1,5e-3"]],
  ] as const) {
    for (const amount of amounts) {
      assert.notEqual(parseAmount(amount, separator), undefined, amount);
      for (let i = 0; i <= amount.length; i += 1) {
        assert.equal(isValidAmountDraft(amount.slice(0, i), separator), true, amount.slice(0, i));
      }
    }
  }
  for (const value of ["abc", "1a", "-1", "1..2", "1 2", "e1", "1e01", "1e1000", "0".repeat(65)]) {
    assert.equal(isValidAmountDraft(value, "."), false, value);
  }
  for (const value of [".", "1.2", "1,,2"]) {
    assert.equal(isValidAmountDraft(value, ","), false, value);
  }
});

await test("select all recognizes the physical A key across layouts", () => {
  const control = 4;
  assert.equal(isSelectAllChord(control, 0x61, 0), true);
  assert.equal(isSelectAllChord(control, 1734, 38), true);
  assert.equal(isSelectAllChord(control, 0x71, 38), false);
  assert.equal(isSelectAllChord(control, 0, 38), true);
  assert.equal(isSelectAllChord(control + 2, 0x41, 0), true);
  assert.equal(isSelectAllChord(0, 0x61, 38), false);
  assert.equal(isSelectAllChord(control + 1, 0x61, 38), false);
  assert.equal(isSelectAllChord(control + 8, 0x61, 38), false);
  assert.equal(isSelectAllChord(control + 67_108_864, 0x61, 38), false);
});
